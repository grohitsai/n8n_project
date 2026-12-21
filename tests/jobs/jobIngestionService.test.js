import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createJobIngestionService,
  ingestJobs,
} from "../../src/jobs/jobIngestionService.js";

const rawRemotiveJob = {
  id: 2091220,
  url: "https://remotive.com/remote-jobs/example-2091220",
  title: "Backend Engineer",
  company_name: "Example Co",
  candidate_required_location: "Remote",
  description: "<p>Build reliable APIs.</p>",
  publication_date: "2026-12-17T08:53:56",
};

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

function remotiveResponse() {
  return new Response(JSON.stringify({ jobs: [rawRemotiveJob] }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("jobIngestionService", () => {
  it("collects from multiple sources and keeps collection errors separate", async () => {
    const repository = createMockRepository((job) => ({
      status: "inserted",
      job: { id: `db-${job.externalId}`, ...job },
    }));
    const collectionErrors = [
      {
        source: "other-source",
        code: "HTTP_ERROR",
        message: "Request to other-source returned HTTP 503",
      },
    ];
    const service = createJobIngestionService({
      repository,
      collectJobs: async () => ({
        jobs: [
          makeJob({ source: "remotive", externalId: "ext-1" }),
          makeJob({
            source: "custom",
            externalId: "ext-2",
            applyUrl: "https://example.com/jobs/2",
          }),
        ],
        errors: collectionErrors,
      }),
    });

    const result = await service.ingest();

    assert.equal(result.collection.collected, 2);
    assert.deepEqual(result.collection.errors, collectionErrors);
    assert.equal(result.persistence.totalCollected, 2);
    assert.equal(result.persistence.inserted, 2);
    assert.equal(result.persistence.failed, 0);
    assert.deepEqual(
      repository.savedJobs.map((job) => job.source),
      ["remotive", "custom"],
    );
  });

  it("integrates with the real collection module across multiple source names", async () => {
    const repository = createMockRepository((job) => ({
      status: "inserted",
      job: { id: "db-1", ...job },
    }));
    const service = createJobIngestionService({ repository });

    const result = await service.ingest({
      sources: ["missing-source", "remotive"],
      fetchImpl: async () => remotiveResponse(),
    });

    assert.equal(result.collection.collected, 1);
    assert.equal(result.collection.errors.length, 1);
    assert.equal(result.collection.errors[0].source, "missing-source");
    assert.equal(result.collection.errors[0].code, "SOURCE_NOT_FOUND");
    assert.equal(result.persistence.totalCollected, 1);
    assert.equal(result.persistence.inserted, 1);
    assert.equal(result.persistence.failed, 0);
    assert.equal(repository.savedJobs.length, 1);
    assert.equal(repository.savedJobs[0].source, "remotive");
    assert.equal(repository.savedJobs[0].externalId, "2091220");
  });

  it("reports persistence failures separately from collection failures", async () => {
    const collectionErrors = [
      { source: "source-a", code: "REQUEST_TIMEOUT", message: "timed out" },
    ];
    const repository = createMockRepository((job) => {
      if (job.externalId === "ext-fail") {
        throw Object.assign(new Error("insert failed"), { code: "P2000" });
      }
      return { status: "inserted", job: { id: "db-good", ...job } };
    });
    const service = createJobIngestionService({
      repository,
      collectJobs: async () => ({
        jobs: [
          makeJob({ externalId: "ext-good" }),
          makeJob({
            externalId: "ext-fail",
            applyUrl: "https://example.com/jobs/fail",
          }),
        ],
        errors: collectionErrors,
      }),
    });

    const result = await service.ingest();

    assert.deepEqual(result.collection.errors, collectionErrors);
    assert.equal(result.persistence.inserted, 1);
    assert.equal(result.persistence.failed, 1);
    assert.equal(result.persistence.failures.length, 1);
    assert.equal(result.persistence.failures[0].code, "P2000");
    assert.equal(result.persistence.failures[0].externalId, "ext-fail");
    assert.equal(repository.savedJobs.length, 2);
  });

  it("exposes a default ingestion entry point without opening a connection on import", () => {
    assert.equal(typeof ingestJobs, "function");
  });

  it("ranks collected jobs before persistence using the loaded profile without discarding low-relevance jobs", async () => {
    const repository = createMockRepository((job) => ({
      status: "inserted",
      job: { id: `db-${job.externalId}`, ...job },
    }));
    const service = createJobIngestionService({
      repository,
      loadProfile: async () => ({
        preferredRoles: ["Backend Developer", "Node.js Developer"],
        skills: ["JavaScript", "Node.js", "PostgreSQL"],
        experienceLevel: "entry",
        preferredDomains: ["Backend Development"],
        preferredLocations: ["Hyderabad", "Remote"],
        employmentTypes: ["internship", "full-time"],
        additionalPreferences: "Fresher-friendly.",
      }),
      collectJobs: async () => ({
        jobs: [
          makeJob({
            externalId: "sales",
            title: "Senior Account Executive",
            location: "USA Only",
            description: "Close enterprise deals.",
            applyUrl: "https://example.com/jobs/sales",
            remote: true,
          }),
          makeJob({
            externalId: "backend-intern",
            title: "Backend Developer Intern",
            location: "Hyderabad",
            description: "Node.js and PostgreSQL APIs.",
            applyUrl: "https://example.com/jobs/backend-intern",
            employmentTypes: ["internship"],
            experienceLevel: "entry",
          }),
          makeJob({
            externalId: "sparse",
            title: "Generalist",
            location: null,
            description: null,
            applyUrl: "https://example.com/jobs/sparse",
          }),
        ],
        errors: [],
      }),
    });

    const result = await service.ingest();

    assert.equal(result.collection.collected, 3);
    assert.equal(result.persistence.inserted, 3);
    assert.deepEqual(
      repository.savedJobs.map((job) => job.externalId),
      ["backend-intern", "sparse", "sales"],
    );
  });

  it("falls back gracefully without failing collection when profile loading fails", async () => {
    const repository = createMockRepository((job) => ({
      status: "inserted",
      job: { id: `db-${job.externalId}`, ...job },
    }));
    const service = createJobIngestionService({
      repository,
      loadProfile: async () => {
        throw new Error("profile missing");
      },
      collectJobs: async () => ({
        jobs: [
          makeJob({ externalId: "first" }),
          makeJob({
            externalId: "second",
            applyUrl: "https://example.com/jobs/2",
          }),
        ],
        errors: [],
      }),
    });

    const result = await service.ingest();

    assert.equal(result.collection.collected, 2);
    assert.equal(result.persistence.inserted, 2);
    assert.deepEqual(
      repository.savedJobs.map((job) => job.externalId),
      ["first", "second"],
    );
  });
});
