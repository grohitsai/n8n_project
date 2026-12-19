import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  collectJobsFromSource,
  collectJobsFromSources,
} from "../../src/jobs/jobCollector.js";
import { JobCollectionError } from "../../src/jobs/errors.js";
import { createJobSource } from "../../src/jobs/jobSource.js";

const rawRemotiveJob = {
  id: 2091220,
  url: "https://remotive.com/remote-jobs/example-2091220",
  title: "Backend Engineer",
  company_name: "Example Co",
  candidate_required_location: "Remote",
  description: "<p>Build reliable APIs.</p>",
  publication_date: "2026-12-17T08:53:56",
};

function makeJob(source) {
  return {
    externalId: "1",
    title: "Backend Engineer",
    company: "Example Co",
    location: "Remote",
    description: "Build APIs",
    applyUrl: "https://example.com/jobs/1",
    source,
    publishedAt: "2026-12-17T08:53:56.000Z",
  };
}

function remotiveResponse() {
  return new Response(JSON.stringify({ jobs: [rawRemotiveJob] }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("jobCollector", () => {
  it("collects normalized jobs from a registered source", async () => {
    const jobs = await collectJobsFromSource("remotive", {
      fetchImpl: async () => remotiveResponse(),
    });

    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].source, "remotive");
    assert.equal(jobs[0].externalId, "2091220");
  });

  it("supports custom sources implementing the common interface", async () => {
    const customSource = createJobSource({
      name: "custom",
      async collectJobs() {
        return [makeJob("custom")];
      },
    });

    const jobs = await collectJobsFromSource(customSource);

    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].source, "custom");
  });

  it("rejects unknown sources with SOURCE_NOT_FOUND", async () => {
    await assert.rejects(collectJobsFromSource("unknown"), (error) => {
      assert.ok(error instanceof JobCollectionError);
      assert.equal(error.code, "SOURCE_NOT_FOUND");
      return true;
    });
  });

  it("rejects invalid timeout options", async () => {
    await assert.rejects(
      collectJobsFromSource("remotive", { timeoutMs: 0 }),
      (error) => {
        assert.ok(error instanceof JobCollectionError);
        assert.equal(error.code, "INVALID_OPTIONS");
        return true;
      },
    );
  });

  it("rejects invalid source output and mismatched source names", async () => {
    const nonArraySource = createJobSource({
      name: "nonarray",
      async collectJobs() {
        return "not-an-array";
      },
    });

    await assert.rejects(collectJobsFromSource(nonArraySource), (error) => {
      assert.ok(error instanceof JobCollectionError);
      assert.equal(error.code, "INVALID_RESPONSE");
      return true;
    });

    const mismatchedSource = createJobSource({
      name: "mismatch",
      async collectJobs() {
        return [makeJob("other")];
      },
    });

    await assert.rejects(
      collectJobsFromSource(mismatchedSource),
      (error) => {
        assert.ok(error instanceof JobCollectionError);
        assert.equal(error.code, "INVALID_JOB");
        return true;
      },
    );
  });

  it("wraps unexpected source failures as COLLECTION_FAILED", async () => {
    const brokenSource = createJobSource({
      name: "broken",
      async collectJobs() {
        throw new Error("boom");
      },
    });

    await assert.rejects(collectJobsFromSource(brokenSource), (error) => {
      assert.ok(error instanceof JobCollectionError);
      assert.equal(error.code, "COLLECTION_FAILED");
      assert.match(error.message, /boom/);
      return true;
    });
  });

  it("collects from registered sources and reports failures clearly", async () => {
    const success = await collectJobsFromSources({
      fetchImpl: async () => remotiveResponse(),
    });

    assert.equal(success.jobs.length, 1);
    assert.deepEqual(success.errors, []);

    const failure = await collectJobsFromSources({
      fetchImpl: async () =>
        new Response("unavailable", {
          status: 503,
          statusText: "Service Unavailable",
        }),
    });

    assert.deepEqual(failure.jobs, []);
    assert.equal(failure.errors.length, 1);
    assert.equal(failure.errors[0].source, "remotive");
    assert.equal(failure.errors[0].code, "HTTP_ERROR");
    assert.match(failure.errors[0].message, /HTTP 503/);
  });

  it("requires at least one source name", async () => {
    await assert.rejects(
      collectJobsFromSources({ sources: [] }),
      (error) => {
        assert.ok(error instanceof JobCollectionError);
        assert.equal(error.code, "INVALID_OPTIONS");
        return true;
      },
    );
  });
});
