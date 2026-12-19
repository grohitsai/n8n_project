import { z } from "zod";
import { ingestAndMatchJobs } from "../matching/matchingPipeline.js";

export const discoveryRequestSchema = z
  .object({
    reevaluate: z.boolean().optional(),
  })
  .strict();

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

function formatValidationIssues(error) {
  return error.issues.map((issue) => ({
    stage: "validation",
    path: issue.path.join(".") || "body",
    code: issue.code ?? "invalid",
    message: issue.message ?? "Invalid value.",
  }));
}

function getPipelineErrorMessage(error) {
  if (error?.code === "PROFILE_NOT_FOUND") {
    return "User profile is not configured.";
  }
  if (error?.code === "PROFILE_READ_ERROR") {
    return "User profile could not be read.";
  }
  return toSafeText(error?.message, "Job matching pipeline failed.");
}

export function summarizeDiscoveryResult(result) {
  if (!result || typeof result !== "object") {
    throw new TypeError("Discovery pipeline returned an invalid result.");
  }

  const collection = result.collection ?? {};
  const persistence = result.persistence ?? {};
  const matching = result.matching ?? {};
  const collectionErrors = asArray(collection.errors);
  const persistenceFailures = asArray(persistence.failures);
  const matchingFailures = asArray(matching.failures);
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

  for (const failure of matchingFailures) {
    errors.push({
      stage: "matching",
      index: Number.isInteger(failure?.index) ? failure.index : null,
      jobId: toNullableText(failure?.jobId),
      code: toSafeText(failure?.code, "MATCHING_FAILED"),
      message: toSafeText(failure?.message, "Job matching failed."),
    });
  }

  if (matching.error) {
    errors.push({
      stage: "matching_pipeline",
      code: toSafeText(matching.error?.code, "MATCHING_ERROR"),
      message: getPipelineErrorMessage(matching.error),
    });
  }

  return {
    success: errors.length === 0,
    collection: {
      collected: toSafeCount(collection.collected),
      errorCount: collectionErrors.length,
    },
    persistence: {
      totalCollected: toSafeCount(persistence.totalCollected),
      inserted: toSafeCount(persistence.inserted),
      skippedAsDuplicates: toSafeCount(persistence.skippedAsDuplicates),
      failed: toSafeCount(persistence.failed),
    },
    matching: {
      totalReceived: toSafeCount(matching.totalReceived),
      matched: toSafeCount(matching.matched),
      skippedAlreadyMatched: toSafeCount(matching.skippedAlreadyMatched),
      failed: toSafeCount(matching.failed),
    },
    errors,
  };
}

function createUnexpectedFailureResponse() {
  const message = "Job discovery failed unexpectedly.";

  return {
    success: false,
    error: {
      code: "INTERNAL_ERROR",
      message,
    },
    collection: {
      collected: 0,
      errorCount: 0,
    },
    persistence: {
      totalCollected: 0,
      inserted: 0,
      skippedAsDuplicates: 0,
      failed: 0,
    },
    matching: {
      totalReceived: 0,
      matched: 0,
      skippedAlreadyMatched: 0,
      failed: 0,
    },
    errors: [
      {
        stage: "discovery",
        code: "UNEXPECTED_ERROR",
        message,
      },
    ],
  };
}

export function createJobDiscoveryHandler({
  runDiscovery = ingestAndMatchJobs,
} = {}) {
  if (typeof runDiscovery !== "function") {
    throw new TypeError("runDiscovery must be a function.");
  }

  let discoveryInProgress = false;

  return async function handleJobDiscovery(req, res) {
    const body = req.body === undefined ? {} : req.body;
    const validation = discoveryRequestSchema.safeParse(body);

    if (!validation.success) {
      res.status(400).json({
        success: false,
        error: {
          code: "INVALID_REQUEST",
          message: "Invalid discovery request body.",
        },
        errors: formatValidationIssues(validation.error),
      });
      return;
    }

    if (discoveryInProgress) {
      res.status(409).json({
        success: false,
        error: {
          code: "DISCOVERY_IN_PROGRESS",
          message: "A job discovery run is already in progress.",
        },
      });
      return;
    }

    discoveryInProgress = true;

    try {
      const result = await runDiscovery({
        reevaluate: validation.data.reevaluate === true,
      });
      res.status(200).json(summarizeDiscoveryResult(result));
    } catch {
      res.status(500).json(createUnexpectedFailureResponse());
    } finally {
      discoveryInProgress = false;
    }
  };
}
