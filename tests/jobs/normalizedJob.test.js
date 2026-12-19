import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  normalizeJob,
  normalizedJobSchema,
} from "../../src/jobs/normalizedJob.js";

const baseJob = {
  externalId: "42",
  title: "Backend Engineer",
  company: "Example Co",
  location: "Remote",
  description: "Build APIs",
  applyUrl: "https://example.com/jobs/42",
  source: "remotive",
  publishedAt: "2026-12-17T08:53:56",
};

describe("normalizeJob", () => {
  it("returns the normalized shape with a UTC ISO publishedAt", () => {
    const job = normalizeJob({
      ...baseJob,
      externalId: " 42 ",
      title: " Backend Engineer ",
      company: " Example Co ",
      location: " Remote ",
      description: " Build APIs ",
      source: " remotive ",
    });

    assert.deepEqual(job, {
      externalId: "42",
      title: "Backend Engineer",
      company: "Example Co",
      location: "Remote",
      description: "Build APIs",
      applyUrl: "https://example.com/jobs/42",
      source: "remotive",
      publishedAt: "2026-12-17T08:53:56.000Z",
      sourceUrl: null,
      employmentTypes: [],
      experienceLevel: null,
      salaryMin: null,
      salaryMax: null,
      salaryCurrency: null,
      salaryPeriod: null,
      tags: [],
      remote: null,
    });
  });

  it("normalizes source attribution metadata and deduplicates text lists", () => {
    const job = normalizeJob({
      ...baseJob,
      sourceUrl: " https://source.example/jobs/42 ",
      employmentTypes: [" Full-Time ", "Full-Time", "Contract", "   "],
      experienceLevel: " Senior ",
      salaryMin: "160000",
      salaryMax: 180000,
      salaryCurrency: " USD ",
      salaryPeriod: "yearly",
      tags: ["Node.js", " Node.js ", "Remote"],
      remote: true,
    });

    assert.equal(job.sourceUrl, "https://source.example/jobs/42");
    assert.deepEqual(job.employmentTypes, ["Full-Time", "Contract"]);
    assert.equal(job.experienceLevel, "Senior");
    assert.equal(job.salaryMin, 160000);
    assert.equal(job.salaryMax, 180000);
    assert.equal(job.salaryCurrency, "USD");
    assert.equal(job.salaryPeriod, "yearly");
    assert.deepEqual(job.tags, ["Node.js", "Remote"]);
    assert.equal(job.remote, true);
  });

  it("normalizes blank optional fields to null", () => {
    const job = normalizeJob({
      ...baseJob,
      location: " ",
      description: "",
      publishedAt: "",
    });

    assert.equal(job.location, null);
    assert.equal(job.description, null);
    assert.equal(job.publishedAt, null);
  });

  it("always includes every normalized key", () => {
    const result = normalizedJobSchema.safeParse({
      externalId: "1",
      title: "Role",
      company: "Company",
      applyUrl: "https://example.com/1",
      source: "remotive",
    });

    assert.equal(result.success, true);
    assert.deepEqual(Object.keys(result.data), [
      "externalId",
      "title",
      "company",
      "location",
      "description",
      "applyUrl",
      "source",
      "publishedAt",
      "sourceUrl",
      "employmentTypes",
      "experienceLevel",
      "salaryMin",
      "salaryMax",
      "salaryCurrency",
      "salaryPeriod",
      "tags",
      "remote",
    ]);
    assert.equal(result.data.location, null);
    assert.equal(result.data.description, null);
    assert.equal(result.data.publishedAt, null);
    assert.equal(result.data.sourceUrl, null);
    assert.deepEqual(result.data.employmentTypes, []);
    assert.equal(result.data.experienceLevel, null);
    assert.equal(result.data.salaryMin, null);
    assert.equal(result.data.salaryMax, null);
    assert.equal(result.data.salaryCurrency, null);
    assert.equal(result.data.salaryPeriod, null);
    assert.deepEqual(result.data.tags, []);
    assert.equal(result.data.remote, null);
  });

  it("allows a missing externalId so applyUrl can be used as fallback", () => {
    const job = normalizeJob({
      ...baseJob,
      externalId: null,
    });
    const blankExternalId = normalizeJob({
      ...baseJob,
      externalId: "   ",
    });

    assert.equal(job.externalId, null);
    assert.equal(blankExternalId.externalId, null);
  });

  it("keeps timezone-aware ISO dates intact", () => {
    const job = normalizeJob({
      ...baseJob,
      publishedAt: "2026-12-17T08:53:56+02:00",
    });

    assert.equal(job.publishedAt, "2026-12-17T06:53:56.000Z");
  });

  it("rejects invalid URLs, invalid dates, missing fields, and extra fields", () => {
    assert.equal(
      normalizedJobSchema.safeParse({
        ...baseJob,
        applyUrl: "javascript:alert(1)",
      }).success,
      false,
    );
    assert.equal(
      normalizedJobSchema.safeParse({
        ...baseJob,
        applyUrl: "not-a-url",
      }).success,
      false,
    );
    assert.equal(
      normalizedJobSchema.safeParse({
        ...baseJob,
        publishedAt: "not-a-date",
      }).success,
      false,
    );
    assert.equal(
      normalizedJobSchema.safeParse({
        ...baseJob,
        sourceUrl: "not-a-url",
      }).success,
      false,
    );
    assert.equal(
      normalizedJobSchema.safeParse({
        ...baseJob,
        salaryMin: -1,
      }).success,
      false,
    );
    assert.equal(
      normalizedJobSchema.safeParse({
        ...baseJob,
        remote: "yes",
      }).success,
      false,
    );
    assert.equal(
      normalizedJobSchema.safeParse({ ...baseJob, title: " " }).success,
      false,
    );
    assert.equal(
      normalizedJobSchema.safeParse({ ...baseJob, extra: "nope" }).success,
      false,
    );
  });
});
