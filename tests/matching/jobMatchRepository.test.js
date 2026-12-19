import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createJobMatchRepository } from "../../src/matching/jobMatchRepository.js";

function createMockPrisma() {
  const calls = { findMany: [], upsert: [] };
  const matches = [];

  const client = {
    jobMatch: {
      async findMany(args) {
        calls.findMany.push(args);
        return matches;
      },
      async upsert(args) {
        calls.upsert.push(args);
        return {
          id: `match-${args.where.jobId}`,
          jobId: args.where.jobId,
          ...args.create,
          ...args.update,
        };
      },
    },
  };

  return { client, calls, matches };
}

const validMatch = {
  score: 82,
  explanation: "Strong fit",
  matchedSkills: ["JavaScript", "Node.js"],
  missingSkills: ["Docker"],
  recommendation: "STRONG_MATCH",
  model: "openai/gpt-oss-120b",
};

describe("jobMatchRepository", () => {
  it("returns matching job IDs as a Set and skips queries for empty input", async () => {
    const { client, calls, matches } = createMockPrisma();
    matches.push({ jobId: "job-1" }, { jobId: "job-3" });
    const repository = createJobMatchRepository(client);

    const emptyResult = await repository.findMatchedJobIds([]);
    const result = await repository.findMatchedJobIds(["job-1", "job-2", "job-3"]);

    assert.equal(emptyResult.size, 0);
    assert.equal(calls.findMany.length, 1);
    assert.deepEqual(calls.findMany[0], {
      where: { jobId: { in: ["job-1", "job-2", "job-3"] } },
      select: { jobId: true },
    });
    assert.deepEqual([...result], ["job-1", "job-3"]);
  });

  it("upserts a match and updates it safely on re-evaluation", async () => {
    const { client, calls } = createMockPrisma();
    const repository = createJobMatchRepository(client);

    const first = await repository.upsertMatch("job-1", validMatch);
    const second = await repository.upsertMatch("job-1", {
      ...validMatch,
      score: 91,
      recommendation: "STRONG_MATCH",
      model: "openai/gpt-oss-20b",
    });

    assert.equal(calls.upsert.length, 2);
    assert.equal(calls.upsert[0].where.jobId, "job-1");
    assert.equal(calls.upsert[0].create.jobId, "job-1");
    assert.deepEqual(calls.upsert[0].create.matchedSkills, [
      "JavaScript",
      "Node.js",
    ]);
    assert.deepEqual(calls.upsert[0].create.missingSkills, ["Docker"]);
    assert.equal(calls.upsert[0].create.recommendation, "STRONG_MATCH");
    assert.equal(calls.upsert[0].create.model, "openai/gpt-oss-120b");
    assert.ok(calls.upsert[0].create.matchedAt instanceof Date);
    assert.equal(calls.upsert[0].update.jobId, undefined);

    assert.equal(calls.upsert[1].where.jobId, "job-1");
    assert.equal(calls.upsert[1].update.score, 91);
    assert.equal(calls.upsert[1].update.model, "openai/gpt-oss-20b");
    assert.ok(calls.upsert[1].update.matchedAt instanceof Date);
    assert.equal(first.jobId, "job-1");
    assert.equal(second.score, 91);
  });

  it("stores null model when model information is absent", async () => {
    const { client, calls } = createMockPrisma();
    const repository = createJobMatchRepository(client);
    const matchWithoutModel = structuredClone(validMatch);
    delete matchWithoutModel.model;

    await repository.upsertMatch("job-2", matchWithoutModel);

    assert.equal(calls.upsert[0].create.model, null);
    assert.equal(calls.upsert[0].update.model, null);
  });
});
