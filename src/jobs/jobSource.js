/**
 * Common job source interface:
 * - name: unique lowercase identifier stored in the normalized `source` field
 * - collectJobs(options): returns normalized jobs
 *   options: { fetchImpl?: typeof fetch, timeoutMs?: number }
 */

export function validateJobSource(source) {
  if (!source || typeof source !== "object") {
    throw new TypeError("Job source must be an object.");
  }
  if (typeof source.name !== "string" || source.name.trim() === "") {
    throw new TypeError("Job source must have a non-empty string name.");
  }
  if (typeof source.collectJobs !== "function") {
    throw new TypeError(
      `Job source "${source.name}" must implement collectJobs().`,
    );
  }
  return source;
}

export function createJobSource({ name, collectJobs } = {}) {
  validateJobSource({ name, collectJobs });
  return Object.freeze({
    name: name.trim().toLowerCase(),
    collectJobs,
  });
}
