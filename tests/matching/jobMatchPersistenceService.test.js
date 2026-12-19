import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createJobMatchPersistenceService } from "../../src/matching/jobMatchPersistenceService.js";

const JOB_ID = "3f1c2a9e-7b4d-4c1a-9e2f-1234567890ab";

const validMatch = {
  score: 87,
  matchedSkills: ["JavaScript", "Node.js"],
  missingSkills: ["Docker"],
  explanation: "Strong backend fit.",
  recommendation: "STRONG_MATCH",
  model: "openai/gpt-oss-120b",
};

function createMocks({ job = { id: JOB_ID }, upsertImpl } = {}) {
  const calls = { findJobById: [], upsertMatch: [] };
  const jobRepository = {
    async findJobById(jobId) {
      calls.findJobById.push(jobId);
      return job;
    },
  };
  const matchRepository = {
    async upsertMatch(jobId, match) {
      calls.upsertMatch.push({ jobId, match });
      if (upsertImpl) {
        return upsertImpl(jobId, match);
      }
      return { id: "match-1", jobId, ...match };
    },
  };

  return { calls, jobRepository, matchRepository };
}

describe("jobMatchPersistenceService", () => {
  it("verifies the job exists and upserts the validated match", async () => {
    const { calls, jobRepository, matchRepository } = createMocks();
    const service = createJobMatchPersistenceService({
      jobRepository,
      matchRepository,
    });

    const result = await service.saveMatch(JOB_ID, validMatch);

    assert.deepEqual(calls.findJobById, [JOB_ID]);
    assert.deepEqual(calls.upsertMatch, [{ jobId: JOB_ID, match: validMatch }]);
    assert.equal(result.status, "stored");
    assert.equal(result.jobId, JOB_ID);
    assert.equal(result.match.id, "match-1");
    assert.equal(result.match.jobId, JOB_ID);
    assert.equal(result.match.score, 87);
  });

  it("returns job_not_found without upserting when the job is missing", async () => {
    const { calls, jobRepository, matchRepository } = createMocks({
      job: null,
    });
    const service = createJobMatchPersistenceService({
      jobRepository,
      matchRepository,
    });

    const result = await service.saveMatch(JOB_ID, validMatch);

    assert.deepEqual(calls.findJobById, [JOB_ID]);
    assert.equal(calls.upsertMatch.length, 0);
    assert.deepEqual(result, { status: "job_not_found", jobId: JOB_ID });
  });

  it("treats a foreign-key race during upsert as a missing job", async () => {
    const { calls, jobRepository, matchRepository } = createMocks({
      upsertImpl: async () => {
        throw Object.assign(new Error("Foreign key constraint failed"), {
          code: "P2003",
        });
      },
    });
    const service = createJobMatchPersistenceService({
      jobRepository,
      matchRepository,
    });

    const result = await service.saveMatch(JOB_ID, validMatch);

    assert.equal(calls.upsertMatch.length, 1);
    assert.deepEqual(result, { status: "job_not_found", jobId: JOB_ID });
  });

  it("rethrows non-retryable persistence errors without retrying", async () => {
    const dbError = Object.assign(new Error("Invalid field value"), {
      code: "P2022",
    });
    const { calls, jobRepository, matchRepository } = createMocks({
      upsertImpl: async () => {
        throw dbError;
      },
    });
    const service = createJobMatchPersistenceService({
      jobRepository,
      matchRepository,
      upsertRetryDelayMs: 0,
    });

    await assert.rejects(service.saveMatch(JOB_ID, validMatch), dbError);
    assert.equal(calls.upsertMatch.length, 1);
  });

  it("retries transient connection failures and stores the match", async () => {
    let attempts = 0;
    const connectionError = Object.assign(
      new Error("Can't reach database server at localhost:5432"),
      {
        code: "P1001",
        meta: {
          driverAdapterError: {
            cause: { kind: "DatabaseNotReachable" },
          },
        },
      },
    );
    const { calls, jobRepository, matchRepository } = createMocks({
      upsertImpl: async (jobId, match) => {
        attempts += 1;
        if (attempts === 1) {
          throw connectionError;
        }
        return { id: "match-1", jobId, ...match };
      },
    });
    const sleeps = [];
    const service = createJobMatchPersistenceService({
      jobRepository,
      matchRepository,
      maxUpsertAttempts: 3,
      upsertRetryDelayMs: 25,
      sleep: async (delayMs) => {
        sleeps.push(delayMs);
      },
    });

    const result = await service.saveMatch(JOB_ID, validMatch);

    assert.equal(result.status, "stored");
    assert.equal(result.match.id, "match-1");
    assert.equal(calls.upsertMatch.length, 2);
    assert.deepEqual(sleeps, [25]);
  });

  it("retries an upsert race once and returns the updated match", async () => {
    let attempts = 0;
    const raceError = Object.assign(
      new Error("Unique constraint failed on the fields: (`jobId`)"),
      { code: "P2002" },
    );
    const { calls, jobRepository, matchRepository } = createMocks({
      upsertImpl: async (jobId, match) => {
        attempts += 1;
        if (attempts === 1) {
          throw raceError;
        }
        return { id: "match-existing", jobId, ...match };
      },
    });
    const service = createJobMatchPersistenceService({
      jobRepository,
      matchRepository,
      maxUpsertAttempts: 2,
      upsertRetryDelayMs: 0,
    });

    const result = await service.saveMatch(JOB_ID, validMatch);

    assert.equal(result.status, "stored");
    assert.equal(result.match.id, "match-existing");
    assert.equal(calls.upsertMatch.length, 2);
  });

  it("rethrows a persistent connection failure after all retry attempts", async () => {
    const connectionError = Object.assign(
      new Error("Client has encountered a connection error and is not queryable"),
      { name: "Error" },
    );
    const { calls, jobRepository, matchRepository } = createMocks({
      upsertImpl: async () => {
        throw connectionError;
      },
    });
    const sleeps = [];
    const service = createJobMatchPersistenceService({
      jobRepository,
      matchRepository,
      maxUpsertAttempts: 3,
      upsertRetryDelayMs: 10,
      sleep: async (delayMs) => {
        sleeps.push(delayMs);
      },
    });

    await assert.rejects(service.saveMatch(JOB_ID, validMatch), connectionError);
    assert.equal(calls.upsertMatch.length, 3);
    assert.deepEqual(sleeps, [10, 20]);
  });

  it("rejects an empty job ID", async () => {
    const { jobRepository, matchRepository } = createMocks();
    const service = createJobMatchPersistenceService({
      jobRepository,
      matchRepository,
    });

    await assert.rejects(service.saveMatch("", validMatch), TypeError);
  });
});
