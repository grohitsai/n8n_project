import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  compareJobsByRelevance,
  getJobTimestamp,
  rankJobsByProfile,
  scoreJobRelevance,
} from "../../src/jobs/jobRelevanceRanker.js";

const candidateProfile = {
  preferredRoles: [
    "Backend Developer",
    "Node.js Developer",
    "Full Stack Developer",
    "AI Automation Developer",
  ],
  skills: [
    "JavaScript",
    "Node.js",
    "Express.js",
    "React.js",
    "Vue.js",
    "PostgreSQL",
    "REST APIs",
    "Git",
    "n8n",
    "Groq",
  ],
  experienceLevel: "entry",
  preferredDomains: [
    "Backend Development",
    "Full Stack Development",
    "Artificial Intelligence",
    "Workflow Automation",
  ],
  preferredLocations: ["Hyderabad", "Remote"],
  employmentTypes: ["internship", "full-time"],
  additionalPreferences:
    "Prefer fresher-friendly opportunities and roles that provide learning and growth opportunities.",
};

function makeJob(overrides = {}) {
  return {
    id: "job-1",
    externalId: "ext-1",
    title: "Software Role",
    company: "Example Co",
    location: null,
    description: null,
    applyUrl: "https://example.com/jobs/1",
    source: "remotive",
    publishedAt: "2026-12-18T10:00:00.000Z",
    employmentTypes: [],
    experienceLevel: null,
    tags: [],
    remote: null,
    ...overrides,
  };
}

describe("jobRelevanceRanker", () => {
  it("ranks Hyderabad fresher backend/automation internship far above US-only senior sales", () => {
    const idealJob = makeJob({
      id: "ideal",
      title: "Junior Backend Developer Intern",
      location: "Hyderabad, India",
      description:
        "<p>Work on Node.js, Express.js, PostgreSQL, REST APIs, n8n, and Groq AI workflow automation.</p>",
      employmentTypes: ["internship"],
      experienceLevel: "entry",
      tags: ["JavaScript", "Node.js", "AI"],
      remote: false,
    });
    const salesJob = makeJob({
      id: "sales",
      title: "Senior Account Executive",
      location: "USA Only",
      description: "<p>Lead enterprise SaaS sales across North America.</p>",
      employmentTypes: ["contract"],
      experienceLevel: "senior",
      tags: ["sales"],
      remote: true,
    });

    const idealScore = scoreJobRelevance(idealJob, candidateProfile);
    const salesScore = scoreJobRelevance(salesJob, candidateProfile);

    assert.ok(idealScore.score > salesScore.score);
    assert.ok(idealScore.signals.roleScore > 0);
    assert.ok(idealScore.signals.skillScore > 0);
    assert.ok(idealScore.signals.locationScore > 0);
    assert.ok(idealScore.signals.employmentTypeScore > 0);
    assert.ok(idealScore.signals.experienceScore > 0);
    assert.equal(salesScore.signals.locationScore, -15);
    assert.equal(salesScore.signals.experienceScore, -20);
    assert.equal(salesScore.signals.nonTechPenalty, -18);
  });

  it("does not treat remote: true as worldwide eligibility when location is restricted", () => {
    const restrictedLocations = [
      "USA Only",
      "US Only",
      "UK Only",
      "Germany Only",
      "Europe Only",
      "Canada Only",
      "North America Only",
      "Germany",
      "United States",
    ];

    const worldwide = makeJob({
      location: "Worldwide",
      remote: true,
    });
    const worldwideScore = scoreJobRelevance(worldwide, candidateProfile);
    assert.ok(worldwideScore.signals.locationScore > 0);

    for (const location of restrictedLocations) {
      const restricted = makeJob({ location, remote: true });
      const result = scoreJobRelevance(restricted, candidateProfile);
      assert.equal(
        result.signals.locationScore,
        -15,
        `Expected region restriction penalty for "${location}"`,
      );
      assert.ok(worldwideScore.score > result.score);
    }
  });

  it("allows remote jobs mentioning India, Hyderabad, APAC, or Worldwide", () => {
    for (const location of [
      "Hyderabad",
      "Remote - Hyderabad, India",
      "India Only",
      "Remote (Worldwide)",
      "US, Europe, or India",
      "APAC Remote",
    ]) {
      const result = scoreJobRelevance(
        makeJob({ location, remote: true }),
        candidateProfile,
      );
      assert.ok(
        result.signals.locationScore > 0,
        `Expected positive location score for "${location}", got ${result.signals.locationScore}`,
      );
    }
  });

  it("uses word boundaries for short tokens like git and ai", () => {
    const digitalMarketing = makeJob({
      title: "Digital Marketing Specialist",
      description: "<p>Manage email campaigns and paid social media.</p>",
      tags: ["digital", "email", "paid"],
    });
    const realAiGit = makeJob({
      title: "AI Automation Developer",
      description: "<p>Use Git, n8n, and Groq for automation workflows.</p>",
      tags: ["ai", "git"],
    });

    assert.equal(
      scoreJobRelevance(digitalMarketing, candidateProfile).signals.skillScore,
      0,
    );
    assert.ok(
      scoreJobRelevance(realAiGit, candidateProfile).signals.skillScore > 0,
    );
  });

  it("normalizes underscore and hyphen employment types such as full_time", () => {
    const remotiveFullTime = makeJob({
      employmentTypes: ["full_time"],
    });
    const result = scoreJobRelevance(remotiveFullTime, candidateProfile);
    assert.equal(result.signals.employmentTypeScore, 10);
  });

  it("handles missing metadata permissively without discarding any jobs", () => {
    const sparse = makeJob({
      id: "sparse",
      title: "Developer",
      location: null,
      description: null,
      employmentTypes: [],
      experienceLevel: null,
      tags: [],
      remote: null,
    });
    const missingProps = {
      id: "minimal",
      title: "Developer",
      company: "Co",
      applyUrl: "https://example.com/jobs/minimal",
      source: "arbeitnow",
    };

    const sparseScore = scoreJobRelevance(sparse, candidateProfile);
    assert.equal(sparseScore.signals.locationScore, 0);
    assert.equal(sparseScore.signals.employmentTypeScore, 0);
    assert.equal(sparseScore.signals.experienceScore, 0);
    assert.equal(sparseScore.signals.nonTechPenalty, 0);

    const input = [sparse, missingProps];
    const ranked = rankJobsByProfile(input, candidateProfile);
    assert.equal(ranked.length, 2);
    assert.notEqual(ranked, input);
  });

  it("handles missing or invalid publishedAt values safely when ranking and sorting", () => {
    const validNew = makeJob({
      id: "valid-new",
      publishedAt: "2026-12-20T00:00:00.000Z",
    });
    const validOld = makeJob({
      id: "valid-old",
      publishedAt: "2026-12-10T00:00:00.000Z",
    });
    const invalidDate = makeJob({
      id: "invalid",
      publishedAt: "not-a-valid-date",
      createdAt: undefined,
    });
    const missingDate = makeJob({
      id: "missing",
      publishedAt: null,
      createdAt: null,
    });
    const createdFallback = makeJob({
      id: "created-fallback",
      publishedAt: "invalid-date",
      createdAt: new Date("2026-12-15T00:00:00.000Z"),
    });

    assert.equal(getJobTimestamp(invalidDate), null);
    assert.equal(getJobTimestamp(missingDate), null);
    assert.equal(
      getJobTimestamp(createdFallback),
      Date.parse("2026-12-15T00:00:00.000Z"),
    );

    const ranked = rankJobsByProfile(
      [missingDate, invalidDate, validOld, createdFallback, validNew],
      candidateProfile,
    );

    assert.deepEqual(
      ranked.map((job) => job.id),
      ["valid-new", "created-fallback", "valid-old", "missing", "invalid"],
    );
    assert.equal(
      Number.isNaN(compareJobsByRelevance(invalidDate, missingDate, candidateProfile)),
      false,
    );
  });

  it("strips HTML and extracts fallback signals for older PostgreSQL jobs without structured metadata", () => {
    const olderBackend = {
      id: "pg-backend",
      title: "Backend Developer - Fresher",
      company: "Old DB Co",
      location: "Hyderabad",
      description:
        "<div><h2>Stack</h2><p>Node.js &amp; PostgreSQL REST APIs</p></div>",
      applyUrl: "https://example.com/jobs/pg-backend",
      source: "arbeitnow",
      publishedAt: new Date("2026-12-01T00:00:00.000Z"),
      createdAt: new Date("2026-12-01T01:00:00.000Z"),
    };
    const olderIrrelevant = {
      id: "pg-sales",
      title: "Account Executive",
      company: "Sales Co",
      location: "Remote - US only",
      description: "<p>Quota carrying enterprise sales.</p>",
      applyUrl: "https://example.com/jobs/pg-sales",
      source: "remotive",
      publishedAt: new Date("2026-12-19T00:00:00.000Z"),
      createdAt: new Date("2026-12-19T01:00:00.000Z"),
    };

    const ranked = rankJobsByProfile(
      [olderIrrelevant, olderBackend],
      candidateProfile,
    );

    assert.deepEqual(
      ranked.map((job) => job.id),
      ["pg-backend", "pg-sales"],
    );
  });

  it("does not mutate the input array and preserves original order on full ties", () => {
    const first = makeJob({ id: "a" });
    const second = makeJob({ id: "b" });
    const input = [first, second];
    const snapshot = [...input];

    const ranked = rankJobsByProfile(input, candidateProfile);

    assert.deepEqual(input, snapshot);
    assert.deepEqual(
      ranked.map((job) => job.id),
      ["a", "b"],
    );
  });
});
