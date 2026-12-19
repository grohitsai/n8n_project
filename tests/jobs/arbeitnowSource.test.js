import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { JobCollectionError } from "../../src/jobs/errors.js";
import {
  ARBEITNOW_API_URL,
  arbeitnowSource,
} from "../../src/jobs/sources/arbeitnowSource.js";

const rawArbeitnowJob = {
  slug: "senior-backend-engineer-berlin-123",
  company_name: "Example GmbH",
  title: "Senior Backend Engineer",
  description: "<p>Build APIs.</p>",
  remote: true,
  url: "https://www.arbeitnow.com/jobs/companies/example-gmbh/senior-backend-engineer-berlin-123",
  tags: ["Engineering", "Remote"],
  job_types: ["Full Time", "Contract"],
  location: "Berlin",
  created_at: 1797705616,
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
    externalId: "senior-backend-engineer-berlin-123",
    title: "Senior Backend Engineer",
    company: "Example GmbH",
    location: "Berlin",
    description: "<p>Build APIs.</p>",
    applyUrl:
      "https://www.arbeitnow.com/jobs/companies/example-gmbh/senior-backend-engineer-berlin-123",
    source: "arbeitnow",
    publishedAt: new Date(1797705616 * 1000).toISOString(),
    sourceUrl:
      "https://www.arbeitnow.com/jobs/companies/example-gmbh/senior-backend-engineer-berlin-123",
    employmentTypes: ["Full Time", "Contract"],
    experienceLevel: null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    salaryPeriod: null,
    tags: ["Engineering", "Remote"],
    remote: true,
    ...overrides,
  };
}

describe("arbeitnowSource", () => {
  it("maps Arbeitnow jobs to the normalized shape and preserves metadata", async () => {
    const urls = [];
    const jobs = await arbeitnowSource.collectJobs({
      fetchImpl: async (url) => {
        urls.push(url);
        return jsonResponse({
          data: [rawArbeitnowJob],
          links: { next: null },
          meta: { current_page: 1, last_page: 1 },
        });
      },
    });

    assert.deepEqual(urls, [ARBEITNOW_API_URL]);
    assert.deepEqual(jobs, [expectedNormalizedJob()]);
  });

  it("follows pagination up to the two-page cap and deduplicates slugs", async () => {
    const urls = [];
    const secondJob = {
      ...rawArbeitnowJob,
      slug: "product-engineer-berlin-456",
      title: "Product Engineer",
      remote: false,
      url: "https://www.arbeitnow.com/jobs/companies/example-gmbh/product-engineer-berlin-456",
    };

    const jobs = await arbeitnowSource.collectJobs({
      maxPages: 10,
      fetchImpl: async (url) => {
        urls.push(url);
        if (urls.length === 1) {
          return jsonResponse({
            data: [rawArbeitnowJob],
            links: { next: `${ARBEITNOW_API_URL}?page=2` },
            meta: { current_page: 1, last_page: 5 },
          });
        }
        return jsonResponse({
          data: [rawArbeitnowJob, secondJob],
          links: { next: `${ARBEITNOW_API_URL}?page=3` },
          meta: { current_page: 2, last_page: 5 },
        });
      },
    });

    assert.deepEqual(urls, [
      ARBEITNOW_API_URL,
      `${ARBEITNOW_API_URL}?page=2`,
    ]);
    assert.equal(jobs.length, 2);
    assert.equal(jobs[0].externalId, "senior-backend-engineer-berlin-123");
    assert.equal(jobs[1].externalId, "product-engineer-berlin-456");
    assert.equal(jobs[1].remote, false);
  });

  it("returns an empty array for empty data without following a next link", async () => {
    let calls = 0;
    const jobs = await arbeitnowSource.collectJobs({
      fetchImpl: async () => {
        calls += 1;
        return jsonResponse({
          data: [],
          links: { next: `${ARBEITNOW_API_URL}?page=2` },
          meta: { current_page: 1, last_page: 2 },
        });
      },
    });

    assert.equal(calls, 1);
    assert.deepEqual(jobs, []);
  });

  it("throws INVALID_RESPONSE when the data array is missing", async () => {
    await assert.rejects(
      arbeitnowSource.collectJobs({
        fetchImpl: async () => jsonResponse({ links: {}, meta: {} }),
      }),
      (error) => {
        assert.ok(error instanceof JobCollectionError);
        assert.equal(error.code, "INVALID_RESPONSE");
        assert.equal(error.source, "arbeitnow");
        return true;
      },
    );
  });

  it("throws INVALID_JOB with the failing index for malformed entries", async () => {
    await assert.rejects(
      arbeitnowSource.collectJobs({
        fetchImpl: async () =>
          jsonResponse({
            data: [
              rawArbeitnowJob,
              {
                slug: "missing-title",
                company_name: "Example GmbH",
                url: "https://www.arbeitnow.com/jobs/companies/example-gmbh/missing-title",
              },
            ],
            links: { next: null },
            meta: { current_page: 1, last_page: 1 },
          }),
      }),
      (error) => {
        assert.ok(error instanceof JobCollectionError);
        assert.equal(error.code, "INVALID_JOB");
        assert.match(error.message, /index 1/);
        assert.match(error.message, /title/);
        return true;
      },
    );
  });

  it("reports HTTP errors and timeouts independently", async () => {
    await assert.rejects(
      arbeitnowSource.collectJobs({
        fetchImpl: async () =>
          new Response("unavailable", {
            status: 503,
            statusText: "Service Unavailable",
          }),
      }),
      (error) => {
        assert.ok(error instanceof JobCollectionError);
        assert.equal(error.code, "HTTP_ERROR");
        assert.equal(error.source, "arbeitnow");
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
      arbeitnowSource.collectJobs({ fetchImpl, timeoutMs: 20 }),
      (error) => {
        assert.ok(error instanceof JobCollectionError);
        assert.equal(error.code, "REQUEST_TIMEOUT");
        assert.equal(error.source, "arbeitnow");
        return true;
      },
    );
  });
});
