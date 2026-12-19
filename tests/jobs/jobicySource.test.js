import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { JobCollectionError } from "../../src/jobs/errors.js";
import {
  JOBICY_API_URL,
  jobicySource,
} from "../../src/jobs/sources/jobicySource.js";

const rawJobicyJob = {
  id: 170043,
  url: "https://jobicy.com/jobs/170043-senior-software-engineer-mobile",
  jobTitle: "Senior Software Engineer (Mobile)",
  companyName: "CentralReach",
  companyLogo: "https://jobicy.com/data/logo.png",
  jobGeo: "USA",
  jobType: ["Full-Time", "Contract"],
  jobLevel: "Senior",
  jobIndustry: ["Engineering", "Software"],
  jobDescription: "<p>Build mobile apps.</p>",
  pubDate: "2026-12-19T12:38:24+00:00",
  salaryMin: 160000,
  salaryMax: 180000,
  salaryCurrency: "USD",
  salaryPeriod: "yearly",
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
    externalId: "170043",
    title: "Senior Software Engineer (Mobile)",
    company: "CentralReach",
    location: "USA",
    description: "<p>Build mobile apps.</p>",
    applyUrl: "https://jobicy.com/jobs/170043-senior-software-engineer-mobile",
    source: "jobicy",
    publishedAt: "2026-12-19T12:38:24.000Z",
    sourceUrl: "https://jobicy.com/jobs/170043-senior-software-engineer-mobile",
    employmentTypes: ["Full-Time", "Contract"],
    experienceLevel: "Senior",
    salaryMin: 160000,
    salaryMax: 180000,
    salaryCurrency: "USD",
    salaryPeriod: "yearly",
    tags: ["Engineering", "Software"],
    remote: null,
    ...overrides,
  };
}

describe("jobicySource", () => {
  it("maps Jobicy jobs to the normalized shape and preserves metadata", async () => {
    const urls = [];
    const jobs = await jobicySource.collectJobs({
      fetchImpl: async (url) => {
        urls.push(url);
        return jsonResponse({
          jobs: [rawJobicyJob],
          nextCursor: null,
          hasMore: false,
          success: true,
        });
      },
    });

    assert.deepEqual(urls, [JOBICY_API_URL]);
    assert.deepEqual(jobs, [expectedNormalizedJob()]);
    assert.equal(JSON.stringify(jobs).includes("companyLogo"), false);
  });

  it("follows cursor pagination up to the two-page cap and deduplicates jobs", async () => {
    const urls = [];
    const secondJob = {
      ...rawJobicyJob,
      id: 170044,
      url: "https://jobicy.com/jobs/170044-backend-engineer",
      jobTitle: "Backend Engineer",
    };
    const jobs = await jobicySource.collectJobs({
      maxPages: 10,
      fetchImpl: async (url) => {
        urls.push(url);
        if (urls.length === 1) {
          return jsonResponse({
            jobs: [rawJobicyJob],
            nextCursor: "cursor-1",
            hasMore: true,
          });
        }
        return jsonResponse({
          jobs: [rawJobicyJob, secondJob],
          nextCursor: "cursor-2",
          hasMore: true,
        });
      },
    });

    assert.deepEqual(urls, [
      JOBICY_API_URL,
      `${JOBICY_API_URL}?cursor=cursor-1`,
    ]);
    assert.equal(jobs.length, 2);
    assert.equal(jobs[0].externalId, "170043");
    assert.equal(jobs[1].externalId, "170044");
  });

  it("stops pagination when hasMore is false even if a cursor is present", async () => {
    let calls = 0;
    const jobs = await jobicySource.collectJobs({
      fetchImpl: async () => {
        calls += 1;
        return jsonResponse({
          jobs: [rawJobicyJob],
          nextCursor: "cursor-1",
          hasMore: false,
        });
      },
    });

    assert.equal(calls, 1);
    assert.equal(jobs.length, 1);
  });

  it("returns an empty array for empty results", async () => {
    const jobs = await jobicySource.collectJobs({
      fetchImpl: async () =>
        jsonResponse({ jobs: [], nextCursor: null, hasMore: false }),
    });

    assert.deepEqual(jobs, []);
  });

  it("throws INVALID_RESPONSE when the jobs array is missing", async () => {
    await assert.rejects(
      jobicySource.collectJobs({
        fetchImpl: async () => jsonResponse({ jobCount: 0 }),
      }),
      (error) => {
        assert.ok(error instanceof JobCollectionError);
        assert.equal(error.code, "INVALID_RESPONSE");
        assert.equal(error.source, "jobicy");
        return true;
      },
    );
  });

  it("throws INVALID_JOB with the failing index for malformed entries", async () => {
    await assert.rejects(
      jobicySource.collectJobs({
        fetchImpl: async () =>
          jsonResponse({
            jobs: [rawJobicyJob, { id: 2, jobTitle: "Missing company" }],
            nextCursor: null,
            hasMore: false,
          }),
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
      jobicySource.collectJobs({
        fetchImpl: async () =>
          new Response("rate limited", {
            status: 429,
            statusText: "Too Many Requests",
          }),
      }),
      (error) => {
        assert.ok(error instanceof JobCollectionError);
        assert.equal(error.code, "HTTP_ERROR");
        assert.equal(error.source, "jobicy");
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
      jobicySource.collectJobs({ fetchImpl, timeoutMs: 20 }),
      (error) => {
        assert.ok(error instanceof JobCollectionError);
        assert.equal(error.code, "REQUEST_TIMEOUT");
        assert.equal(error.source, "jobicy");
        return true;
      },
    );
  });
});
