import assert from "node:assert/strict";
import { once } from "node:events";
import { describe, it } from "node:test";
import { createApp } from "../../src/app.js";

const TEST_API_KEY = "unit-test-n8n-api-key";
const WRONG_API_KEY = "wrong-unit-test-n8n-api-key";
const INTERNAL_SECRET_MARKER = "internal-secret-marker-do-not-expose";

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

function makeSuccessResult() {
  return {
    collection: {
      collected: 2,
      errors: [],
    },
    persistence: {
      totalCollected: 2,
      inserted: 1,
      skippedAsDuplicates: 1,
      failed: 0,
      insertedJobs: [{ id: "job-db-1", title: "Backend Engineer" }],
      duplicates: [
        {
          index: 1,
          source: "remotive",
          externalId: "ext-2",
          applyUrl: "https://example.com/jobs/2",
          existingJobId: "job-db-existing",
        },
      ],
      failures: [],
    },
    matching: {
      totalReceived: 1,
      matched: 1,
      skippedAlreadyMatched: 0,
      failed: 0,
      results: [
        {
          jobId: "job-db-1",
          matchId: "match-1",
          score: 88,
          recommendation: "STRONG_MATCH",
          model: "openai/gpt-oss-120b",
        },
      ],
      failures: [],
    },
  };
}

const expectedSuccessSummary = {
  success: true,
  collection: {
    collected: 2,
    errorCount: 0,
  },
  persistence: {
    totalCollected: 2,
    inserted: 1,
    skippedAsDuplicates: 1,
    failed: 0,
  },
  matching: {
    totalReceived: 1,
    matched: 1,
    skippedAlreadyMatched: 0,
    failed: 0,
  },
  errors: [],
};

function postDiscovery(baseUrl, { authorization, body } = {}) {
  const headers = {};
  if (authorization !== undefined) {
    headers.Authorization = authorization;
  }
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  return fetch(`${baseUrl}/api/jobs/discover`, {
    method: "POST",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("POST /api/jobs/discover", () => {
  it("runs the pipeline and returns summaries for an authenticated request", async () => {
    const runCalls = [];
    const app = createApp({
      getApiKey: () => TEST_API_KEY,
      runDiscovery: async (options) => {
        runCalls.push(options);
        return makeSuccessResult();
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const response = await postDiscovery(baseUrl, {
        authorization: `Bearer ${TEST_API_KEY}`,
        body: { reevaluate: true },
      });

      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), expectedSuccessSummary);
    });

    assert.deepEqual(runCalls, [{ reevaluate: true }]);
  });

  it("accepts an empty body without forwarding arbitrary options", async () => {
    const runCalls = [];
    const app = createApp({
      getApiKey: () => TEST_API_KEY,
      runDiscovery: async (options) => {
        runCalls.push(options);
        return makeSuccessResult();
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const response = await postDiscovery(baseUrl, {
        authorization: `Bearer ${TEST_API_KEY}`,
      });

      assert.equal(response.status, 200);
      assert.equal((await response.json()).success, true);
    });

    assert.deepEqual(runCalls, [{ reevaluate: false }]);
  });

  it("rejects requests without an API key", async () => {
    let called = false;
    const app = createApp({
      getApiKey: () => TEST_API_KEY,
      runDiscovery: async () => {
        called = true;
        return makeSuccessResult();
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const response = await postDiscovery(baseUrl, { body: {} });

      assert.equal(response.status, 401);
      assert.equal(response.headers.get("www-authenticate"), "Bearer");
      assert.deepEqual(await response.json(), {
        success: false,
        error: {
          code: "UNAUTHORIZED",
          message: "Missing or invalid API key.",
        },
      });
    });

    assert.equal(called, false);
  });

  it("rejects invalid API keys and malformed authorization schemes", async () => {
    let called = false;
    const app = createApp({
      getApiKey: () => TEST_API_KEY,
      runDiscovery: async () => {
        called = true;
        return makeSuccessResult();
      },
    });

    await withTestServer(app, async (baseUrl) => {
      for (const authorization of [
        `Bearer ${WRONG_API_KEY}`,
        `Basic ${TEST_API_KEY}`,
        "Bearer",
      ]) {
        const response = await postDiscovery(baseUrl, {
          authorization,
          body: {},
        });
        const text = await response.text();

        assert.equal(response.status, 401);
        assert.equal(JSON.parse(text).error.code, "UNAUTHORIZED");
        assert.equal(text.includes(TEST_API_KEY), false);
        assert.equal(text.includes(WRONG_API_KEY), false);
      }
    });

    assert.equal(called, false);
  });

  it("fails safely when the server API key is not configured", async () => {
    let configuredKey;
    let called = false;
    const app = createApp({
      getApiKey: () => configuredKey,
      runDiscovery: async () => {
        called = true;
        return makeSuccessResult();
      },
    });

    await withTestServer(app, async (baseUrl) => {
      for (const missingKey of [undefined, "", "   "]) {
        configuredKey = missingKey;
        const response = await postDiscovery(baseUrl, {
          authorization: `Bearer ${TEST_API_KEY}`,
          body: {},
        });

        assert.equal(response.status, 503);
        assert.deepEqual(await response.json(), {
          success: false,
          error: {
            code: "SERVER_CONFIGURATION_ERROR",
            message: "Discovery API authentication is not configured.",
          },
        });
      }
    });

    assert.equal(called, false);
  });

  it("rejects invalid request bodies and unsupported options", async () => {
    let called = false;
    const app = createApp({
      getApiKey: () => TEST_API_KEY,
      runDiscovery: async () => {
        called = true;
        return makeSuccessResult();
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const invalidBodies = [
        { reevaluate: "yes" },
        { sources: ["remotive"] },
        { profile: { preferredRoles: ["Admin"] } },
        { timeoutMs: 100 },
      ];

      for (const body of invalidBodies) {
        const response = await postDiscovery(baseUrl, {
          authorization: `Bearer ${TEST_API_KEY}`,
          body,
        });
        const parsed = await response.json();

        assert.equal(response.status, 400);
        assert.equal(parsed.success, false);
        assert.equal(parsed.error.code, "INVALID_REQUEST");
        assert.ok(Array.isArray(parsed.errors));
        assert.ok(parsed.errors.length > 0);
      }

      const invalidTypeResponse = await postDiscovery(baseUrl, {
        authorization: `Bearer ${TEST_API_KEY}`,
        body: { reevaluate: "yes" },
      });
      const invalidTypeBody = await invalidTypeResponse.json();
      assert.equal(invalidTypeBody.errors[0].path, "reevaluate");
    });

    assert.equal(called, false);
  });

  it("handles malformed JSON safely", async () => {
    let called = false;
    const app = createApp({
      getApiKey: () => TEST_API_KEY,
      runDiscovery: async () => {
        called = true;
        return makeSuccessResult();
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/jobs/discover`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${TEST_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: "{",
      });
      const text = await response.text();

      assert.equal(response.status, 400);
      assert.equal(JSON.parse(text).error.code, "INVALID_JSON");
      assert.equal(text.includes("SyntaxError"), false);
      assert.equal(text.includes("stack"), false);
    });

    assert.equal(called, false);
  });

  it("reports partial pipeline failures separately by stage", async () => {
    const app = createApp({
      getApiKey: () => TEST_API_KEY,
      runDiscovery: async () => ({
        collection: {
          collected: 3,
          errors: [
            {
              source: "remotive",
              code: "HTTP_ERROR",
              message: "Request to remotive returned HTTP 503",
            },
          ],
        },
        persistence: {
          totalCollected: 3,
          inserted: 1,
          skippedAsDuplicates: 1,
          failed: 1,
          insertedJobs: [],
          duplicates: [],
          failures: [
            {
              index: 2,
              code: "P2000",
              message: "Insert failed",
              source: "remotive",
              externalId: "ext-3",
              applyUrl: "https://example.com/jobs/3",
            },
          ],
        },
        matching: {
          totalReceived: 1,
          matched: 0,
          skippedAlreadyMatched: 0,
          failed: 1,
          results: [],
          failures: [
            {
              index: 0,
              jobId: "job-db-1",
              code: "RATE_LIMIT",
              message: "Groq rate limit exceeded (HTTP 429).",
            },
          ],
        },
      }),
    });

    await withTestServer(app, async (baseUrl) => {
      const response = await postDiscovery(baseUrl, {
        authorization: `Bearer ${TEST_API_KEY}`,
        body: {},
      });

      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        success: false,
        collection: {
          collected: 3,
          errorCount: 1,
        },
        persistence: {
          totalCollected: 3,
          inserted: 1,
          skippedAsDuplicates: 1,
          failed: 1,
        },
        matching: {
          totalReceived: 1,
          matched: 0,
          skippedAlreadyMatched: 0,
          failed: 1,
        },
        errors: [
          {
            stage: "collection",
            source: "remotive",
            code: "HTTP_ERROR",
            message: "Request to remotive returned HTTP 503",
          },
          {
            stage: "persistence",
            index: 2,
            source: "remotive",
            externalId: "ext-3",
            applyUrl: "https://example.com/jobs/3",
            code: "P2000",
            message: "Insert failed",
          },
          {
            stage: "matching",
            index: 0,
            jobId: "job-db-1",
            code: "RATE_LIMIT",
            message: "Groq rate limit exceeded (HTTP 429).",
          },
        ],
      });
    });
  });

  it("sanitizes profile path details from matching pipeline errors", async () => {
    const app = createApp({
      getApiKey: () => TEST_API_KEY,
      runDiscovery: async () => ({
        collection: { collected: 0, errors: [] },
        persistence: {
          totalCollected: 0,
          inserted: 0,
          skippedAsDuplicates: 0,
          failed: 0,
          insertedJobs: [],
          duplicates: [],
          failures: [],
        },
        matching: {
          totalReceived: 0,
          matched: 0,
          skippedAlreadyMatched: 0,
          failed: 0,
          results: [],
          failures: [],
          error: {
            code: "PROFILE_NOT_FOUND",
            message: `User profile not found at C:\\secret\\${INTERNAL_SECRET_MARKER}`,
          },
        },
      }),
    });

    await withTestServer(app, async (baseUrl) => {
      const response = await postDiscovery(baseUrl, {
        authorization: `Bearer ${TEST_API_KEY}`,
        body: {},
      });
      const text = await response.text();
      const body = JSON.parse(text);

      assert.equal(response.status, 200);
      assert.equal(body.success, false);
      assert.deepEqual(body.errors, [
        {
          stage: "matching_pipeline",
          code: "PROFILE_NOT_FOUND",
          message: "User profile is not configured.",
        },
      ]);
      assert.equal(text.includes(INTERNAL_SECRET_MARKER), false);
      assert.equal(text.includes("C:\\\\secret"), false);
    });
  });

  it("returns a safe error on unexpected failures and recovers for later runs", async () => {
    let attempts = 0;
    const app = createApp({
      getApiKey: () => TEST_API_KEY,
      runDiscovery: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error(
            `${INTERNAL_SECRET_MARKER}\n    at internalHandler (C:\\secret\\file.js:1:1)`,
          );
        }
        return makeSuccessResult();
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const failedResponse = await postDiscovery(baseUrl, {
        authorization: `Bearer ${TEST_API_KEY}`,
        body: {},
      });
      const failedText = await failedResponse.text();

      assert.equal(failedResponse.status, 500);
      assert.deepEqual(JSON.parse(failedText), {
        success: false,
        error: {
          code: "INTERNAL_ERROR",
          message: "Job discovery failed unexpectedly.",
        },
        collection: {
          collected: 0,
          errorCount: 0,
        },
        persistence: {
          totalCollected: 0,
          inserted: 0,
          skippedAsDuplicates: 0,
          failed: 0,
        },
        matching: {
          totalReceived: 0,
          matched: 0,
          skippedAlreadyMatched: 0,
          failed: 0,
        },
        errors: [
          {
            stage: "discovery",
            code: "UNEXPECTED_ERROR",
            message: "Job discovery failed unexpectedly.",
          },
        ],
      });
      assert.equal(failedText.includes(INTERNAL_SECRET_MARKER), false);
      assert.equal(failedText.includes("internalHandler"), false);
      assert.equal(failedText.includes("stack"), false);

      const recoveredResponse = await postDiscovery(baseUrl, {
        authorization: `Bearer ${TEST_API_KEY}`,
        body: {},
      });

      assert.equal(recoveredResponse.status, 200);
      assert.deepEqual(await recoveredResponse.json(), expectedSuccessSummary);
    });

    assert.equal(attempts, 2);
  });

  it("prevents concurrent discovery runs and resets the guard afterward", async () => {
    let releaseFirst;
    const firstGate = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    let signalFirstStarted;
    const firstStarted = new Promise((resolve) => {
      signalFirstStarted = resolve;
    });
    let calls = 0;

    const app = createApp({
      getApiKey: () => TEST_API_KEY,
      runDiscovery: async () => {
        calls += 1;
        if (calls === 1) {
          signalFirstStarted();
          await firstGate;
        }
        return makeSuccessResult();
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const firstPromise = postDiscovery(baseUrl, {
        authorization: `Bearer ${TEST_API_KEY}`,
        body: {},
      });

      let secondResponse;
      let secondBody;
      try {
        await firstStarted;
        secondResponse = await postDiscovery(baseUrl, {
          authorization: `Bearer ${TEST_API_KEY}`,
          body: {},
        });
        secondBody = await secondResponse.json();
      } finally {
        releaseFirst();
      }

      const firstResponse = await firstPromise;
      assert.equal(firstResponse.status, 200);
      assert.equal((await firstResponse.json()).success, true);
      assert.equal(secondResponse.status, 409);
      assert.deepEqual(secondBody, {
        success: false,
        error: {
          code: "DISCOVERY_IN_PROGRESS",
          message: "A job discovery run is already in progress.",
        },
      });

      const thirdResponse = await postDiscovery(baseUrl, {
        authorization: `Bearer ${TEST_API_KEY}`,
        body: {},
      });
      assert.equal(thirdResponse.status, 200);
      assert.equal((await thirdResponse.json()).success, true);
    });

    assert.equal(calls, 2);
  });
});

describe("GET /api/health", () => {
  it("remains public and unchanged", async () => {
    let called = false;
    const app = createApp({
      getApiKey: () => undefined,
      runDiscovery: async () => {
        called = true;
        return makeSuccessResult();
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/health`);

      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        success: true,
        message: "Job Discovery API is running!",
      });
    });

    assert.equal(called, false);
  });
});
