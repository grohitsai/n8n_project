import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_PROCESSABLE_JOB_LIMIT,
  DEFAULT_UNMATCHED_CANDIDATE_POOL_LIMIT,
  saveCollectedJobs,
} from "../../src/jobs/jobPersistenceService.js";

const testProfile = {
  preferredRoles: ["Backend Developer", "Node.js Developer"],
  skills: ["JavaScript", "Node.js", "PostgreSQL", "n8n"],
  experienceLevel: "entry",
  preferredDomains: ["Backend Development", "Workflow Automation"],
  preferredLocations: ["Hyderabad", "Remote"],
  employmentTypes: ["internship", "full-time"],
  additionalPreferences: "Fresher-friendly opportunities.",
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

function createRepositoryWithUnmatched(handler, unmatchedJobs = []) {
  const calls = [];
  const repository = {
    calls,
    async saveJob(job) {
      return handler(job);
    },
    async findJobsWithoutMatch(options) {
      calls.push(options);
      if (unmatchedJobs instanceof Error) {
        throw unmatchedJobs;
      }
      return unmatchedJobs;
    },
  };
  return repository;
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
    assert.deepEqual(
      summary.processableJobs.map((job) => job.id),
      ["db-ext-1", "db-ext-2"],
    );
    assert.equal(summary.totalProcessable, 2);
    assert.deepEqual(summary.duplicates, []);
    assert.deepEqual(summary.failures, []);
  });

  it("returns previously stored unmatched jobs with newly inserted jobs", async () => {
    const existingUnmatched = {
      id: "old-unmatched",
      title: "Stored Backend Engineer",
      applyUrl: "https://example.com/jobs/old",
    };
    const insertedJob = { id: "db-new", ...makeJob() };
    const repository = createRepositoryWithUnmatched(
      () => ({ status: "inserted", job: insertedJob }),
      [existingUnmatched],
    );

    const summary = await saveCollectedJobs([makeJob()], { repository });

    assert.deepEqual(repository.calls, [
      {
        limit: DEFAULT_PROCESSABLE_JOB_LIMIT - 1,
        excludeJobIds: ["db-new"],
      },
    ]);
    assert.deepEqual(summary.insertedJobs, [insertedJob]);
    assert.deepEqual(summary.processableJobs, [insertedJob, existingUnmatched]);
    assert.equal(summary.totalProcessable, 2);
    assert.equal(summary.failed, 0);
  });

  it("returns previously unmatched jobs when a collection run only finds duplicates", async () => {
    const storedUnmatched = { id: "stored-1", ...makeJob() };
    const repository = createRepositoryWithUnmatched(
      () => ({
        status: "duplicate",
        existingJob: storedUnmatched,
      }),
      [storedUnmatched],
    );

    const summary = await saveCollectedJobs([makeJob()], { repository });

    assert.equal(summary.inserted, 0);
    assert.equal(summary.skippedAsDuplicates, 1);
    assert.deepEqual(summary.insertedJobs, []);
    assert.deepEqual(summary.processableJobs, [storedUnmatched]);
    assert.equal(summary.totalProcessable, 1);
    assert.deepEqual(repository.calls, [
      {
        limit: DEFAULT_PROCESSABLE_JOB_LIMIT,
        excludeJobIds: [],
      },
    ]);
  });

  it("respects the processable-job batch limit and deduplicates by id", async () => {
    const insertedJobs = [
      { id: "new-1", ...makeJob({ externalId: "new-1" }) },
      { id: "new-2", ...makeJob({ externalId: "new-2" }) },
    ];
    const oldUnmatched = [
      { id: "new-2", title: "Duplicate id" },
      { id: "old-1", title: "Old one" },
      { id: "old-2", title: "Old two" },
    ];
    const repository = createRepositoryWithUnmatched((job) => {
      const inserted = insertedJobs.find(
        (item) => item.externalId === job.externalId,
      );
      return { status: "inserted", job: inserted };
    }, oldUnmatched);

    const summary = await saveCollectedJobs(
      [
        makeJob({ externalId: "new-1" }),
        makeJob({ externalId: "new-2" }),
      ],
      { repository, processableJobLimit: 3 },
    );

    assert.deepEqual(repository.calls, [
      { limit: 1, excludeJobIds: ["new-1", "new-2"] },
    ]);
    assert.deepEqual(
      summary.processableJobs.map((job) => job.id),
      ["new-1", "new-2", "old-1"],
    );
    assert.equal(summary.totalProcessable, 3);
  });

  it("returns an empty processable queue when the batch limit is zero", async () => {
    const repository = createRepositoryWithUnmatched(
      () => ({ status: "inserted", job: { id: "new-1", ...makeJob() } }),
      [{ id: "old-1", ...makeJob() }],
    );

    const summary = await saveCollectedJobs([makeJob()], {
      repository,
      processableJobLimit: 0,
    });

    assert.deepEqual(summary.insertedJobs.map((job) => job.id), ["new-1"]);
    assert.deepEqual(summary.processableJobs, []);
    assert.equal(summary.totalProcessable, 0);
    assert.equal(repository.calls.length, 0);
  });

  it("keeps inserted jobs processable and reports unmatched lookup failures safely", async () => {
    const insertedJob = { id: "db-new", ...makeJob() };
    const repository = createRepositoryWithUnmatched(
      () => ({ status: "inserted", job: insertedJob }),
      new Error("internal database details"),
    );

    const summary = await saveCollectedJobs([makeJob()], { repository });

    assert.deepEqual(summary.processableJobs, [insertedJob]);
    assert.equal(summary.totalProcessable, 1);
    assert.equal(summary.failed, 0);
    assert.deepEqual(summary.failures, [
      {
        index: null,
        code: "PROCESSABLE_JOBS_LOOKUP_ERROR",
        message: "Unable to load previously stored jobs that need matching.",
        source: null,
        externalId: null,
        applyUrl: null,
      },
    ]);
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

  it("prioritizes an older relevant unmatched job over a newer irrelevant inserted job using a bounded pool", async () => {
    const irrelevantNew = makeJob({
      externalId: "new-sales",
      title: "Senior Account Executive",
      location: "USA Only",
      description: "Enterprise B2B sales.",
      applyUrl: "https://example.com/jobs/new-sales",
      publishedAt: "2026-12-20T10:00:00.000Z",
    });
    const persistedIrrelevant = {
      id: "db-new-sales",
      externalId: irrelevantNew.externalId,
      title: irrelevantNew.title,
      company: irrelevantNew.company,
      location: irrelevantNew.location,
      description: irrelevantNew.description,
      applyUrl: irrelevantNew.applyUrl,
      source: irrelevantNew.source,
      publishedAt: new Date(irrelevantNew.publishedAt),
      createdAt: new Date("2026-12-20T10:05:00.000Z"),
    };
    const oldRelevant = {
      id: "db-old-backend",
      externalId: "old-backend",
      title: "Junior Backend Developer Intern",
      company: "Tech Co",
      location: "Hyderabad, India",
      description: "Node.js, PostgreSQL, and n8n workflow automation.",
      applyUrl: "https://example.com/jobs/old-backend",
      source: "arbeitnow",
      publishedAt: new Date("2026-12-10T08:00:00.000Z"),
      createdAt: new Date("2026-12-10T09:00:00.000Z"),
    };
    const repository = createRepositoryWithUnmatched(
      () => ({ status: "inserted", job: persistedIrrelevant }),
      [oldRelevant],
    );

    const summary = await saveCollectedJobs([irrelevantNew], {
      repository,
      profile: testProfile,
    });

    assert.deepEqual(repository.calls, [
      {
        limit: DEFAULT_UNMATCHED_CANDIDATE_POOL_LIMIT,
        excludeJobIds: ["db-new-sales"],
      },
    ]);
    assert.deepEqual(
      summary.processableJobs.map((job) => job.id),
      ["db-old-backend", "db-new-sales"],
    );
    assert.equal(summary.totalProcessable, 2);
  });

  it("uses pre-persistence metadata for ranking without leaking extra fields into returned jobs", async () => {
    const richJob = makeJob({
      externalId: "rich-1",
      title: "Software Developer",
      location: "Remote - Worldwide",
      description: "Build web services.",
      applyUrl: "https://example.com/jobs/rich-1",
      employmentTypes: ["internship"],
      experienceLevel: "entry",
      tags: ["node.js", "postgresql", "n8n"],
      remote: true,
    });
    const sparseJob = makeJob({
      externalId: "sparse-1",
      title: "Software Developer",
      location: "Remote - Worldwide",
      description: "Build web services.",
      applyUrl: "https://example.com/jobs/sparse-1",
    });
    const persistedByExternalId = new Map([
      [
        "rich-1",
        {
          id: "db-rich",
          externalId: "rich-1",
          title: "Software Developer",
          company: "Example Co",
          location: "Remote - Worldwide",
          description: "Build web services.",
          applyUrl: "https://example.com/jobs/rich-1",
          source: "remotive",
          publishedAt: new Date("2026-12-17T08:53:56.000Z"),
        },
      ],
      [
        "sparse-1",
        {
          id: "db-sparse",
          externalId: "sparse-1",
          title: "Software Developer",
          company: "Example Co",
          location: "Remote - Worldwide",
          description: "Build web services.",
          applyUrl: "https://example.com/jobs/sparse-1",
          source: "remotive",
          publishedAt: new Date("2026-12-17T08:53:56.000Z"),
        },
      ],
    ]);
    const repository = createRepositoryWithUnmatched(
      (job) => ({
        status: "inserted",
        job: persistedByExternalId.get(job.externalId),
      }),
      [],
    );

    const summary = await saveCollectedJobs([sparseJob, richJob], {
      repository,
      profile: testProfile,
    });

    assert.deepEqual(
      summary.processableJobs.map((job) => job.id),
      ["db-rich", "db-sparse"],
    );
    assert.deepEqual(
      Object.keys(summary.processableJobs[0]).sort(),
      Object.keys(persistedByExternalId.get("rich-1")).sort(),
    );
    assert.equal("score" in summary.processableJobs[0], false);
    assert.equal("tags" in summary.processableJobs[0], false);
    assert.equal("employmentTypes" in summary.processableJobs[0], false);
  });

  it("validates unmatchedCandidatePoolLimit", async () => {
    const repository = createMockRepository(() => ({
      status: "inserted",
      job: { id: "db-1" },
    }));

    await assert.rejects(
      saveCollectedJobs([], {
        repository,
        unmatchedCandidatePoolLimit: -1,
      }),
      TypeError,
    );
  });
});
