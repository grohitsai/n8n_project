import {
  formatValidationIssues,
  normalizedJobSchema,
} from "./normalizedJob.js";

async function resolveRepository(repository) {
  if (repository) {
    return repository;
  }

  const { default: defaultJobRepository } = await import("./jobRepository.js");
  return defaultJobRepository;
}

export async function saveCollectedJobs(jobs, { repository } = {}) {
  if (!Array.isArray(jobs)) {
    throw new TypeError("jobs must be an array.");
  }

  const jobRepository = await resolveRepository(repository);
  const summary = {
    totalCollected: jobs.length,
    inserted: 0,
    skippedAsDuplicates: 0,
    failed: 0,
    insertedJobs: [],
    duplicates: [],
    failures: [],
  };

  for (const [index, candidate] of jobs.entries()) {
    const validation = normalizedJobSchema.safeParse(candidate);
    if (!validation.success) {
      summary.failed += 1;
      summary.failures.push({
        index,
        code: "INVALID_JOB",
        message: formatValidationIssues(validation.error),
      });
      continue;
    }

    const job = validation.data;

    try {
      const result = await jobRepository.saveJob(job);

      if (result?.status === "inserted") {
        summary.inserted += 1;
        summary.insertedJobs.push(result.job);
      } else if (result?.status === "duplicate") {
        summary.skippedAsDuplicates += 1;
        summary.duplicates.push({
          index,
          source: job.source,
          externalId: job.externalId,
          applyUrl: job.applyUrl,
          existingJobId: result.existingJob?.id ?? null,
        });
      } else {
        throw new Error(
          `Unexpected repository result status: ${String(result?.status)}`,
        );
      }
    } catch (error) {
      summary.failed += 1;
      summary.failures.push({
        index,
        code: error?.code ?? "PERSISTENCE_ERROR",
        message: error instanceof Error ? error.message : String(error),
        source: job.source,
        externalId: job.externalId,
        applyUrl: job.applyUrl,
      });
    }
  }

  return summary;
}
