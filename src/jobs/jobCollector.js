import { JobCollectionError } from "./errors.js";
import { DEFAULT_REQUEST_TIMEOUT_MS } from "./httpClient.js";
import { validateJobSource } from "./jobSource.js";
import {
  formatValidationIssues,
  normalizedJobSchema,
} from "./normalizedJob.js";
import { getJobSource, listJobSources } from "./sources/index.js";

function resolveTimeoutMs(timeoutMs) {
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new JobCollectionError("timeoutMs must be a positive integer", {
      code: "INVALID_OPTIONS",
    });
  }
  return timeoutMs;
}

function resolveSource(sourceOrName) {
  return typeof sourceOrName === "string"
    ? getJobSource(sourceOrName)
    : validateJobSource(sourceOrName);
}

export async function collectJobsFromSource(sourceOrName, options = {}) {
  const source = resolveSource(sourceOrName);
  const timeoutMs = resolveTimeoutMs(
    options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
  );

  let jobs;
  try {
    jobs = await source.collectJobs({ ...options, timeoutMs });
  } catch (error) {
    if (error instanceof JobCollectionError) {
      throw error;
    }
    throw new JobCollectionError(
      `Job collection failed for source "${source.name}": ${formatValidationIssues(error)}`,
      { source: source.name, code: "COLLECTION_FAILED", cause: error },
    );
  }

  if (!Array.isArray(jobs)) {
    throw new JobCollectionError(
      `Job source "${source.name}" must return an array of normalized jobs`,
      { source: source.name, code: "INVALID_RESPONSE" },
    );
  }

  return jobs.map((job, index) => {
    const result = normalizedJobSchema.safeParse(job);
    if (!result.success) {
      throw new JobCollectionError(
        `Source "${source.name}" returned an invalid job at index ${index}: ${formatValidationIssues(result.error)}`,
        { source: source.name, code: "INVALID_JOB", cause: result.error },
      );
    }

    if (result.data.source !== source.name) {
      throw new JobCollectionError(
        `Source "${source.name}" returned a job with mismatched source "${result.data.source}" at index ${index}`,
        { source: source.name, code: "INVALID_JOB" },
      );
    }

    return result.data;
  });
}

export async function collectJobsFromSources({
  sources = listJobSources(),
  ...options
} = {}) {
  if (!Array.isArray(sources) || sources.length === 0) {
    throw new JobCollectionError(
      "At least one job source name is required",
      { code: "INVALID_OPTIONS" },
    );
  }

  const jobs = [];
  const errors = [];

  for (const sourceName of sources) {
    try {
      const sourceJobs = await collectJobsFromSource(sourceName, options);
      jobs.push(...sourceJobs);
    } catch (error) {
      if (error instanceof JobCollectionError) {
        errors.push({
          source: error.source ?? sourceName,
          code: error.code,
          message: error.message,
        });
      } else {
        errors.push({
          source: sourceName,
          code: "COLLECTION_FAILED",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  return { jobs, errors };
}
