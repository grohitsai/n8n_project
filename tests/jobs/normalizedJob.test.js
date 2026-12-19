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
    });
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
    ]);
    assert.equal(result.data.location, null);
    assert.equal(result.data.description, null);
    assert.equal(result.data.publishedAt, null);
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
      normalizedJobSchema.safeParse({ ...baseJob, title: " " }).success,
      false,
    );
    assert.equal(
      normalizedJobSchema.safeParse({ ...baseJob, extra: "nope" }).success,
      false,
    );
  });
});
