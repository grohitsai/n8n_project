import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UserProfileError } from "../../src/config/userProfile.js";
import { GroqError } from "../../src/groq/groqClient.js";
import { createMatchingPipeline } from "../../src/matching/matchingPipeline.js";

const validProfile = {
  preferredRoles: ["Backend Engineer"],
  skills: ["JavaScript", "Node.js"],
  experienceLevel: "mid",
  preferredDomains: ["Software"],
  preferredLocations: ["Remote"],
  employmentTypes: ["full-time"],
  additionalPreferences: "",
};

const validMatchingResult = {
  score: 82,
  matchedSkills: ["JavaScript", "Node.js"],
  missingSkills: ["Docker"],
  explanation: "Strong backend fit.",
  recommendation: "STRONG_MATCH",
};

function makePersistedJob(id, overrides = {}) {
  return {
    id,
    externalId: `ext-${id}`,
    title: "Backend Engineer",
    company: "Example Co",
    location: "Remote",
    description: "Build Node.js APIs.",
    applyUrl: `https://example.com/jobs/${id}`,
    source: "remotive",
    publishedAt: new Date("2026-12-17T08:53:56.000Z"),
    createdAt: new Date("2026-12-19T00:00:00.000Z"),
    updatedAt: new Date("2026-12-19T00:00:00.000Z"),
    ...overrides,
  };
}

function createMockRepository({ matchedIds = [], upsertImpl } = {}) {
  const calls = { findMatchedJobIds: [], upsertMatch: [] };
  return {
    calls,
    async findMatchedJobIds(jobIds) {
      calls.findMatchedJobIds.push(jobIds);
      return new Set(matchedIds);
    },
    async upsertMatch(jobId, match) {
      calls.upsertMatch.push({ jobId, match });
      if (upsertImpl) {
        return upsertImpl(jobId, match);
      }
      return { id: `match-${jobId}`, jobId, ...match };
    },
  };
}

function createMockMatchingService(handler) {
  const calls = [];
  return {
    calls,
    async matchJob(job, profile) {
      calls.push({ job, profile });
      return handler(job, profile, calls.length - 1);
    },
  };
}

describe("matchingPipeline", () => {
  it("matches persisted jobs and stores validated results", async () => {
    const repository = createMockRepository();
    const matchingService = createMockMatchingService(() => ({
      result: validMatchingResult,
      model: "openai/gpt-oss-120b",
    }));
    const pipeline = createMatchingPipeline({
      repository,
      matchingService,
      profile: validProfile,
    });

    const summary = await pipeline.run({
      jobs: [
        makePersistedJob("job-1"),
        makePersistedJob("job-2", { externalId: null }),
      ],
    });

    assert.equal(summary.totalReceived, 2);
    assert.equal(summary.matched, 2);
    assert.equal(summary.skippedAlreadyMatched, 0);
    assert.equal(summary.failed, 0);
    assert.deepEqual(summary.failures, []);
    assert.equal(summary.results.length, 2);
    assert.equal(summary.results[0].jobId, "job-1");
    assert.equal(summary.results[0].matchId, "match-job-1");
    assert.equal(summary.results[0].score, 82);
    assert.equal(summary.results[0].recommendation, "STRONG_MATCH");
    assert.equal(summary.results[0].model, "openai/gpt-oss-120b");

    assert.equal(matchingService.calls.length, 2);
    assert.equal(matchingService.calls[0].job.externalId, "ext-job-1");
    assert.equal(
      matchingService.calls[0].job.publishedAt,
      "2026-12-17T08:53:56.000Z",
    );
    assert.equal(matchingService.calls[1].job.externalId, null);

    assert.equal(repository.calls.upsertMatch.length, 2);
    assert.deepEqual(repository.calls.upsertMatch[0].match, {
      ...validMatchingResult,
      model: "openai/gpt-oss-120b",
    });
  });

  it("loads and validates the user profile through the profile loader", async () => {
    let loaderCalled = false;
    const repository = createMockRepository();
    const matchingService = createMockMatchingService(() => ({
      result: validMatchingResult,
      model: "test-model",
    }));
    const pipeline = createMatchingPipeline({
      repository,
      matchingService,
      loadProfile: async () => {
        loaderCalled = true;
        return validProfile;
      },
    });

    const summary = await pipeline.run({ jobs: [makePersistedJob("job-1")] });

    assert.equal(loaderCalled, true);
    assert.equal(summary.matched, 1);
  });

  it("rejects incomplete profile fields before calling Groq", async () => {
    const repository = createMockRepository();
    const matchingService = createMockMatchingService(() => ({
      result: validMatchingResult,
      model: "test-model",
    }));
    const pipeline = createMatchingPipeline({
      repository,
      matchingService,
      profile: { ...validProfile, skills: [] },
    });

    await assert.rejects(
      pipeline.run({ jobs: [makePersistedJob("job-1")] }),
      (error) => {
        assert.ok(error instanceof UserProfileError);
        assert.equal(error.code, "INVALID_USER_PROFILE");
        assert.match(error.message, /skills/);
        return true;
      },
    );
    assert.equal(matchingService.calls.length, 0);
    assert.equal(repository.calls.upsertMatch.length, 0);
  });

  it("skips already matched jobs without calling the AI service", async () => {
    const repository = createMockRepository({ matchedIds: ["job-2"] });
    const matchingService = createMockMatchingService(() => ({
      result: validMatchingResult,
      model: "test-model",
    }));
    const pipeline = createMatchingPipeline({
      repository,
      matchingService,
      profile: validProfile,
    });

    const summary = await pipeline.run({
      jobs: [makePersistedJob("job-1"), makePersistedJob("job-2")],
    });

    assert.equal(summary.totalReceived, 2);
    assert.equal(summary.matched, 1);
    assert.equal(summary.skippedAlreadyMatched, 1);
    assert.equal(summary.failed, 0);
    assert.equal(matchingService.calls.length, 1);
    assert.equal(matchingService.calls[0].job.externalId, "ext-job-1");
    assert.deepEqual(repository.calls.findMatchedJobIds[0], [
      "job-1",
      "job-2",
    ]);
    assert.equal(repository.calls.upsertMatch.length, 1);
    assert.equal(repository.calls.upsertMatch[0].jobId, "job-1");
  });

  it("re-evaluates already matched jobs when explicitly requested", async () => {
    const repository = createMockRepository({ matchedIds: ["job-1"] });
    const matchingService = createMockMatchingService(() => ({
      result: validMatchingResult,
      model: "test-model",
    }));
    const pipeline = createMatchingPipeline({
      repository,
      matchingService,
      profile: validProfile,
    });

    const summary = await pipeline.run({
      jobs: [makePersistedJob("job-1")],
      reevaluate: true,
    });

    assert.equal(summary.matched, 1);
    assert.equal(summary.skippedAlreadyMatched, 0);
    assert.equal(repository.calls.findMatchedJobIds.length, 0);
    assert.equal(matchingService.calls.length, 1);
    assert.equal(repository.calls.upsertMatch.length, 1);
  });

  it("continues after AI failures, invalid results, and persistence failures", async () => {
    const repository = createMockRepository({
      upsertImpl: async (jobId, match) => {
        if (jobId === "job-4") {
          throw Object.assign(new Error("database write failed"), {
            code: "P1001",
          });
        }
        return { id: `match-${jobId}`, jobId, ...match };
      },
    });
    const matchingService = createMockMatchingService((job) => {
      if (job.externalId === "ext-job-2") {
        throw new GroqError("Groq rate limit exceeded (HTTP 429).", {
          code: "RATE_LIMIT",
          status: 429,
        });
      }
      if (job.externalId === "ext-job-3") {
        return {
          result: { ...validMatchingResult, score: 120 },
          model: "test-model",
        };
      }
      return { result: validMatchingResult, model: "test-model" };
    });
    const pipeline = createMatchingPipeline({
      repository,
      matchingService,
      profile: validProfile,
    });

    const summary = await pipeline.run({
      jobs: [
        makePersistedJob("job-1"),
        makePersistedJob("job-2"),
        makePersistedJob("job-3"),
        makePersistedJob("job-4"),
        makePersistedJob("job-5"),
      ],
    });

    assert.equal(summary.totalReceived, 5);
    assert.equal(summary.matched, 2);
    assert.equal(summary.skippedAlreadyMatched, 0);
    assert.equal(summary.failed, 3);
    assert.deepEqual(
      summary.results.map((result) => result.jobId),
      ["job-1", "job-5"],
    );
    assert.deepEqual(
      summary.failures.map((failure) => [failure.jobId, failure.code]),
      [
        ["job-2", "RATE_LIMIT"],
        ["job-3", "INVALID_AI_RESPONSE"],
        ["job-4", "P1001"],
      ],
    );
    assert.equal(matchingService.calls.length, 5);
    assert.equal(repository.calls.upsertMatch.length, 3);
  });

  it("reports invalid persisted jobs and continues processing valid ones", async () => {
    const repository = createMockRepository();
    const matchingService = createMockMatchingService(() => ({
      result: validMatchingResult,
      model: "test-model",
    }));
    const pipeline = createMatchingPipeline({
      repository,
      matchingService,
      profile: validProfile,
    });

    const summary = await pipeline.run({
      jobs: [
        { title: "Missing id" },
        makePersistedJob("job-bad", { applyUrl: "not-a-url" }),
        makePersistedJob("job-good"),
      ],
    });

    assert.equal(summary.totalReceived, 3);
    assert.equal(summary.matched, 1);
    assert.equal(summary.failed, 2);
    assert.deepEqual(
      summary.failures.map((failure) => [failure.jobId, failure.code]),
      [
        [null, "INVALID_JOB"],
        ["job-bad", "INVALID_JOB"],
      ],
    );
    assert.equal(matchingService.calls.length, 1);
    assert.equal(matchingService.calls[0].job.externalId, "ext-job-good");
  });
});
