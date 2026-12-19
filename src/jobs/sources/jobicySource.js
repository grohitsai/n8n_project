import { JobCollectionError } from "../errors.js";
import { DEFAULT_REQUEST_TIMEOUT_MS, fetchJson } from "../httpClient.js";
import { createJobSource } from "../jobSource.js";
import {
  formatValidationIssues,
  normalizeJob,
} from "../normalizedJob.js";

export const JOBICY_API_URL = "https://jobicy.com/api/jobs";
export const JOBICY_SOURCE_NAME = "jobicy";
export const JOBICY_MAX_PAGES = 2;
export const JOBICY_PAGE_SIZE = 100;

// Jobicy's public API allows 100 jobs per page and uses an opaque cursor.
// Requests are bounded to two pages per collection run, and callers should
// cache results / start new traversals no more than once per hour.
export function mapJobicyJob(rawJob) {
  if (!rawJob || typeof rawJob !== "object") {
    return rawJob;
  }

  return {
    externalId:
      rawJob.id === null || rawJob.id === undefined ? null : String(rawJob.id),
    title: rawJob.jobTitle,
    company: rawJob.companyName,
    location: rawJob.jobGeo,
    description: rawJob.jobDescription ?? rawJob.jobExcerpt ?? null,
    applyUrl: rawJob.url,
    source: JOBICY_SOURCE_NAME,
    publishedAt: rawJob.pubDate ?? null,
    sourceUrl: rawJob.url ?? null,
    employmentTypes: rawJob.jobType,
    experienceLevel: rawJob.jobLevel ?? null,
    salaryMin: rawJob.salaryMin ?? null,
    salaryMax: rawJob.salaryMax ?? null,
    salaryCurrency: rawJob.salaryCurrency ?? null,
    salaryPeriod: rawJob.salaryPeriod ?? null,
    tags: rawJob.tags ?? rawJob.jobIndustry,
    remote: typeof rawJob.remote === "boolean" ? rawJob.remote : null,
  };
}

function resolveMaxPages(maxPages) {
  if (!Number.isInteger(maxPages) || maxPages <= 0) {
    return JOBICY_MAX_PAGES;
  }
  return Math.min(maxPages, JOBICY_MAX_PAGES);
}

function buildJobicyUrl(cursor) {
  if (!cursor) {
    return JOBICY_API_URL;
  }

  const url = new URL(JOBICY_API_URL);
  url.searchParams.set("cursor", cursor);
  return url.toString();
}

export const jobicySource = createJobSource({
  name: JOBICY_SOURCE_NAME,
  async collectJobs({
    fetchImpl,
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
    maxPages,
  } = {}) {
    const pageLimit = resolveMaxPages(maxPages);
    const jobs = [];
    const seenKeys = new Set();
    let cursor = null;
    let pagesFetched = 0;
    let rawJobIndex = 0;

    while (pagesFetched < pageLimit) {
      const payload = await fetchJson(buildJobicyUrl(cursor), {
        source: JOBICY_SOURCE_NAME,
        fetchImpl,
        timeoutMs,
      });
      pagesFetched += 1;

      if (!payload || typeof payload !== "object" || !Array.isArray(payload.jobs)) {
        throw new JobCollectionError(
          "Jobicy API response did not include a jobs array",
          { source: JOBICY_SOURCE_NAME, code: "INVALID_RESPONSE" },
        );
      }

      if (payload.success === false) {
        throw new JobCollectionError(
          "Jobicy API returned an unsuccessful response",
          { source: JOBICY_SOURCE_NAME, code: "INVALID_RESPONSE" },
        );
      }

      for (const rawJob of payload.jobs) {
        const index = rawJobIndex;
        rawJobIndex += 1;
        let job;
        try {
          job = normalizeJob(mapJobicyJob(rawJob));
        } catch (error) {
          throw new JobCollectionError(
            `Invalid job at index ${index} from ${JOBICY_SOURCE_NAME}: ${formatValidationIssues(error)}`,
            { source: JOBICY_SOURCE_NAME, code: "INVALID_JOB", cause: error },
          );
        }

        const dedupeKey = job.externalId ?? job.applyUrl;
        if (seenKeys.has(dedupeKey)) {
          continue;
        }
        seenKeys.add(dedupeKey);
        jobs.push(job);
      }

      const nextCursor =
        typeof payload.nextCursor === "string" &&
        payload.nextCursor.trim() !== ""
          ? payload.nextCursor
          : null;

      if (
        !nextCursor ||
        payload.hasMore === false ||
        nextCursor === cursor ||
        pagesFetched >= pageLimit
      ) {
        break;
      }

      cursor = nextCursor;
    }

    return jobs;
  },
});
