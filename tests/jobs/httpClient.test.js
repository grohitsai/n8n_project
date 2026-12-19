import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  fetchJson,
} from "../../src/jobs/httpClient.js";
import { JobCollectionError } from "../../src/jobs/errors.js";

function assertCollectionError(error, code) {
  assert.ok(error instanceof JobCollectionError);
  assert.equal(error.code, code);
  assert.equal(error.source, "remotive");
}

describe("fetchJson", () => {
  it("returns parsed JSON from a successful response", async () => {
    const payload = await fetchJson("https://example.com/api", {
      source: "remotive",
      fetchImpl: async (url, options) => {
        assert.equal(url, "https://example.com/api");
        assert.equal(options.method, "GET");
        assert.equal(options.headers.Accept, "application/json");
        assert.ok(options.signal instanceof AbortSignal);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    assert.deepEqual(payload, { ok: true });
  });

  it("uses a default timeout and rejects invalid timeout values", async () => {
    assert.equal(DEFAULT_REQUEST_TIMEOUT_MS, 10_000);

    await assert.rejects(
      fetchJson("https://example.com/api", {
        source: "remotive",
        timeoutMs: 0,
        fetchImpl: async () => new Response("{}", { status: 200 }),
      }),
      (error) => {
        assertCollectionError(error, "INVALID_OPTIONS");
        return true;
      },
    );
  });

  it("aborts requests that exceed the timeout", async () => {
    const fetchImpl = (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          const error = new Error("The operation was aborted");
          error.name = "AbortError";
          reject(error);
        });
      });

    await assert.rejects(
      fetchJson("https://example.com/api", {
        source: "remotive",
        timeoutMs: 20,
        fetchImpl,
      }),
      (error) => {
        assertCollectionError(error, "REQUEST_TIMEOUT");
        assert.match(error.message, /timed out after 20ms/);
        return true;
      },
    );
  });

  it("reports non-2xx responses with their status code", async () => {
    await assert.rejects(
      fetchJson("https://example.com/api", {
        source: "remotive",
        fetchImpl: async () =>
          new Response("unavailable", {
            status: 503,
            statusText: "Service Unavailable",
          }),
      }),
      (error) => {
        assertCollectionError(error, "HTTP_ERROR");
        assert.match(error.message, /HTTP 503 Service Unavailable/);
        return true;
      },
    );
  });

  it("reports network failures", async () => {
    await assert.rejects(
      fetchJson("https://example.com/api", {
        source: "remotive",
        fetchImpl: async () => {
          throw new Error("socket hang up");
        },
      }),
      (error) => {
        assertCollectionError(error, "REQUEST_FAILED");
        assert.match(error.message, /socket hang up/);
        return true;
      },
    );
  });

  it("reports invalid JSON responses", async () => {
    await assert.rejects(
      fetchJson("https://example.com/api", {
        source: "remotive",
        fetchImpl: async () => new Response("not-json", { status: 200 }),
      }),
      (error) => {
        assertCollectionError(error, "INVALID_RESPONSE");
        assert.match(error.message, /invalid JSON/);
        return true;
      },
    );
  });
});
