const FOREIGN_KEY_CONSTRAINT_ERROR_CODE = "P2003";

async function resolveJobRepository(jobRepository) {
  if (jobRepository) {
    return jobRepository;
  }

  const { default: defaultJobRepository } = await import(
    "../jobs/jobRepository.js"
  );
  return defaultJobRepository;
}

async function resolveMatchRepository(matchRepository) {
  if (matchRepository) {
    return matchRepository;
  }

  const { default: defaultJobMatchRepository } = await import(
    "./jobMatchRepository.js"
  );
  return defaultJobMatchRepository;
}

export function createJobMatchPersistenceService({
  jobRepository,
  matchRepository,
} = {}) {
  return Object.freeze({
    async saveMatch(jobId, match) {
      if (typeof jobId !== "string" || jobId.trim() === "") {
        throw new TypeError("jobId must be a non-empty string.");
      }

      const jobRepositoryImpl = await resolveJobRepository(jobRepository);
      const matchRepositoryImpl = await resolveMatchRepository(matchRepository);

      if (typeof jobRepositoryImpl?.findJobById !== "function") {
        throw new TypeError(
          "A job repository with findJobById() is required.",
        );
      }
      if (typeof matchRepositoryImpl?.upsertMatch !== "function") {
        throw new TypeError(
          "A match repository with upsertMatch() is required.",
        );
      }

      const job = await jobRepositoryImpl.findJobById(jobId);
      if (!job) {
        return { status: "job_not_found", jobId };
      }

      try {
        const storedMatch = await matchRepositoryImpl.upsertMatch(jobId, match);
        return { status: "stored", jobId, match: storedMatch };
      } catch (error) {
        if (error?.code === FOREIGN_KEY_CONSTRAINT_ERROR_CODE) {
          return { status: "job_not_found", jobId };
        }
        throw error;
      }
    },
  });
}

export const defaultJobMatchPersistenceService =
  createJobMatchPersistenceService();

export function saveJobMatch(jobId, match) {
  return defaultJobMatchPersistenceService.saveMatch(jobId, match);
}
