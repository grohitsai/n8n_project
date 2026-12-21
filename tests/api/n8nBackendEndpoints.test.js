import assert from "node:assert/strict";
import { once } from "node:events";
import { describe, it } from "node:test";
import { createApp } from "../../src/app.js";
import { UserProfileError } from "../../src/config/userProfile.js";
import { createJobIngestionService } from "../../src/jobs/jobIngestionService.js";
import { createJobMatchPersistenceService } from "../../src/matching/jobMatchPersistenceService.js";

const TEST_API_KEY = "unit-test-n8n-api-key";
const WRONG_API_KEY = "wrong-unit-test-n8n-api-key";
const INTERNAL_SECRET_MARKER = "internal-secret-marker-do-not-expose";
const JOB_ID = "3f1c2a9e-7b4d-4c1a-9e2f-1234567890ab";

const validProfile = {
  preferredRoles: ["Backend Developer"],
  skills: ["JavaScript", "Node.js"],
  experienceLevel: "entry",
  preferredDomains: ["Backend Development"],
  preferredLocations: ["Remote"],
  employmentTypes: ["full-time"],
  additionalPreferences: "Open to learning opportunities.",
};

const validMatchPayload = {
  score: 87,
  matchedSkills: ["JavaScript", "Node.js"],
  missingSkills: ["Docker"],
  explanation: "Strong backend fit based on the listed skills.",
  recommendation: "STRONG_MATCH",
  model: "openai/gpt-oss-120b",
};

async function withTestServer(app, callback) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await callback(baseUrl);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections?.();
    });
  }
}

function createTestApp(overrides = {}) {
  return createApp({
    getApiKey: () => TEST_API_KEY,
    ...overrides,
  });
}

async function jsonRequest(baseUrl, path, { method = "GET", body, authorization } = {}) {
  const headers = {};
  if (authorization !== undefined) {
    headers.Authorization = authorization;
  }
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return {
    response,
    text,
    body: text === "" ? null : JSON.parse(text),
  };
}

function makeNormalizedJob(externalId, overrides = {}) {
  return {
    externalId,
    title: "Backend Engineer",
    company: "Example Co",
    location: "Remote",
    description: "Build Node.js APIs.",
    applyUrl: `https://example.com/jobs/${externalId}`,
    source: "remotive",
    publishedAt: "2026-12-17T08:53:56.000Z",
    ...overrides,
  };
}

function createStatefulRepository({ matchedIds = [] } = {}) {
  const jobs = [];
  const matched = new Set(matchedIds);
  const findCalls = [];

  return {
    jobs,
    matched,
    findCalls,
    async saveJob(job) {
      const existing = jobs.find(
        (storedJob) =>
          storedJob.applyUrl === job.applyUrl ||
          (job.externalId &&
            storedJob.source === job.source &&
            storedJob.externalId === job.externalId),
      );
      if (existing) {
        return { status: "duplicate", existingJob: existing };
      }

      const persistedJob = {
        id: `db-job-${jobs.length + 1}`,
        ...job,
        publishedAt: job.publishedAt ? new Date(job.publishedAt) : null,
        createdAt: new Date("2026-12-19T00:00:00.000Z"),
        updatedAt: new Date("2026-12-19T00:00:00.000Z"),
      };
      jobs.push(persistedJob);
      return { status: "inserted", job: persistedJob };
    },
    async findJobsWithoutMatch({ limit, excludeJobIds = [] } = {}) {
      findCalls.push({ limit, excludeJobIds });
      const excluded = new Set(excludeJobIds);
      const unmatched = jobs.filter(
        (job) => !matched.has(job.id) && !excluded.has(job.id),
      );
      return Number.isInteger(limit) ? unmatched.slice(0, limit) : unmatched;
    },
  };
}

describe("POST /api/jobs/collect", () => {
  it("collects, deduplicates, persists, and returns newly inserted jobs without matching", async () => {
    const goodJob = makeNormalizedJob("ext-1");
    const duplicateJob = makeNormalizedJob("ext-2");
    const persistedJob = {
      id: JOB_ID,
      ...goodJob,
      publishedAt: new Date("2026-12-17T08:53:56.000Z"),
      createdAt: new Date("2026-12-19T00:00:00.000Z"),
      updatedAt: new Date("2026-12-19T00:00:00.000Z"),
    };
    const repository = {
      async saveJob(job) {
        if (job.externalId === "ext-1") {
          return { status: "inserted", job: persistedJob };
        }
        return {
          status: "duplicate",
          existingJob: { id: "existing-job-id", ...job },
        };
      },
    };
    const ingestion = createJobIngestionService({
      repository,
      collectJobs: async () => ({
        jobs: [goodJob, duplicateJob],
        errors: [],
      }),
    });
    const runCalls = [];
    const app = createTestApp({
      runCollection: (...args) => {
        runCalls.push(args);
        return ingestion.ingest();
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const { response, body } = await jsonRequest(
        baseUrl,
        "/api/jobs/collect",
        {
          method: "POST",
          authorization: `Bearer ${TEST_API_KEY}`,
        },
      );

      assert.equal(response.status, 200);
      assert.deepEqual(body, {
        success: true,
        collection: {
          success: true,
          totalFetched: 2,
          errorCount: 0,
        },
        persistence: {
          totalFetched: 2,
          inserted: 1,
          skippedAsDuplicates: 1,
          failed: 0,
        },
        insertedJobs: [JSON.parse(JSON.stringify(persistedJob))],
        processableJobs: [JSON.parse(JSON.stringify(persistedJob))],
        totalProcessable: 1,
        errors: [],
      });
    });

    assert.deepEqual(runCalls, [[]]);
  });

  it("returns newly inserted and previously unmatched jobs while excluding matched jobs", async () => {
    const repository = createStatefulRepository({
      matchedIds: ["matched-job"],
    });
    const oldUnmatchedJob = {
      id: "old-unmatched-job",
      ...makeNormalizedJob("old-1"),
      publishedAt: new Date("2026-12-16T08:53:56.000Z"),
      createdAt: new Date("2026-12-16T09:00:00.000Z"),
      updatedAt: new Date("2026-12-16T09:00:00.000Z"),
    };
    const alreadyMatchedJob = {
      id: "matched-job",
      ...makeNormalizedJob("matched-1"),
      publishedAt: new Date("2026-12-15T08:53:56.000Z"),
      createdAt: new Date("2026-12-15T09:00:00.000Z"),
      updatedAt: new Date("2026-12-15T09:00:00.000Z"),
    };
    repository.jobs.push(oldUnmatchedJob, alreadyMatchedJob);
    const newJob = makeNormalizedJob("new-1");
    const ingestion = createJobIngestionService({
      repository,
      collectJobs: async () => ({
        jobs: [
          newJob,
          makeNormalizedJob("old-1"),
          makeNormalizedJob("matched-1"),
        ],
        errors: [],
      }),
    });
    const app = createTestApp({ runCollection: () => ingestion.ingest() });

    await withTestServer(app, async (baseUrl) => {
      const { response, body } = await jsonRequest(
        baseUrl,
        "/api/jobs/collect",
        {
          method: "POST",
          authorization: `Bearer ${TEST_API_KEY}`,
        },
      );

      assert.equal(response.status, 200);
      assert.equal(body.success, true);
      assert.equal(body.persistence.inserted, 1);
      assert.equal(body.persistence.skippedAsDuplicates, 2);
      assert.deepEqual(body.insertedJobs.map((job) => job.id), ["db-job-3"]);
      assert.deepEqual(
        body.processableJobs.map((job) => job.id),
        ["db-job-3", "old-unmatched-job"],
      );
      assert.equal(body.totalProcessable, 2);
    });

    assert.deepEqual(repository.findCalls, [
      { limit: 500, excludeJobIds: ["db-job-3"] },
    ]);
  });

  it("keeps returning previously inserted unmatched jobs on duplicate collection runs", async () => {
    const repository = createStatefulRepository();
    const candidate = makeNormalizedJob("repeat-1");
    const ingestion = createJobIngestionService({
      repository,
      collectJobs: async () => ({ jobs: [candidate], errors: [] }),
    });
    const app = createTestApp({ runCollection: () => ingestion.ingest() });

    await withTestServer(app, async (baseUrl) => {
      const first = await jsonRequest(baseUrl, "/api/jobs/collect", {
        method: "POST",
        authorization: `Bearer ${TEST_API_KEY}`,
      });
      assert.equal(first.response.status, 200);
      assert.deepEqual(
        first.body.insertedJobs.map((job) => job.id),
        ["db-job-1"],
      );
      assert.deepEqual(
        first.body.processableJobs.map((job) => job.id),
        ["db-job-1"],
      );

      const second = await jsonRequest(baseUrl, "/api/jobs/collect", {
        method: "POST",
        authorization: `Bearer ${TEST_API_KEY}`,
      });
      assert.equal(second.response.status, 200);
      assert.equal(second.body.success, true);
      assert.deepEqual(second.body.insertedJobs, []);
      assert.deepEqual(second.body.persistence, {
        totalFetched: 1,
        inserted: 0,
        skippedAsDuplicates: 1,
        failed: 0,
      });
      assert.deepEqual(
        second.body.processableJobs.map((job) => job.id),
        ["db-job-1"],
      );
      assert.equal(second.body.totalProcessable, 1);
    });

    assert.deepEqual(repository.findCalls, [
      { limit: 500, excludeJobIds: ["db-job-1"] },
      { limit: 500, excludeJobIds: [] },
    ]);
  });

  it("returns an empty processableJobs list when only matched jobs are present", async () => {
    const repository = createStatefulRepository({
      matchedIds: ["matched-job"],
    });
    repository.jobs.push({
      id: "matched-job",
      ...makeNormalizedJob("matched-1"),
    });
    const ingestion = createJobIngestionService({
      repository,
      collectJobs: async () => ({
        jobs: [makeNormalizedJob("matched-1")],
        errors: [],
      }),
    });
    const app = createTestApp({ runCollection: () => ingestion.ingest() });

    await withTestServer(app, async (baseUrl) => {
      const { response, body } = await jsonRequest(
        baseUrl,
        "/api/jobs/collect",
        {
          method: "POST",
          authorization: `Bearer ${TEST_API_KEY}`,
        },
      );

      assert.equal(response.status, 200);
      assert.equal(body.success, true);
      assert.deepEqual(body.insertedJobs, []);
      assert.deepEqual(body.processableJobs, []);
      assert.equal(body.totalProcessable, 0);
      assert.equal(body.persistence.skippedAsDuplicates, 1);
    });
  });

  it("reports collection and persistence failures separately while keeping inserted jobs", async () => {
    const goodJob = makeNormalizedJob("ext-good");
    const badJob = makeNormalizedJob("ext-bad");
    const repository = {
      async saveJob(job) {
        if (job.externalId === "ext-good") {
          return { status: "inserted", job: { id: "db-good", ...job } };
        }
        throw Object.assign(new Error("insert failed"), { code: "P2000" });
      },
    };
    const ingestion = createJobIngestionService({
      repository,
      collectJobs: async () => ({
        jobs: [goodJob, badJob],
        errors: [
          {
            source: "remotive",
            code: "HTTP_ERROR",
            message: "Source timeout",
          },
        ],
      }),
    });
    const app = createTestApp({
      runCollection: () => ingestion.ingest(),
    });

    await withTestServer(app, async (baseUrl) => {
      const { response, body } = await jsonRequest(
        baseUrl,
        "/api/jobs/collect",
        {
          method: "POST",
          authorization: `Bearer ${TEST_API_KEY}`,
          body: {},
        },
      );

      assert.equal(response.status, 200);
      assert.equal(body.success, false);
      assert.deepEqual(body.collection, {
        success: false,
        totalFetched: 2,
        errorCount: 1,
      });
      assert.deepEqual(body.persistence, {
        totalFetched: 2,
        inserted: 1,
        skippedAsDuplicates: 0,
        failed: 1,
      });
      assert.equal(body.insertedJobs.length, 1);
      assert.equal(body.insertedJobs[0].id, "db-good");
      assert.equal(body.insertedJobs[0].applyUrl, goodJob.applyUrl);
      assert.equal(body.processableJobs.length, 1);
      assert.equal(body.processableJobs[0].id, "db-good");
      assert.equal(body.totalProcessable, 1);
      assert.deepEqual(body.errors, [
        {
          stage: "collection",
          source: "remotive",
          code: "HTTP_ERROR",
          message: "Source timeout",
        },
        {
          stage: "persistence",
          index: 1,
          source: "remotive",
          externalId: "ext-bad",
          applyUrl: badJob.applyUrl,
          code: "P2000",
          message: "insert failed",
        },
      ]);
    });
  });

  it("rejects unsupported request options", async () => {
    let called = false;
    const app = createTestApp({
      runCollection: async () => {
        called = true;
        return {};
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const { response, body } = await jsonRequest(
        baseUrl,
        "/api/jobs/collect",
        {
          method: "POST",
          authorization: `Bearer ${TEST_API_KEY}`,
          body: { sources: ["custom"] },
        },
      );

      assert.equal(response.status, 400);
      assert.equal(body.success, false);
      assert.equal(body.error.code, "INVALID_REQUEST");
      assert.ok(body.errors.length > 0);
    });

    assert.equal(called, false);
  });

  it("prioritizes relevant unmatched jobs without adding extra fields to the collect response", async () => {
    const repository = createStatefulRepository();
    const relevantOld = {
      id: "old-relevant",
      externalId: "old-rel",
      title: "Junior Node.js Backend Developer",
      company: "Tech Corp",
      location: "Hyderabad, India",
      description: "Build REST APIs with Express.js, PostgreSQL, and n8n.",
      applyUrl: "https://example.com/jobs/old-rel",
      source: "arbeitnow",
      publishedAt: new Date("2026-12-10T08:00:00.000Z"),
      createdAt: new Date("2026-12-10T09:00:00.000Z"),
      updatedAt: new Date("2026-12-10T09:00:00.000Z"),
    };
    const irrelevantNew = makeNormalizedJob("new-irrel", {
      title: "Senior Account Executive",
      location: "USA Only",
      description: "Enterprise sales role.",
      publishedAt: "2026-12-20T12:00:00.000Z",
    });
    repository.jobs.push(relevantOld);
    const ingestion = createJobIngestionService({
      repository,
      loadProfile: async () => ({
        ...validProfile,
        preferredLocations: ["Hyderabad", "Remote"],
        employmentTypes: ["internship", "full-time"],
      }),
      collectJobs: async () => ({
        jobs: [irrelevantNew],
        errors: [],
      }),
    });
    const app = createTestApp({ runCollection: () => ingestion.ingest() });

    await withTestServer(app, async (baseUrl) => {
      const { response, body } = await jsonRequest(
        baseUrl,
        "/api/jobs/collect",
        {
          method: "POST",
          authorization: `Bearer ${TEST_API_KEY}`,
        },
      );

      assert.equal(response.status, 200);
      assert.deepEqual(Object.keys(body).sort(), [
        "collection",
        "errors",
        "insertedJobs",
        "persistence",
        "processableJobs",
        "success",
        "totalProcessable",
      ]);
      assert.deepEqual(
        body.processableJobs.map((job) => job.id),
        ["old-relevant", "db-job-2"],
      );
      assert.equal("score" in body.processableJobs[0], false);
      assert.equal("signals" in body.processableJobs[0], false);
    });
  });

  it("returns a safe error when collection fails unexpectedly", async () => {
    const app = createTestApp({
      runCollection: async () => {
        throw new Error(`${INTERNAL_SECRET_MARKER}\n at secretFile.js:1:1`);
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const { response, text, body } = await jsonRequest(
        baseUrl,
        "/api/jobs/collect",
        {
          method: "POST",
          authorization: `Bearer ${TEST_API_KEY}`,
        },
      );

      assert.equal(response.status, 500);
      assert.deepEqual(body, {
        success: false,
        error: {
          code: "INTERNAL_ERROR",
          message: "Job collection failed unexpectedly.",
        },
      });
      assert.equal(text.includes(INTERNAL_SECRET_MARKER), false);
      assert.equal(text.includes("secretFile"), false);
    });
  });
});

describe("GET /api/profile", () => {
  it("returns the validated profile", async () => {
    let loaded = false;
    const app = createTestApp({
      loadProfile: async () => {
        loaded = true;
        return validProfile;
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const { response, body } = await jsonRequest(baseUrl, "/api/profile", {
        authorization: `Bearer ${TEST_API_KEY}`,
      });

      assert.equal(response.status, 200);
      assert.deepEqual(body, {
        success: true,
        profile: validProfile,
      });
    });

    assert.equal(loaded, true);
  });

  it("does not expose profile paths or configuration details on load errors", async () => {
    const app = createTestApp({
      loadProfile: async () => {
        throw new UserProfileError(
          `User profile not found at C:\\secret\\${INTERNAL_SECRET_MARKER}`,
          { code: "PROFILE_NOT_FOUND" },
        );
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const { response, text, body } = await jsonRequest(
        baseUrl,
        "/api/profile",
        { authorization: `Bearer ${TEST_API_KEY}` },
      );

      assert.equal(response.status, 500);
      assert.deepEqual(body, {
        success: false,
        error: {
          code: "PROFILE_UNAVAILABLE",
          message: "User profile is not available.",
        },
      });
      assert.equal(text.includes(INTERNAL_SECRET_MARKER), false);
      assert.equal(text.includes("C:\\\\secret"), false);
    });
  });

  it("reports invalid profiles safely", async () => {
    const app = createTestApp({
      loadProfile: async () => ({ ...validProfile, skills: [] }),
    });

    await withTestServer(app, async (baseUrl) => {
      const { response, body } = await jsonRequest(baseUrl, "/api/profile", {
        authorization: `Bearer ${TEST_API_KEY}`,
      });

      assert.equal(response.status, 500);
      assert.deepEqual(body, {
        success: false,
        error: {
          code: "PROFILE_INVALID",
          message: "User profile configuration is invalid.",
        },
      });
    });
  });

  it("returns a safe error for unexpected loader failures", async () => {
    const app = createTestApp({
      loadProfile: async () => {
        throw new Error(INTERNAL_SECRET_MARKER);
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const { response, text, body } = await jsonRequest(
        baseUrl,
        "/api/profile",
        { authorization: `Bearer ${TEST_API_KEY}` },
      );

      assert.equal(response.status, 500);
      assert.deepEqual(body, {
        success: false,
        error: {
          code: "INTERNAL_ERROR",
          message: "Unable to load user profile.",
        },
      });
      assert.equal(text.includes(INTERNAL_SECRET_MARKER), false);
    });
  });
});

describe("POST /api/jobs/:id/match", () => {
  it("validates and persists a match result through the match service", async () => {
    const calls = [];
    const storedMatch = {
      id: "match-1",
      jobId: JOB_ID,
      ...validMatchPayload,
      matchedAt: new Date("2026-12-19T00:00:00.000Z"),
    };
    const app = createTestApp({
      matchService: {
        async saveMatch(jobId, match) {
          calls.push({ jobId, match });
          return { status: "stored", jobId, match: storedMatch };
        },
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const { response, body } = await jsonRequest(
        baseUrl,
        `/api/jobs/${JOB_ID}/match`,
        {
          method: "POST",
          authorization: `Bearer ${TEST_API_KEY}`,
          body: validMatchPayload,
        },
      );

      assert.equal(response.status, 200);
      assert.deepEqual(body, {
        success: true,
        jobId: JOB_ID,
        match: JSON.parse(JSON.stringify(storedMatch)),
      });
    });

    assert.deepEqual(calls, [
      {
        jobId: JOB_ID,
        match: validMatchPayload,
      },
    ]);
  });

  it("accepts a match payload without the optional model", async () => {
    const calls = [];
    const matchWithoutModel = structuredClone(validMatchPayload);
    delete matchWithoutModel.model;
    const app = createTestApp({
      matchService: {
        async saveMatch(jobId, match) {
          calls.push({ jobId, match });
          return {
            status: "stored",
            jobId,
            match: { id: "match-2", jobId, ...match },
          };
        },
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const { response, body } = await jsonRequest(
        baseUrl,
        `/api/jobs/${JOB_ID}/match`,
        {
          method: "POST",
          authorization: `Bearer ${TEST_API_KEY}`,
          body: matchWithoutModel,
        },
      );

      assert.equal(response.status, 200);
      assert.equal(body.success, true);
    });

    assert.deepEqual(calls, [{ jobId: JOB_ID, match: matchWithoutModel }]);
  });

  it("rejects invalid job IDs and invalid match result payloads", async () => {
    let called = false;
    const app = createTestApp({
      matchService: {
        async saveMatch() {
          called = true;
          return { status: "stored", match: {} };
        },
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const invalidId = await jsonRequest(
        baseUrl,
        "/api/jobs/not-a-uuid/match",
        {
          method: "POST",
          authorization: `Bearer ${TEST_API_KEY}`,
          body: validMatchPayload,
        },
      );
      assert.equal(invalidId.response.status, 400);
      assert.equal(invalidId.body.error.code, "INVALID_JOB_ID");

      const invalidPayloads = [
        { ...validMatchPayload, score: 101 },
        { ...validMatchPayload, score: -1 },
        { ...validMatchPayload, score: 84.5 },
        { ...validMatchPayload, score: "87" },
        { ...validMatchPayload, recommendation: "MAYBE" },
        { ...validMatchPayload, explanation: " " },
        { ...validMatchPayload, matchedSkills: [""] },
        { ...validMatchPayload, extraField: true },
        { ...validMatchPayload, model: 123 },
      ];

      for (const payload of invalidPayloads) {
        const result = await jsonRequest(
          baseUrl,
          `/api/jobs/${JOB_ID}/match`,
          {
            method: "POST",
            authorization: `Bearer ${TEST_API_KEY}`,
            body: payload,
          },
        );

        assert.equal(result.response.status, 400);
        assert.equal(result.body.success, false);
        assert.equal(result.body.error.code, "INVALID_REQUEST");
        assert.ok(result.body.errors.length > 0);
      }
    });

    assert.equal(called, false);
  });

  it("returns 404 when the job does not exist", async () => {
    let called = 0;
    const app = createTestApp({
      matchService: {
        async saveMatch(jobId) {
          called += 1;
          return { status: "job_not_found", jobId };
        },
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const { response, body } = await jsonRequest(
        baseUrl,
        `/api/jobs/${JOB_ID}/match`,
        {
          method: "POST",
          authorization: `Bearer ${TEST_API_KEY}`,
          body: validMatchPayload,
        },
      );

      assert.equal(response.status, 404);
      assert.deepEqual(body, {
        success: false,
        error: {
          code: "JOB_NOT_FOUND",
          message: "Job not found.",
        },
      });
    });

    assert.equal(called, 1);
  });

  it("retries a transient connection failure and persists the live regression payload", async () => {
    const payload = {
      score: 35,
      matchedSkills: ["JavaScript", "React.js", "n8n", "REST APIs", "Git"],
      missingSkills: [
        "Next.js",
        "TypeScript",
        "AWS",
        "Security best practices",
        "3+ years experience",
        "Convex",
        "Datadog",
        "Sentry",
        "LLM/AI production features",
      ],
      explanation: "Partial fit for the Full-Stack Developer role.",
      recommendation: "LOW_MATCH",
      model: "openai/gpt-oss-120b",
    };
    const calls = [];
    const connectionError = Object.assign(
      new Error("Can't reach database server at localhost:5432"),
      {
        code: "P1001",
        meta: {
          driverAdapterError: {
            cause: {
              kind: "DatabaseNotReachable",
              host: "localhost",
              port: 5432,
            },
          },
        },
      },
    );
    let upsertAttempts = 0;
    const storedMatch = {
      id: "match-regression-1",
      jobId: JOB_ID,
      ...payload,
      matchedAt: new Date("2026-12-19T19:23:00.000Z"),
    };
    const matchService = createJobMatchPersistenceService({
      jobRepository: {
        async findJobById(jobId) {
          calls.push({ operation: "findJobById", jobId });
          return { id: jobId };
        },
      },
      matchRepository: {
        async upsertMatch(jobId, match) {
          upsertAttempts += 1;
          calls.push({ operation: "upsertMatch", jobId, match });
          if (upsertAttempts === 1) {
            throw connectionError;
          }
          return storedMatch;
        },
      },
      maxUpsertAttempts: 3,
      upsertRetryDelayMs: 0,
    });
    const logged = [];
    const app = createTestApp({
      matchService,
      logger: {
        error(...args) {
          logged.push(args);
        },
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const { response, body } = await jsonRequest(
        baseUrl,
        `/api/jobs/${JOB_ID}/match`,
        {
          method: "POST",
          authorization: `Bearer ${TEST_API_KEY}`,
          body: payload,
        },
      );

      assert.equal(response.status, 200);
      assert.deepEqual(body, {
        success: true,
        jobId: JOB_ID,
        match: JSON.parse(JSON.stringify(storedMatch)),
      });
    });

    assert.equal(upsertAttempts, 2);
    assert.deepEqual(calls[1], {
      operation: "upsertMatch",
      jobId: JOB_ID,
      match: payload,
    });
    assert.equal(logged.length, 0);
  });

  it("returns a safe error when match persistence fails unexpectedly", async () => {
    const logged = [];
    const app = createTestApp({
      matchService: {
        async saveMatch() {
          throw new Error(`${INTERNAL_SECRET_MARKER}\n at db.js:10:2`);
        },
      },
      logger: {
        error(...args) {
          logged.push(args);
        },
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const { response, text, body } = await jsonRequest(
        baseUrl,
        `/api/jobs/${JOB_ID}/match`,
        {
          method: "POST",
          authorization: `Bearer ${TEST_API_KEY}`,
          body: validMatchPayload,
        },
      );

      assert.equal(response.status, 500);
      assert.deepEqual(body, {
        success: false,
        error: {
          code: "INTERNAL_ERROR",
          message: "Unable to save job match.",
        },
      });
      assert.equal(text.includes(INTERNAL_SECRET_MARKER), false);
      assert.equal(text.includes("db.js"), false);
    });

    assert.equal(logged.length, 1);
    assert.equal(logged[0][0], "Unable to save job match.");
    assert.equal(logged[0][1].jobId, JOB_ID);
    assert.match(logged[0][1].error.message, /internal-secret-marker/);
  });
});

describe("n8n API authentication and configuration", () => {
  it("requires a valid Bearer key on all new protected endpoints", async () => {
    let called = false;
    const app = createTestApp({
      runCollection: async () => {
        called = true;
        return {};
      },
      loadProfile: async () => {
        called = true;
        return validProfile;
      },
      matchService: {
        async saveMatch() {
          called = true;
          return { status: "stored", match: {} };
        },
      },
    });

    const protectedRequests = [
      {
        path: "/api/jobs/collect",
        method: "POST",
        body: {},
      },
      {
        path: "/api/profile",
        method: "GET",
      },
      {
        path: `/api/jobs/${JOB_ID}/match`,
        method: "POST",
        body: validMatchPayload,
      },
    ];

    await withTestServer(app, async (baseUrl) => {
      for (const request of protectedRequests) {
        for (const authorization of [undefined, `Bearer ${WRONG_API_KEY}`]) {
          const result = await jsonRequest(baseUrl, request.path, {
            ...request,
            authorization,
          });

          assert.equal(result.response.status, 401);
          assert.equal(result.body.success, false);
          assert.equal(result.body.error.code, "UNAUTHORIZED");
          assert.equal(result.text.includes(TEST_API_KEY), false);
          assert.equal(result.text.includes(WRONG_API_KEY), false);
        }
      }
    });

    assert.equal(called, false);
  });

  it("returns 503 when N8N_API_KEY is not configured", async () => {
    let called = false;
    const app = createTestApp({
      getApiKey: () => undefined,
      runCollection: async () => {
        called = true;
        return {};
      },
      loadProfile: async () => {
        called = true;
        return validProfile;
      },
      matchService: {
        async saveMatch() {
          called = true;
          return { status: "stored", match: {} };
        },
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const { response, body } = await jsonRequest(
        baseUrl,
        "/api/jobs/collect",
        {
          method: "POST",
          authorization: `Bearer ${TEST_API_KEY}`,
          body: {},
        },
      );

      assert.equal(response.status, 503);
      assert.equal(body.success, false);
      assert.equal(body.error.code, "SERVER_CONFIGURATION_ERROR");
    });

    assert.equal(called, false);
  });
});
