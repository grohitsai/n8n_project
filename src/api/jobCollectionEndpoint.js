import { z } from "zod";
import { ingestJobs } from "../jobs/jobIngestionService.js";
import {
  createErrorResponse,
  formatValidationIssues,
} from "./apiResponses.js";

export const collectionRequestSchema = z.object({}).strict();

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function toSafeCount(value) {
  return Number.isInteger(value) && value >= 0 ? value : 0;
}

function toSafeText(value, fallback) {
  return typeof value === "string" && value.trim() !== ""
    ? value.trim()
    : fallback;
}

function toNullableText(value) {
  return typeof value === "string" && value.trim() !== ""
    ? value.trim()
    : null;
}

export function summarizeCollectionResult(result) {
  if (!result || typeof result !== "object") {
    throw new TypeError("Collection pipeline returned an invalid result.");
  }

  const collection = result.collection ?? {};
  const persistence = result.persistence ?? {};
  const collectionErrors = asArray(collection.errors);
  const persistenceFailures = asArray(persistence.failures);
  const errors = [];

  for (const error of collectionErrors) {
    errors.push({
      stage: "collection",
      source: toNullableText(error?.source),
      code: toSafeText(error?.code, "COLLECTION_ERROR"),
      message: toSafeText(error?.message, "Job collection failed."),
    });
  }

  for (const failure of persistenceFailures) {
    errors.push({
      stage: "persistence",
      index: Number.isInteger(failure?.index) ? failure.index : null,
      source: toNullableText(failure?.source),
      externalId: toNullableText(failure?.externalId),
      applyUrl: toNullableText(failure?.applyUrl),
      code: toSafeText(failure?.code, "PERSISTENCE_ERROR"),
      message: toSafeText(failure?.message, "Job persistence failed."),
    });
  }

  return {
    success: errors.length === 0,
    collection: {
      success: collectionErrors.length === 0,
      totalFetched: toSafeCount(collection.collected),
      errorCount: collectionErrors.length,
    },
    persistence: {
      totalFetched: toSafeCount(persistence.totalCollected),
      inserted: toSafeCount(persistence.inserted),
      skippedAsDuplicates: toSafeCount(persistence.skippedAsDuplicates),
      failed: toSafeCount(persistence.failed),
    },
    insertedJobs: asArray(persistence.insertedJobs),
    processableJobs: Array.isArray(persistence.processableJobs)
      ? persistence.processableJobs
      : asArray(persistence.insertedJobs),
    totalProcessable: Array.isArray(persistence.processableJobs)
      ? persistence.processableJobs.length
      : asArray(persistence.insertedJobs).length,
    errors,
  };
}

export function createJobCollectionHandler({
  runCollection = ingestJobs,
} = {}) {
  if (typeof runCollection !== "function") {
    throw new TypeError("runCollection must be a function.");
  }

  return async function handleJobCollection(req, res) {
    const body = req.body === undefined ? {} : req.body;
    const validation = collectionRequestSchema.safeParse(body);

    if (!validation.success) {
      res.status(400).json(
        createErrorResponse(
          "INVALID_REQUEST",
          "Invalid collection request body.",
          formatValidationIssues(validation.error),
        ),
      );
      return;
    }

    try {
      const result = await runCollection();
      res.status(200).json(summarizeCollectionResult(result));
    } catch {
      res.status(500).json(
        createErrorResponse(
          "INTERNAL_ERROR",
          "Job collection failed unexpectedly.",
        ),
      );
    }
  };
}
