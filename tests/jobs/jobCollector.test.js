import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  collectJobsFromSource,
  collectJobsFromSources,
} from "../../src/jobs/jobCollector.js";
import { JobCollectionError } from "../../src/jobs/errors.js";
import { createJobSource } from "../../src/jobs/jobSource.js";
import { listJobSources } from "../../src/jobs/sources/index.js";

const rawRemotiveJob = {
  id: 2091220,
  url: "https://remotive.com/remote-jobs/example-2091220",
  title: "Backend Engineer",
  company_name: "Example Co",
  candidate_required_location: "Remote",
  description: "<p>Build reliable APIs.</p>",
  publication_date: "2026-12-17T08:53:56",
};

const rawJobicyJob = {
  id: 170043,
  url: "https://jobicy.com/jobs/170043-senior-software-engineer-mobile",
  jobTitle: "Senior Software Engineer",
  companyName: "CentralReach",
  jobGeo: "USA",
  jobDescription: "<p>Build mobile apps.</p>",
  pubDate: "2026-12-19T12:38:24+00:00",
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
  apply_url: "https://remoteok.com/remote-jobs/remote-senior-backend-engineer-example-1139241",
};

const rawArbeitnowJob = {
  slug: "senior-backend-engineer-berlin-123",
  company_name: "Example GmbH",
  title: "Senior Backend Engineer",
  description: "<p>Build APIs.</p>",
  remote: true,
  url: "https://www.arbeitnow.com/jobs/companies/example-gmbh/senior-backend-engineer-berlin-123",
  tags: ["Engineering"],
  job_types: ["Full Time"],
  location: "Berlin",
  created_at: 1797705616,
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

function jsonResponse(body, init = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

function remotiveResponse() {
  return jsonResponse({ jobs: [rawRemotiveJob] });
}

function allSourcesFetch() {
  return async (url) => {
    if (url.startsWith("https://remotive.com/")) {
      return remotiveResponse();
    }
    if (url.startsWith("https://jobicy.com/")) {
      return jsonResponse({
        jobs: [rawJobicyJob],
        nextCursor: null,
        hasMore: false,
      });
    }
    if (url.startsWith("https://remoteok.com/")) {
      return jsonResponse([{ legal: "Terms" }, rawRemoteOkJob]);
    }
    if (url.startsWith("https://www.arbeitnow.com/")) {
      return jsonResponse({
        data: [rawArbeitnowJob],
        links: { next: null },
        meta: { current_page: 1, last_page: 1 },
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };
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

  it("registers Remotive first followed by Jobicy, Remote OK, and Arbeitnow", () => {
    assert.deepEqual(listJobSources(), [
      "remotive",
      "jobicy",
      "remoteok",
      "arbeitnow",
    ]);
  });

  it("collects from all registered sources and isolates partial failures", async () => {
    const success = await collectJobsFromSources({
      fetchImpl: allSourcesFetch(),
    });

    assert.deepEqual(
      success.jobs.map((job) => job.source),
      ["remotive", "jobicy", "remoteok", "arbeitnow"],
    );
    assert.deepEqual(success.errors, []);

    const partial = await collectJobsFromSources({
      fetchImpl: async (url) => {
        if (url.startsWith("https://jobicy.com/")) {
          return new Response("unavailable", {
            status: 503,
            statusText: "Service Unavailable",
          });
        }
        return allSourcesFetch()(url);
      },
    });

    assert.deepEqual(
      partial.jobs.map((job) => job.source),
      ["remotive", "remoteok", "arbeitnow"],
    );
    assert.equal(partial.errors.length, 1);
    assert.equal(partial.errors[0].source, "jobicy");
    assert.equal(partial.errors[0].code, "HTTP_ERROR");
    assert.match(partial.errors[0].message, /HTTP 503/);

    const failure = await collectJobsFromSources({
      fetchImpl: async () =>
        new Response("unavailable", {
          status: 503,
          statusText: "Service Unavailable",
        }),
    });

    assert.deepEqual(failure.jobs, []);
    assert.deepEqual(
      failure.errors.map((error) => error.source),
      ["remotive", "jobicy", "remoteok", "arbeitnow"],
    );
    assert.ok(failure.errors.every((error) => error.code === "HTTP_ERROR"));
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
