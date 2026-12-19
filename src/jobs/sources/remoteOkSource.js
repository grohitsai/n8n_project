import { JobCollectionError } from "../errors.js";
import { DEFAULT_REQUEST_TIMEOUT_MS, fetchJson } from "../httpClient.js";
import { createJobSource } from "../jobSource.js";
import {
  formatValidationIssues,
  normalizeJob,
} from "../normalizedJob.js";

export const REMOTE_OK_API_URL = "https://remoteok.com/api";
export const REMOTE_OK_SOURCE_NAME = "remoteok";

// Remote OK's feed is a single JSON array whose first element is legal/API
// metadata rather than a job. The terms require crediting Remote OK and linking
// back to the Remote OK job URL; the logo/company_logo fields must not be used.
function nonEmptyString(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function positiveNumberOrNull(value) {
  const parsed =
    typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) && parsed > 0
    ? parsed
    : null;
}

function epochToIsoDate(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  const date = new Date(value * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function mapRemoteOkJob(rawJob) {
  if (!rawJob || typeof rawJob !== "object") {
    return rawJob;
  }

  const applyUrl =
    nonEmptyString(rawJob.apply_url) ??
    nonEmptyString(rawJob.url) ??
    rawJob.apply_url ??
    rawJob.url ??
    null;
  const salaryMin = positiveNumberOrNull(rawJob.salary_min);
  const salaryMax = positiveNumberOrNull(rawJob.salary_max);
  const hasSalary = salaryMin !== null || salaryMax !== null;

  return {
    externalId:
      rawJob.id === null || rawJob.id === undefined ? null : String(rawJob.id),
    title: rawJob.position,
    company: rawJob.company,
    location: rawJob.location,
    description: rawJob.description,
    applyUrl,
    source: REMOTE_OK_SOURCE_NAME,
    publishedAt: rawJob.date ?? epochToIsoDate(rawJob.epoch),
    sourceUrl: nonEmptyString(rawJob.url),
    employmentTypes: rawJob.job_types,
    experienceLevel: rawJob.experience_level ?? rawJob.experienceLevel ?? null,
    salaryMin,
    salaryMax,
    salaryCurrency: hasSalary ? (rawJob.salary_currency ?? "USD") : null,
    salaryPeriod: hasSalary ? (rawJob.salary_period ?? "yearly") : null,
    tags: rawJob.tags,
    remote: typeof rawJob.remote === "boolean" ? rawJob.remote : null,
  };
}

export const remoteOkSource = createJobSource({
  name: REMOTE_OK_SOURCE_NAME,
  async collectJobs({
    fetchImpl,
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  } = {}) {
    const payload = await fetchJson(REMOTE_OK_API_URL, {
      source: REMOTE_OK_SOURCE_NAME,
      fetchImpl,
      timeoutMs,
    });

    if (!Array.isArray(payload)) {
      throw new JobCollectionError(
        "Remote OK API response was not an array",
        { source: REMOTE_OK_SOURCE_NAME, code: "INVALID_RESPONSE" },
      );
    }

    if (payload.length <= 1) {
      return [];
    }

    const jobs = [];
    for (let index = 1; index < payload.length; index += 1) {
      try {
        jobs.push(normalizeJob(mapRemoteOkJob(payload[index])));
      } catch (error) {
        throw new JobCollectionError(
          `Invalid job at index ${index} from ${REMOTE_OK_SOURCE_NAME}: ${formatValidationIssues(error)}`,
          { source: REMOTE_OK_SOURCE_NAME, code: "INVALID_JOB", cause: error },
        );
      }
    }

    return jobs;
  },
});
