import { createGroqClient } from "../src/groq/groqClient.js";
import { createJobMatchingService } from "../src/matching/jobMatchingService.js";

// Synthetic smoke-test data only; this is not the user's personal profile.
const sampleProfile = {
  preferredRoles: ["Backend Engineer"],
  skills: ["JavaScript", "Node.js", "PostgreSQL"],
  experienceLevel: "mid",
  preferredDomains: ["Software"],
  preferredLocations: ["Remote"],
  employmentTypes: ["full-time"],
  additionalPreferences: "Remote-friendly engineering teams.",
};

const sampleJob = {
  externalId: "smoke-test-1",
  title: "Backend Engineer",
  company: "Synthetic Example Co",
  location: "Remote",
  description:
    "Build Node.js and PostgreSQL web services. Nice to have: Docker and Kubernetes experience.",
  applyUrl: "https://example.com/jobs/smoke-test-1",
  source: "smoke_test",
  publishedAt: "2026-12-17T08:53:56.000Z",
};

try {
  const groqClient = createGroqClient();
  const matchingService = createJobMatchingService({ groqClient });
  const response = await matchingService.matchJob(sampleJob, sampleProfile);

  console.log("Groq smoke test passed (no database writes).");
  console.log("Model:", response.model);
  console.log("Score:", response.result.score);
  console.log("Recommendation:", response.result.recommendation);
  console.log("Matched skills:", response.result.matchedSkills.join(", "));
  console.log("Missing skills:", response.result.missingSkills.join(", "));
} catch (error) {
  console.error(
    "Groq smoke test failed:",
    error?.code ?? "UNKNOWN_ERROR",
    error?.status ? `(HTTP ${error.status})` : "",
    error instanceof Error ? error.message : "",
  );
  process.exitCode = 1;
}
