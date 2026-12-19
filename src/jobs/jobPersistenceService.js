import {
  formatValidationIssues,
  normalizedJobSchema,
} from "./normalizedJob.js";

export const DEFAULT_PROCESSABLE_JOB_LIMIT = 100;

async function resolveRepository(repository) {
  if (repository) {
    return repository;
  }

  const { default: defaultJobRepository } = await import("./jobRepository.js");
  return defaultJobRepository;
}

function getInsertedJobIds(insertedJobs) {
  return insertedJobs
    .map((job) => job?.id)
    .filter((id) => typeof id === "string" && id.trim() !== "");
}

function buildProcessableJobs(insertedJobs, previouslyUnmatched, limit) {
  if (limit <= 0) {
    return [];
  }

  const processableJobs = [];
  const seenIds = new Set();

  for (const job of [...insertedJobs, ...previouslyUnmatched]) {
    if (!job || typeof job !== "object") {
      continue;
    }

    if (typeof job.id === "string" && job.id.trim() !== "") {
      if (seenIds.has(job.id)) {
        continue;
      }
      seenIds.add(job.id);
    }

    processableJobs.push(job);
    if (processableJobs.length >= limit) {
      break;
    }
  }

  return processableJobs;
}

export async function saveCollectedJobs(
  jobs,
  {
    repository,
    processableJobLimit = DEFAULT_PROCESSABLE_JOB_LIMIT,
  } = {},
) {
  if (!Array.isArray(jobs)) {
    throw new TypeError("jobs must be an array.");
  }
  if (!Number.isInteger(processableJobLimit) || processableJobLimit < 0) {
    throw new TypeError("processableJobLimit must be a non-negative integer.");
  }

  const jobRepository = await resolveRepository(repository);
  const summary = {
    totalCollected: jobs.length,
    inserted: 0,
    skippedAsDuplicates: 0,
    failed: 0,
    insertedJobs: [],
    processableJobs: [],
    totalProcessable: 0,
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

  let previouslyUnmatched = [];
  const remainingLimit = Math.max(
    processableJobLimit - summary.insertedJobs.length,
    0,
  );

  if (
    remainingLimit > 0 &&
    typeof jobRepository.findJobsWithoutMatch === "function"
  ) {
    try {
      const unmatchedJobs = await jobRepository.findJobsWithoutMatch({
        limit: remainingLimit,
        excludeJobIds: getInsertedJobIds(summary.insertedJobs),
      });

      if (!Array.isArray(unmatchedJobs)) {
        throw new TypeError("Unmatched job lookup must return an array.");
      }
      previouslyUnmatched = unmatchedJobs;
    } catch {
      summary.failures.push({
        index: null,
        code: "PROCESSABLE_JOBS_LOOKUP_ERROR",
        message: "Unable to load previously stored jobs that need matching.",
        source: null,
        externalId: null,
        applyUrl: null,
      });
    }
  }

  summary.processableJobs = buildProcessableJobs(
    summary.insertedJobs,
    previouslyUnmatched,
    processableJobLimit,
  );
  summary.totalProcessable = summary.processableJobs.length;

  return summary;
}
