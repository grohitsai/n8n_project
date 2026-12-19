import { JobCollectionError } from "../errors.js";
import { DEFAULT_REQUEST_TIMEOUT_MS, fetchJson } from "../httpClient.js";
import { createJobSource } from "../jobSource.js";
import {
  formatValidationIssues,
  normalizeJob,
} from "../normalizedJob.js";

export const ARBEITNOW_API_URL = "https://www.arbeitnow.com/api/job-board-api";
export const ARBEITNOW_SOURCE_NAME = "arbeitnow";
export const ARBEITNOW_MAX_PAGES = 2;

function nonEmptyString(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function mapCreatedAt(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    const date = new Date(value * 1000);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const date = new Date(Number(value.trim()) * 1000);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  return value;
}

export function mapArbeitnowJob(rawJob) {
  if (!rawJob || typeof rawJob !== "object") {
    return rawJob;
  }

  const sourceUrl = nonEmptyString(rawJob.url);

  return {
    externalId:
      rawJob.slug === null || rawJob.slug === undefined
        ? null
        : String(rawJob.slug),
    title: rawJob.title,
    company: rawJob.company_name,
    location: rawJob.location,
    description: rawJob.description,
    applyUrl: rawJob.url,
    source: ARBEITNOW_SOURCE_NAME,
    publishedAt: mapCreatedAt(rawJob.created_at),
    sourceUrl,
    employmentTypes: rawJob.job_types,
    experienceLevel: rawJob.experience_level ?? rawJob.experienceLevel ?? null,
    tags: rawJob.tags,
    remote: typeof rawJob.remote === "boolean" ? rawJob.remote : null,
  };
}

function resolveMaxPages(maxPages) {
  if (!Number.isInteger(maxPages) || maxPages <= 0) {
    return ARBEITNOW_MAX_PAGES;
  }
  return Math.min(maxPages, ARBEITNOW_MAX_PAGES);
}

function buildArbeitnowUrl(page) {
  if (page <= 1) {
    return ARBEITNOW_API_URL;
  }

  const url = new URL(ARBEITNOW_API_URL);
  url.searchParams.set("page", String(page));
  return url.toString();
}

function hasNextPage(payload) {
  const nextLink = payload.links?.next;
  if (typeof nextLink === "string" && nextLink.trim() !== "") {
    return true;
  }

  const currentPage = payload.meta?.current_page;
  const lastPage = payload.meta?.last_page;
  if (Number.isInteger(currentPage) && Number.isInteger(lastPage)) {
    return currentPage < lastPage;
  }

  return false;
}

export const arbeitnowSource = createJobSource({
  name: ARBEITNOW_SOURCE_NAME,
  async collectJobs({
    fetchImpl,
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
    maxPages,
  } = {}) {
    const pageLimit = resolveMaxPages(maxPages);
    const jobs = [];
    const seenKeys = new Set();
    let page = 1;
    let pagesFetched = 0;
    let rawJobIndex = 0;

    while (pagesFetched < pageLimit) {
      const payload = await fetchJson(buildArbeitnowUrl(page), {
        source: ARBEITNOW_SOURCE_NAME,
        fetchImpl,
        timeoutMs,
      });
      pagesFetched += 1;

      if (!payload || typeof payload !== "object" || !Array.isArray(payload.data)) {
        throw new JobCollectionError(
          "Arbeitnow API response did not include a data array",
          { source: ARBEITNOW_SOURCE_NAME, code: "INVALID_RESPONSE" },
        );
      }

      for (const rawJob of payload.data) {
        const index = rawJobIndex;
        rawJobIndex += 1;
        let job;
        try {
          job = normalizeJob(mapArbeitnowJob(rawJob));
        } catch (error) {
          throw new JobCollectionError(
            `Invalid job at index ${index} from ${ARBEITNOW_SOURCE_NAME}: ${formatValidationIssues(error)}`,
            { source: ARBEITNOW_SOURCE_NAME, code: "INVALID_JOB", cause: error },
          );
        }

        const dedupeKey = job.externalId ?? job.applyUrl;
        if (seenKeys.has(dedupeKey)) {
          continue;
        }
        seenKeys.add(dedupeKey);
        jobs.push(job);
      }

      if (
        payload.data.length === 0 ||
        !hasNextPage(payload) ||
        pagesFetched >= pageLimit
      ) {
        break;
      }

      page += 1;
    }

    return jobs;
  },
});
