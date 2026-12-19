import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  UNIQUE_CONSTRAINT_ERROR_CODE,
  createJobRepository,
  isUniqueConstraintError,
} from "../../src/jobs/jobRepository.js";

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

function createMockPrisma({
  findFirstResults = [],
  findUniqueResult = null,
  createImpl,
} = {}) {
  const calls = { findFirst: [], findUnique: [], create: [] };
  let findIndex = 0;

  const client = {
    job: {
      async findFirst(args) {
        calls.findFirst.push(args);
        const next = findFirstResults[findIndex];
        findIndex += 1;
        return next === undefined ? null : next;
      },
      async findUnique(args) {
        calls.findUnique.push(args);
        return findUniqueResult;
      },
      async create(args) {
        calls.create.push(args);
        if (createImpl) {
          return createImpl(args);
        }
        return { id: "created-id", ...args.data };
      },
    },
  };

  return { client, calls };
}

describe("jobRepository", () => {
  it("inserts a new job and checks both unique identifiers", async () => {
    const { client, calls } = createMockPrisma();
    const repository = createJobRepository(client);

    const result = await repository.saveJob(makeJob());

    assert.equal(result.status, "inserted");
    assert.equal(result.job.id, "created-id");
    assert.deepEqual(calls.findFirst[0].where.OR, [
      { applyUrl: "https://example.com/jobs/1" },
      { source: "remotive", externalId: "ext-1" },
    ]);
    assert.equal(calls.create.length, 1);
    assert.equal(calls.create[0].data.externalId, "ext-1");
    assert.equal(calls.create[0].data.applyUrl, "https://example.com/jobs/1");
    assert.ok(calls.create[0].data.publishedAt instanceof Date);
    assert.equal(
      calls.create[0].data.publishedAt.toISOString(),
      "2026-12-17T08:53:56.000Z",
    );
  });

  it("detects a duplicate by source and externalId without creating", async () => {
    const existingJob = {
      id: "existing-1",
      source: "remotive",
      externalId: "ext-1",
      applyUrl: "https://example.com/jobs/original",
    };
    const { client, calls } = createMockPrisma({
      findFirstResults: [existingJob],
    });
    const repository = createJobRepository(client);

    const result = await repository.saveJob(makeJob());

    assert.equal(result.status, "duplicate");
    assert.equal(result.existingJob, existingJob);
    assert.equal(calls.create.length, 0);
  });

  it("detects a duplicate by applyUrl when externalId is missing", async () => {
    const existingJob = {
      id: "existing-2",
      source: "remotive",
      externalId: null,
      applyUrl: "https://example.com/jobs/1",
    };
    const { client, calls } = createMockPrisma({
      findFirstResults: [existingJob],
    });
    const repository = createJobRepository(client);

    const result = await repository.saveJob(makeJob({ externalId: null }));

    assert.equal(result.status, "duplicate");
    assert.equal(result.existingJob, existingJob);
    assert.deepEqual(calls.findFirst[0].where.OR, [
      { applyUrl: "https://example.com/jobs/1" },
    ]);
    assert.equal(calls.create.length, 0);
  });

  it("inserts a job with missing externalId and stores null", async () => {
    const { client, calls } = createMockPrisma();
    const repository = createJobRepository(client);

    const result = await repository.saveJob(
      makeJob({ externalId: null, publishedAt: null }),
    );

    assert.equal(result.status, "inserted");
    assert.equal(calls.create[0].data.externalId, null);
    assert.equal(calls.create[0].data.publishedAt, null);
  });

  it("treats a P2002 unique-constraint error as a duplicate race", async () => {
    const racedJob = {
      id: "raced-1",
      source: "remotive",
      externalId: "ext-1",
      applyUrl: "https://example.com/jobs/1",
    };
    const uniqueError = Object.assign(new Error("Unique constraint failed"), {
      code: UNIQUE_CONSTRAINT_ERROR_CODE,
    });
    const { client, calls } = createMockPrisma({
      findFirstResults: [null, racedJob],
      createImpl: async () => {
        throw uniqueError;
      },
    });
    const repository = createJobRepository(client);

    const result = await repository.saveJob(makeJob());

    assert.equal(isUniqueConstraintError(uniqueError), true);
    assert.equal(result.status, "duplicate");
    assert.equal(result.existingJob, racedJob);
    assert.equal(calls.create.length, 1);
    assert.equal(calls.findFirst.length, 2);
  });

  it("finds a job by id", async () => {
    const existingJob = { id: "job-1", title: "Backend Engineer" };
    const { client, calls } = createMockPrisma({
      findUniqueResult: existingJob,
    });
    const repository = createJobRepository(client);

    const result = await repository.findJobById("job-1");

    assert.equal(result, existingJob);
    assert.deepEqual(calls.findUnique, [{ where: { id: "job-1" } }]);
  });

  it("rethrows non-unique database errors", async () => {
    const dbError = Object.assign(new Error("connection lost"), {
      code: "P1001",
    });
    const { client } = createMockPrisma({
      createImpl: async () => {
        throw dbError;
      },
    });
    const repository = createJobRepository(client);

    await assert.rejects(repository.saveJob(makeJob()), dbError);
  });
});
