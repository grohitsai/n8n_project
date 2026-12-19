import { z } from "zod";
import {
  defaultJobMatchPersistenceService,
} from "../matching/jobMatchPersistenceService.js";
import { matchingResultSchema } from "../matching/matchingResult.js";
import {
  createErrorResponse,
  formatValidationIssues,
} from "./apiResponses.js";

export const jobIdSchema = z.string().uuid();

export const jobMatchRequestSchema = matchingResultSchema
  .extend({
    model: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

export function createJobMatchHandler({
  matchService = defaultJobMatchPersistenceService,
  logger = console,
} = {}) {
  if (!matchService || typeof matchService.saveMatch !== "function") {
    throw new TypeError("A match service with saveMatch() is required.");
  }

  return async function handleJobMatch(req, res) {
    const idValidation = jobIdSchema.safeParse(req.params.id);
    if (!idValidation.success) {
      res.status(400).json(
        createErrorResponse("INVALID_JOB_ID", "Job id must be a valid UUID."),
      );
      return;
    }

    const body = req.body === undefined ? undefined : req.body;
    const bodyValidation = jobMatchRequestSchema.safeParse(body);
    if (!bodyValidation.success) {
      res.status(400).json(
        createErrorResponse(
          "INVALID_REQUEST",
          "Invalid job match request body.",
          formatValidationIssues(bodyValidation.error),
        ),
      );
      return;
    }

    const { model, ...match } = bodyValidation.data;

    try {
      const result = await matchService.saveMatch(
        idValidation.data,
        model === undefined ? match : { ...match, model },
      );

      if (result?.status === "job_not_found") {
        res.status(404).json(
          createErrorResponse("JOB_NOT_FOUND", "Job not found."),
        );
        return;
      }

      if (result?.status !== "stored") {
        throw new Error("Unexpected match persistence result.");
      }

      res.status(200).json({
        success: true,
        jobId: idValidation.data,
        match: result.match,
      });
    } catch (error) {
      if (typeof logger?.error === "function") {
        logger.error("Unable to save job match.", {
          jobId: idValidation.data,
          error,
        });
      }
      res.status(500).json(
        createErrorResponse("INTERNAL_ERROR", "Unable to save job match."),
      );
    }
  };
}
