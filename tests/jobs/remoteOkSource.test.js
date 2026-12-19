import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { JobCollectionError } from "../../src/jobs/errors.js";
import {
  REMOTE_OK_API_URL,
  remoteOkSource,
} from "../../src/jobs/sources/remoteOkSource.js";

const rawMetadata = {
  last_updated: 1797694807,
  legal: "API Terms of Service: mention Remote OK as a source.",
};

const rawRemoteOkJob = {
  id: "1139241",
  position: "Senior Backend Engineer",
  company: "Example Co",
  location: "Worldwide",
  description: "<p>Build APIs.</p>",
  tags: ["node", "backend"],
  date: "2026-12-18T15:20:08+00:00",
  url: "https://remoteok.com/remote-jobs/remote-senior-backend-engineer-example-1139241",
  apply_url: "https://employer.example/apply/1139241",
  salary_min: 120000,
  salary_max: 160000,
  company_logo: "https://remoteok.com/company-logo.png",
  logo: "https://remoteok.com/logo.png",
};

function jsonResponse(body, init = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

function expectedNormalizedJob(overrides = {}) {
  return {
    externalId: "1139241",
    title: "Senior Backend Engineer",
    company: "Example Co",
    location: "Worldwide",
    description: "<p>Build APIs.</p>",
    applyUrl: "https://employer.example/apply/1139241",
    source: "remoteok",
    publishedAt: "2026-12-18T15:20:08.000Z",
    sourceUrl:
      "https://remoteok.com/remote-jobs/remote-senior-backend-engineer-example-1139241",
    employmentTypes: [],
    experienceLevel: null,
    salaryMin: 120000,
    salaryMax: 160000,
    salaryCurrency: "USD",
    salaryPeriod: "yearly",
    tags: ["node", "backend"],
    remote: null,
    ...overrides,
  };
}

describe("remoteOkSource", () => {
  it("skips the metadata element and normalizes actual jobs", async () => {
    const urls = [];
    const jobs = await remoteOkSource.collectJobs({
      fetchImpl: async (url) => {
        urls.push(url);
        return jsonResponse([rawMetadata, rawRemoteOkJob]);
      },
    });

    assert.deepEqual(urls, [REMOTE_OK_API_URL]);
    assert.deepEqual(jobs, [expectedNormalizedJob()]);
    const serialized = JSON.stringify(jobs);
    assert.equal(serialized.includes("company-logo.png"), false);
    assert.equal(serialized.includes("remoteok.com/logo.png"), false);
  });

  it("falls back to the listing URL when apply_url is empty and ignores zero salaries", async () => {
    const jobs = await remoteOkSource.collectJobs({
      fetchImpl: async () =>
        jsonResponse([
          rawMetadata,
          {
            ...rawRemoteOkJob,
            apply_url: " ",
            salary_min: 0,
            salary_max: 0,
          },
        ]),
    });

    assert.equal(jobs[0].applyUrl, rawRemoteOkJob.url);
    assert.equal(jobs[0].sourceUrl, rawRemoteOkJob.url);
    assert.equal(jobs[0].salaryMin, null);
    assert.equal(jobs[0].salaryMax, null);
    assert.equal(jobs[0].salaryCurrency, null);
    assert.equal(jobs[0].salaryPeriod, null);
  });

  it("handles empty feeds and metadata-only responses", async () => {
    const empty = await remoteOkSource.collectJobs({
      fetchImpl: async () => jsonResponse([]),
    });
    const metadataOnly = await remoteOkSource.collectJobs({
      fetchImpl: async () => jsonResponse([rawMetadata]),
    });

    assert.deepEqual(empty, []);
    assert.deepEqual(metadataOnly, []);
  });

  it("throws INVALID_RESPONSE when the payload is not an array", async () => {
    await assert.rejects(
      remoteOkSource.collectJobs({
        fetchImpl: async () => jsonResponse({ jobs: [rawRemoteOkJob] }),
      }),
      (error) => {
        assert.ok(error instanceof JobCollectionError);
        assert.equal(error.code, "INVALID_RESPONSE");
        assert.equal(error.source, "remoteok");
        return true;
      },
    );
  });

  it("throws INVALID_JOB with the failing index for malformed entries", async () => {
    await assert.rejects(
      remoteOkSource.collectJobs({
        fetchImpl: async () =>
          jsonResponse([
            rawMetadata,
            { id: "2", position: "Missing company", url: "https://example.com/2" },
          ]),
      }),
      (error) => {
        assert.ok(error instanceof JobCollectionError);
        assert.equal(error.code, "INVALID_JOB");
        assert.match(error.message, /index 1/);
        assert.match(error.message, /company/);
        return true;
      },
    );
  });

  it("reports HTTP errors and timeouts independently", async () => {
    await assert.rejects(
      remoteOkSource.collectJobs({
        fetchImpl: async () =>
          new Response("unavailable", {
            status: 503,
            statusText: "Service Unavailable",
          }),
      }),
      (error) => {
        assert.ok(error instanceof JobCollectionError);
        assert.equal(error.code, "HTTP_ERROR");
        assert.equal(error.source, "remoteok");
        return true;
      },
    );

    const fetchImpl = (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });

    await assert.rejects(
      remoteOkSource.collectJobs({ fetchImpl, timeoutMs: 20 }),
      (error) => {
        assert.ok(error instanceof JobCollectionError);
        assert.equal(error.code, "REQUEST_TIMEOUT");
        assert.equal(error.source, "remoteok");
        return true;
      },
    );
  });
});
