import { JobCollectionError } from "../errors.js";
import { DEFAULT_REQUEST_TIMEOUT_MS, fetchJson } from "../httpClient.js";
import { createJobSource } from "../jobSource.js";
import {
  formatValidationIssues,
  normalizeJob,
} from "../normalizedJob.js";

export const REMOTIVE_API_URL = "https://remotive.com/api/remote-jobs";
export const REMOTIVE_SOURCE_NAME = "remotive";

// Remotive's public API terms require linking back to the Remotive job URL
// (used as applyUrl) and crediting Remotive as the source. Requests should
// stay infrequent (Remotive advises no more than about 4 per day).
function buildRemotiveTags(rawJob) {
  const tags = [];

  if (typeof rawJob.category === "string") {
    const category = rawJob.category.trim();
    if (category !== "") {
      tags.push(category);
    }
  }

  if (Array.isArray(rawJob.tags)) {
    tags.push(...rawJob.tags);
  } else if (typeof rawJob.tags === "string") {
    const singleTag = rawJob.tags.trim();
    if (singleTag !== "") {
      tags.push(singleTag);
    }
  }

  return tags;
}

export function mapRemotiveJob(rawJob) {
  if (!rawJob || typeof rawJob !== "object") {
    return rawJob;
  }

  return {
    externalId:
      rawJob.id === null || rawJob.id === undefined ? null : String(rawJob.id),
    title: rawJob.title,
    company: rawJob.company_name,
    location: rawJob.candidate_required_location,
    description: rawJob.description,
    applyUrl: rawJob.url,
    source: REMOTIVE_SOURCE_NAME,
    publishedAt: rawJob.publication_date,
    sourceUrl: rawJob.url,
    employmentTypes: rawJob.job_type ?? null,
    experienceLevel: rawJob.experience_level ?? rawJob.experienceLevel ?? null,
    tags: buildRemotiveTags(rawJob),
    remote: true,
  };
}

export const remotiveSource = createJobSource({
  name: REMOTIVE_SOURCE_NAME,
  async collectJobs({
    fetchImpl,
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  } = {}) {
    const payload = await fetchJson(REMOTIVE_API_URL, {
      source: REMOTIVE_SOURCE_NAME,
      fetchImpl,
      timeoutMs,
    });

    if (!payload || !Array.isArray(payload.jobs)) {
      throw new JobCollectionError(
        "Remotive API response did not include a jobs array",
        { source: REMOTIVE_SOURCE_NAME, code: "INVALID_RESPONSE" },
      );
    }

    return payload.jobs.map((rawJob, index) => {
      try {
        return normalizeJob(mapRemotiveJob(rawJob));
      } catch (error) {
        throw new JobCollectionError(
          `Invalid job at index ${index} from ${REMOTIVE_SOURCE_NAME}: ${formatValidationIssues(error)}`,
          { source: REMOTIVE_SOURCE_NAME, code: "INVALID_JOB", cause: error },
        );
      }
    });
  },
});
