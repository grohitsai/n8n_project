import { JobCollectionError } from "./errors.js";

export const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

function isAbortError(error, signal) {
  return (
    signal.aborted ||
    error?.name === "AbortError" ||
    error?.name === "TimeoutError"
  );
}

export async function fetchJson(
  url,
  {
    source,
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
    fetchImpl = globalThis.fetch,
    headers = {},
  } = {},
) {
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new JobCollectionError("timeoutMs must be a positive integer", {
      source,
      code: "INVALID_OPTIONS",
    });
  }

  if (typeof fetchImpl !== "function") {
    throw new JobCollectionError("A fetch implementation is required", {
      source,
      code: "INVALID_OPTIONS",
    });
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let response;

    try {
      response = await fetchImpl(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": "JobDiscoveryAutomation/1.0",
          ...headers,
        },
        signal: controller.signal,
      });
    } catch (error) {
      if (isAbortError(error, controller.signal)) {
        throw new JobCollectionError(
          `Request to ${source} timed out after ${timeoutMs}ms`,
          { source, code: "REQUEST_TIMEOUT", cause: error },
        );
      }
      const reason = error instanceof Error ? error.message : String(error);
      throw new JobCollectionError(
        `Request to ${source} failed: ${reason}`,
        { source, code: "REQUEST_FAILED", cause: error },
      );
    }

    if (!response.ok) {
      const statusText = response.statusText ? ` ${response.statusText}` : "";
      throw new JobCollectionError(
        `Request to ${source} returned HTTP ${response.status}${statusText}`,
        { source, code: "HTTP_ERROR" },
      );
    }

    try {
      return await response.json();
    } catch (error) {
      if (isAbortError(error, controller.signal)) {
        throw new JobCollectionError(
          `Request to ${source} timed out after ${timeoutMs}ms`,
          { source, code: "REQUEST_TIMEOUT", cause: error },
        );
      }
      throw new JobCollectionError(
        `Request to ${source} returned invalid JSON`,
        { source, code: "INVALID_RESPONSE", cause: error },
      );
    }
  } finally {
    clearTimeout(timeoutId);
  }
}
