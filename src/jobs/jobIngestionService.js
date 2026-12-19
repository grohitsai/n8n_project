import { collectJobsFromSources } from "./jobCollector.js";
import { saveCollectedJobs } from "./jobPersistenceService.js";

function buildMatchingPipelineError(totalReceived, error) {
  return {
    totalReceived,
    matched: 0,
    skippedAlreadyMatched: 0,
    failed: 0,
    results: [],
    failures: [],
    error: {
      code: error?.code ?? "MATCHING_ERROR",
      message: error instanceof Error ? error.message : String(error),
    },
  };
}

export function createJobIngestionService({
  repository,
  collectJobs = collectJobsFromSources,
  matchingPipeline,
  processableJobLimit,
} = {}) {
  return Object.freeze({
    async ingest(options = {}) {
      const { profile, reevaluate, ...collectionOptions } = options;
      const collectionResult = await collectJobs(collectionOptions);
      const jobs = Array.isArray(collectionResult?.jobs)
        ? collectionResult.jobs
        : [];
      const errors = Array.isArray(collectionResult?.errors)
        ? collectionResult.errors
        : [];

      const persistence = await saveCollectedJobs(jobs, {
        repository,
        processableJobLimit,
      });
      const result = {
        collection: {
          collected: jobs.length,
          errors,
        },
        persistence,
      };

      if (matchingPipeline) {
        try {
          result.matching = await matchingPipeline.run({
            jobs: persistence.insertedJobs,
            profile,
            reevaluate: reevaluate === true,
          });
        } catch (error) {
          result.matching = buildMatchingPipelineError(
            persistence.insertedJobs.length,
            error,
          );
        }
      }

      return result;
    },
  });
}

export const defaultJobIngestionService = createJobIngestionService();

export function ingestJobs(options = {}) {
  return defaultJobIngestionService.ingest(options);
}
