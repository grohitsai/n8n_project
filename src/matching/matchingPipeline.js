import {
  loadUserProfile,
  validateUserProfile,
} from "../config/userProfile.js";
import { createJobIngestionService } from "../jobs/jobIngestionService.js";
import {
  formatValidationIssues,
  normalizedJobSchema,
} from "../jobs/normalizedJob.js";
import { createJobMatchingService } from "./jobMatchingService.js";
import { MatchingError } from "./matchingErrors.js";
import { matchingResultSchema } from "./matchingResult.js";

function toNormalizedPersistedJob(job) {
  return normalizedJobSchema.parse({
    externalId: job.externalId ?? null,
    title: job.title,
    company: job.company,
    location: job.location ?? null,
    description: job.description ?? null,
    applyUrl: job.applyUrl,
    source: job.source,
    publishedAt:
      job.publishedAt instanceof Date
        ? job.publishedAt.toISOString()
        : (job.publishedAt ?? null),
  });
}

async function resolveRepository(repository) {
  if (repository) {
    return repository;
  }

  const { default: defaultJobMatchRepository } = await import(
    "./jobMatchRepository.js"
  );
  return defaultJobMatchRepository;
}

async function resolveMatchingService(matchingService, groqClient) {
  if (matchingService) {
    return matchingService;
  }
  if (groqClient) {
    return createJobMatchingService({ groqClient });
  }

  const { createGroqClient } = await import("../groq/groqClient.js");
  return createJobMatchingService({ groqClient: createGroqClient() });
}

export function createMatchingPipeline({
  repository,
  matchingService,
  groqClient,
  profile: configuredProfile,
  loadProfile = loadUserProfile,
} = {}) {
  return Object.freeze({
    async run({ jobs, profile: runProfile, reevaluate = false } = {}) {
      if (!Array.isArray(jobs)) {
        throw new TypeError("jobs must be an array.");
      }

      const profileInput = runProfile ?? configuredProfile;
      const validatedProfile = profileInput
        ? validateUserProfile(profileInput)
        : validateUserProfile(await loadProfile());

      const repositoryImpl = await resolveRepository(repository);
      const service = await resolveMatchingService(matchingService, groqClient);

      const failures = [];
      const preparedJobs = [];

      for (const [index, persistedJob] of jobs.entries()) {
        if (
          !persistedJob ||
          typeof persistedJob.id !== "string" ||
          persistedJob.id.trim() === ""
        ) {
          failures.push({
            index,
            jobId: null,
            code: "INVALID_JOB",
            message: "Persisted job must have a non-empty id.",
          });
          continue;
        }

        try {
          preparedJobs.push({
            index,
            persistedJob,
            normalizedJob: toNormalizedPersistedJob(persistedJob),
          });
        } catch (error) {
          failures.push({
            index,
            jobId: persistedJob.id,
            code: "INVALID_JOB",
            message: formatValidationIssues(error),
          });
        }
      }

      let matchedJobIds = new Set();
      if (!reevaluate && preparedJobs.length > 0) {
        const existingIds = await repositoryImpl.findMatchedJobIds(
          preparedJobs.map((item) => item.persistedJob.id),
        );
        matchedJobIds =
          existingIds instanceof Set ? existingIds : new Set(existingIds);
      }

      const results = [];
      let skippedAlreadyMatched = 0;

      for (const { index, persistedJob, normalizedJob } of preparedJobs) {
        if (!reevaluate && matchedJobIds.has(persistedJob.id)) {
          skippedAlreadyMatched += 1;
          continue;
        }

        try {
          const matchResponse = await service.matchJob(
            normalizedJob,
            validatedProfile,
          );
          const matchValidation = matchingResultSchema.safeParse(
            matchResponse?.result,
          );
          if (!matchValidation.success) {
            throw new MatchingError(
              `Matching service returned an invalid result: ${formatValidationIssues(matchValidation.error)}`,
              {
                code: "INVALID_AI_RESPONSE",
                cause: matchValidation.error,
              },
            );
          }

          const model =
            typeof matchResponse.model === "string" &&
            matchResponse.model.trim() !== ""
              ? matchResponse.model.trim()
              : null;

          const storedMatch = await repositoryImpl.upsertMatch(
            persistedJob.id,
            {
              ...matchValidation.data,
              model,
            },
          );

          results.push({
            jobId: persistedJob.id,
            matchId: storedMatch?.id ?? null,
            score: matchValidation.data.score,
            recommendation: matchValidation.data.recommendation,
            model,
          });
        } catch (error) {
          failures.push({
            index,
            jobId: persistedJob.id,
            code: error?.code ?? "MATCHING_FAILED",
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }

      return {
        totalReceived: jobs.length,
        matched: results.length,
        skippedAlreadyMatched,
        failed: failures.length,
        results,
        failures,
      };
    },
  });
}

export const defaultMatchingPipeline = createMatchingPipeline();

export function matchPersistedJobs(options = {}) {
  return defaultMatchingPipeline.run(options);
}

export async function ingestAndMatchJobs({
  matchingPipeline,
  ...ingestOptions
} = {}) {
  const service = createJobIngestionService({
    matchingPipeline: matchingPipeline ?? createMatchingPipeline(),
  });
  return service.ingest(ingestOptions);
}
