import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { saveCollectedJobs } from "../../src/jobs/jobPersistenceService.js";

function makeJob(overrides = {}) {
  return {
    externalId: "ext-1",
    title: "Backend Engineer",
    company: "Example Co",
    location: "Remote",
    description: "Build APIs",
    applyUrl: "https://example.com/jobs/1",
    source: "remotive",
    publishedAt: "2026-12-17T08:53:56.000Z",
    ...overrides,
  };
}

function createMockRepository(handler) {
  const savedJobs = [];
  return {
    savedJobs,
    async saveJob(job) {
      savedJobs.push(job);
      return handler(job, savedJobs.length - 1);
    },
  };
}

describe("saveCollectedJobs", () => {
  it("inserts new jobs and returns a summary", async () => {
    const repository = createMockRepository((job) => ({
      status: "inserted",
      job: { id: `db-${job.externalId}`, ...job },
    }));

    const summary = await saveCollectedJobs(
      [
        makeJob({ externalId: "ext-1" }),
        makeJob({
          externalId: "ext-2",
          applyUrl: "https://example.com/jobs/2",
        }),
      ],
      { repository },
    );

    assert.equal(summary.totalCollected, 2);
    assert.equal(summary.inserted, 2);
    assert.equal(summary.skippedAsDuplicates, 0);
    assert.equal(summary.failed, 0);
    assert.deepEqual(
      summary.insertedJobs.map((job) => job.id),
      ["db-ext-1", "db-ext-2"],
    );
    assert.deepEqual(summary.duplicates, []);
    assert.deepEqual(summary.failures, []);
  });

  it("counts duplicate jobs without modifying the existing record", async () => {
    const existingJob = {
      id: "existing-1",
      title: "Original Title",
      applyUrl: "https://example.com/jobs/1",
    };
    const repository = createMockRepository(() => ({
      status: "duplicate",
      existingJob,
    }));

    const summary = await saveCollectedJobs([makeJob()], { repository });

    assert.equal(summary.totalCollected, 1);
    assert.equal(summary.inserted, 0);
    assert.equal(summary.skippedAsDuplicates, 1);
    assert.equal(summary.failed, 0);
    assert.deepEqual(summary.duplicates, [
      {
        index: 0,
        source: "remotive",
        externalId: "ext-1",
        applyUrl: "https://example.com/jobs/1",
        existingJobId: "existing-1",
      },
    ]);
  });

  it("handles a missing externalId using the normalized fallback representation", async () => {
    const repository = createMockRepository((job) => ({
      status: "inserted",
      job: { id: "db-null-id", ...job },
    }));

    const summary = await saveCollectedJobs(
      [makeJob({ externalId: null })],
      { repository },
    );

    assert.equal(summary.inserted, 1);
    assert.equal(repository.savedJobs.length, 1);
    assert.equal(repository.savedJobs[0].externalId, null);
    assert.equal(repository.savedJobs[0].applyUrl, "https://example.com/jobs/1");
  });

  it("continues processing other jobs after a persistence failure", async () => {
    const repository = createMockRepository((job) => {
      if (job.externalId === "ext-2") {
        throw Object.assign(new Error("write failed"), { code: "P1001" });
      }
      if (job.externalId === "ext-3") {
        return {
          status: "duplicate",
          existingJob: { id: "existing-3" },
        };
      }
      return { status: "inserted", job: { id: `db-${job.externalId}`, ...job } };
    });

    const summary = await saveCollectedJobs(
      [
        makeJob({ externalId: "ext-1" }),
        makeJob({
          externalId: "ext-2",
          applyUrl: "https://example.com/jobs/2",
        }),
        makeJob({
          externalId: "ext-3",
          applyUrl: "https://example.com/jobs/3",
        }),
        makeJob({
          externalId: "ext-4",
          applyUrl: "https://example.com/jobs/4",
        }),
      ],
      { repository },
    );

    assert.equal(summary.totalCollected, 4);
    assert.equal(summary.inserted, 2);
    assert.equal(summary.skippedAsDuplicates, 1);
    assert.equal(summary.failed, 1);
    assert.equal(repository.savedJobs.length, 4);
    assert.deepEqual(
      summary.insertedJobs.map((job) => job.id),
      ["db-ext-1", "db-ext-4"],
    );
    assert.deepEqual(summary.failures, [
      {
        index: 1,
        code: "P1001",
        message: "write failed",
        source: "remotive",
        externalId: "ext-2",
        applyUrl: "https://example.com/jobs/2",
      },
    ]);
  });

  it("records invalid jobs as failures and still persists valid jobs", async () => {
    const repository = createMockRepository((job) => ({
      status: "inserted",
      job: { id: "db-valid", ...job },
    }));

    const summary = await saveCollectedJobs(
      [
        {
          externalId: "bad",
          title: "",
          company: "Example Co",
          applyUrl: "not-a-url",
          source: "remotive",
        },
        makeJob({ externalId: "ext-valid" }),
      ],
      { repository },
    );

    assert.equal(summary.totalCollected, 2);
    assert.equal(summary.inserted, 1);
    assert.equal(summary.failed, 1);
    assert.equal(summary.failures[0].index, 0);
    assert.equal(summary.failures[0].code, "INVALID_JOB");
    assert.match(summary.failures[0].message, /title/);
    assert.match(summary.failures[0].message, /applyUrl/);
    assert.equal(repository.savedJobs.length, 1);
    assert.equal(repository.savedJobs[0].externalId, "ext-valid");
  });
});
