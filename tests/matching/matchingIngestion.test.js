import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createJobIngestionService } from "../../src/jobs/jobIngestionService.js";

const validProfile = {
  preferredRoles: ["Backend Engineer"],
  skills: ["JavaScript", "Node.js"],
  experienceLevel: "mid",
  preferredDomains: ["Software"],
  preferredLocations: ["Remote"],
  employmentTypes: ["full-time"],
  additionalPreferences: "",
};

function makeNormalizedJob(externalId, applyUrl) {
  return {
    externalId,
    title: "Backend Engineer",
    company: "Example Co",
    location: "Remote",
    description: "Build Node.js APIs.",
    applyUrl,
    source: "remotive",
    publishedAt: "2026-12-17T08:53:56.000Z",
  };
}

describe("ingestion and matching integration", () => {
  it("passes only newly inserted jobs to the matching pipeline", async () => {
    const persistedJob = {
      id: "db-job-1",
      ...makeNormalizedJob("ext-1", "https://example.com/jobs/1"),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const repository = {
      async saveJob(job) {
        if (job.externalId === "ext-1") {
          return { status: "inserted", job: persistedJob };
        }
        return {
          status: "duplicate",
          existingJob: { id: "db-existing", ...job },
        };
      },
    };
    let collectedWithOptions = null;
    const pipelineCalls = [];
    const matchingPipeline = {
      async run(args) {
        pipelineCalls.push(args);
        return {
          totalReceived: args.jobs.length,
          matched: 1,
          skippedAlreadyMatched: 0,
          failed: 0,
          results: [{ jobId: "db-job-1", score: 82 }],
          failures: [],
        };
      },
    };
    const service = createJobIngestionService({
      repository,
      matchingPipeline,
      collectJobs: async (options) => {
        collectedWithOptions = options;
        return {
          jobs: [
            makeNormalizedJob("ext-1", "https://example.com/jobs/1"),
            makeNormalizedJob("ext-2", "https://example.com/jobs/2"),
          ],
          errors: [],
        };
      },
    });

    const result = await service.ingest({
      profile: validProfile,
      reevaluate: true,
      timeoutMs: 5000,
    });

    assert.equal(collectedWithOptions.timeoutMs, 5000);
    assert.equal("profile" in collectedWithOptions, false);
    assert.equal("reevaluate" in collectedWithOptions, false);
    assert.equal(result.persistence.inserted, 1);
    assert.equal(result.persistence.skippedAsDuplicates, 1);
    assert.equal(pipelineCalls.length, 1);
    assert.deepEqual(pipelineCalls[0].jobs, [persistedJob]);
    assert.deepEqual(pipelineCalls[0].profile, validProfile);
    assert.equal(pipelineCalls[0].reevaluate, true);
    assert.equal(result.matching.matched, 1);
  });

  it("reports matching pipeline errors separately from collection and persistence", async () => {
    const persistedJob = {
      id: "db-job-1",
      ...makeNormalizedJob("ext-1", "https://example.com/jobs/1"),
    };
    const repository = {
      async saveJob() {
        return { status: "inserted", job: persistedJob };
      },
    };
    const matchingPipeline = {
      async run() {
        throw Object.assign(
          new Error("Invalid user profile: skills: Too small"),
          { code: "INVALID_USER_PROFILE" },
        );
      },
    };
    const service = createJobIngestionService({
      repository,
      matchingPipeline,
      collectJobs: async () => ({
        jobs: [makeNormalizedJob("ext-1", "https://example.com/jobs/1")],
        errors: [],
      }),
    });

    const result = await service.ingest();

    assert.equal(result.collection.collected, 1);
    assert.equal(result.persistence.inserted, 1);
    assert.deepEqual(result.matching, {
      totalReceived: 1,
      matched: 0,
      skippedAlreadyMatched: 0,
      failed: 0,
      results: [],
      failures: [],
      error: {
        code: "INVALID_USER_PROFILE",
        message: "Invalid user profile: skills: Too small",
      },
    });
  });
});
