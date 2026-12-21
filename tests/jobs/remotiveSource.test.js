import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { JobCollectionError } from "../../src/jobs/errors.js";
import {
  REMOTIVE_API_URL,
  remotiveSource,
} from "../../src/jobs/sources/remotiveSource.js";

const rawRemotiveJob = {
  id: 2091220,
  url: "https://remotive.com/remote-jobs/example-2091220",
  title: "Backend Engineer",
  company_name: "Example Co",
  candidate_required_location: "Remote",
  description: "<p>Build reliable APIs.</p>",
  publication_date: "2026-12-17T08:53:56",
};

function jsonResponse(body, init = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

describe("remotiveSource", () => {
  it("maps Remotive jobs to the normalized job shape", async () => {
    const jobs = await remotiveSource.collectJobs({
      fetchImpl: async (url) => {
        assert.equal(url, REMOTIVE_API_URL);
        return jsonResponse({ jobs: [rawRemotiveJob] });
      },
    });

    assert.deepEqual(jobs, [
      {
        externalId: "2091220",
        title: "Backend Engineer",
        company: "Example Co",
        location: "Remote",
        description: "<p>Build reliable APIs.</p>",
        applyUrl: "https://remotive.com/remote-jobs/example-2091220",
        source: "remotive",
        publishedAt: "2026-12-17T08:53:56.000Z",
        sourceUrl: "https://remotive.com/remote-jobs/example-2091220",
        employmentTypes: [],
        experienceLevel: null,
        salaryMin: null,
        salaryMax: null,
        salaryCurrency: null,
        salaryPeriod: null,
        tags: [],
        remote: true,
      },
    ]);
  });

  it("preserves job_type, category, tags, and optional experience_level while ignoring free-form salary", async () => {
    const jobs = await remotiveSource.collectJobs({
      fetchImpl: async () =>
        jsonResponse({
          jobs: [
            {
              ...rawRemotiveJob,
              id: 2091221,
              job_type: "full_time",
              category: "Software Development",
              tags: ["node.js", "PostgreSQL", "Software Development", "  "],
              salary: "$80,000 - $100,000",
              experience_level: "entry",
              candidate_required_location: "USA Only",
            },
          ],
        }),
    });

    assert.deepEqual(jobs, [
      {
        externalId: "2091221",
        title: "Backend Engineer",
        company: "Example Co",
        location: "USA Only",
        description: "<p>Build reliable APIs.</p>",
        applyUrl: "https://remotive.com/remote-jobs/example-2091220",
        source: "remotive",
        publishedAt: "2026-12-17T08:53:56.000Z",
        sourceUrl: "https://remotive.com/remote-jobs/example-2091220",
        employmentTypes: ["full_time"],
        experienceLevel: "entry",
        salaryMin: null,
        salaryMax: null,
        salaryCurrency: null,
        salaryPeriod: null,
        tags: ["Software Development", "node.js", "PostgreSQL"],
        remote: true,
      },
    ]);
  });

  it("handles null or empty optional Remotive metadata without failing", async () => {
    const jobs = await remotiveSource.collectJobs({
      fetchImpl: async () =>
        jsonResponse({
          jobs: [
            {
              ...rawRemotiveJob,
              job_type: null,
              category: "   ",
              tags: null,
              salary: "",
            },
          ],
        }),
    });

    assert.deepEqual(jobs[0].employmentTypes, []);
    assert.deepEqual(jobs[0].tags, []);
    assert.equal(jobs[0].experienceLevel, null);
    assert.equal(jobs[0].remote, true);
  });

  it("rejects malformed non-string tag entries", async () => {
    await assert.rejects(
      remotiveSource.collectJobs({
        fetchImpl: async () =>
          jsonResponse({
            jobs: [{ ...rawRemotiveJob, tags: ["node.js", 123] }],
          }),
      }),
      (error) => {
        assert.ok(error instanceof JobCollectionError);
        assert.equal(error.code, "INVALID_JOB");
        assert.match(error.message, /tags/);
        return true;
      },
    );
  });

  it("throws INVALID_RESPONSE when the jobs array is missing", async () => {
    await assert.rejects(
      remotiveSource.collectJobs({
        fetchImpl: async () => jsonResponse({ "job-count": 0 }),
      }),
      (error) => {
        assert.ok(error instanceof JobCollectionError);
        assert.equal(error.code, "INVALID_RESPONSE");
        assert.equal(error.source, "remotive");
        return true;
      },
    );
  });

  it("throws INVALID_JOB with the failing index for malformed entries", async () => {
    await assert.rejects(
      remotiveSource.collectJobs({
        fetchImpl: async () =>
          jsonResponse({
            jobs: [rawRemotiveJob, { id: 2, title: "Missing company" }],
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

  it("returns an empty array for empty results and reports HTTP errors", async () => {
    const emptyJobs = await remotiveSource.collectJobs({
      fetchImpl: async () => jsonResponse({ jobs: [] }),
    });

    assert.deepEqual(emptyJobs, []);

    await assert.rejects(
      remotiveSource.collectJobs({
        fetchImpl: async () =>
          new Response("unavailable", {
            status: 503,
            statusText: "Service Unavailable",
          }),
      }),
      (error) => {
        assert.ok(error instanceof JobCollectionError);
        assert.equal(error.code, "HTTP_ERROR");
        assert.equal(error.source, "remotive");
        return true;
      },
    );
  });

  it("propagates timeout errors from the HTTP client", async () => {
    const fetchImpl = (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });

    await assert.rejects(
      remotiveSource.collectJobs({ fetchImpl, timeoutMs: 20 }),
      (error) => {
        assert.ok(error instanceof JobCollectionError);
        assert.equal(error.code, "REQUEST_TIMEOUT");
        assert.equal(error.source, "remotive");
        return true;
      },
    );
  });
});
