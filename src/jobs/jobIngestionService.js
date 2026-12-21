import {
  loadUserProfile,
  validateUserProfile,
} from "../config/userProfile.js";
import { collectJobsFromSources } from "./jobCollector.js";
import { saveCollectedJobs } from "./jobPersistenceService.js";
import { rankJobsByProfile } from "./jobRelevanceRanker.js";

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

async function resolveRankingProfile(runProfile, configuredProfile, loadProfile) {
  if (runProfile === null) {
    return null;
  }

  const explicitProfile =
    runProfile !== undefined ? runProfile : configuredProfile;

  if (explicitProfile === null) {
    return null;
  }

  try {
    const candidate =
      explicitProfile !== undefined ? explicitProfile : await loadProfile();
    return validateUserProfile(candidate);
  } catch {
    return null;
  }
}

export function createJobIngestionService({
  repository,
  collectJobs = collectJobsFromSources,
  matchingPipeline,
  processableJobLimit,
  unmatchedCandidatePoolLimit,
  profile: configuredProfile,
  loadProfile = loadUserProfile,
  rankJobs = rankJobsByProfile,
} = {}) {
  return Object.freeze({
    async ingest(options = {}) {
      const { profile, reevaluate, ...collectionOptions } = options;
      const collectionResult = await collectJobs(collectionOptions);
      const collectedJobs = Array.isArray(collectionResult?.jobs)
        ? collectionResult.jobs
        : [];
      const errors = Array.isArray(collectionResult?.errors)
        ? collectionResult.errors
        : [];

      const rankingProfile =
        typeof loadProfile === "function" ||
        profile !== undefined ||
        configuredProfile !== undefined
          ? await resolveRankingProfile(profile, configuredProfile, loadProfile)
          : null;

      const jobs =
        rankingProfile && typeof rankJobs === "function"
          ? rankJobs(collectedJobs, rankingProfile)
          : collectedJobs;

      const persistence = await saveCollectedJobs(jobs, {
        repository,
        processableJobLimit,
        unmatchedCandidatePoolLimit,
        profile: rankingProfile,
        rankJobs,
      });
      const result = {
        collection: {
          collected: collectedJobs.length,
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
