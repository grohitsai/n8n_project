import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_GROQ_MODEL,
  GROQ_CHAT_COMPLETIONS_URL,
  GroqError,
  createGroqClient,
} from "../../src/groq/groqClient.js";

const TEST_API_KEY = "test-secret-key-do-not-use";

function successResponse(content = '{"ok":true}') {
  return new Response(
    JSON.stringify({
      id: "chatcmpl-test",
      model: "openai/gpt-oss-120b",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content },
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    }),
    {
      status: 200,
      headers: { "Content-Type": "application/json" },
    },
  );
}

function chatRequest(overrides = {}) {
  return {
    messages: [{ role: "user", content: "Evaluate this job" }],
    schemaName: "job_match_result",
    schema: {
      type: "object",
      properties: { score: { type: "integer" } },
      required: ["score"],
      additionalProperties: false,
    },
    ...overrides,
  };
}

describe("groqClient", () => {
  it("uses a verified default model and sends a structured chat completion", async () => {
    assert.equal(DEFAULT_GROQ_MODEL, "openai/gpt-oss-120b");

    let capturedUrl;
    let capturedOptions;
    const client = createGroqClient({
      apiKey: TEST_API_KEY,
      model: "openai/gpt-oss-20b",
      timeoutMs: 1000,
      maxRetries: 0,
      fetchImpl: async (url, options) => {
        capturedUrl = url;
        capturedOptions = options;
        return successResponse('{"score":85}');
      },
    });

    const response = await client.chatJson(chatRequest());

    assert.equal(capturedUrl, GROQ_CHAT_COMPLETIONS_URL);
    assert.equal(capturedOptions.method, "POST");
    assert.equal(
      capturedOptions.headers.Authorization,
      `Bearer ${TEST_API_KEY}`,
    );
    assert.equal(capturedOptions.headers["Content-Type"], "application/json");
    assert.ok(capturedOptions.signal instanceof AbortSignal);

    const body = JSON.parse(capturedOptions.body);
    assert.equal(body.model, "openai/gpt-oss-20b");
    assert.equal(body.temperature, 0);
    assert.deepEqual(body.response_format, {
      type: "json_schema",
      json_schema: {
        name: "job_match_result",
        strict: true,
        schema: chatRequest().schema,
      },
    });
    assert.deepEqual(response, {
      content: '{"score":85}',
      model: "openai/gpt-oss-120b",
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    });
  });

  it("fails clearly when GROQ_API_KEY is missing", () => {
    assert.throws(
      () => createGroqClient({ apiKey: "", fetchImpl: async () => null }),
      (error) => {
        assert.ok(error instanceof GroqError);
        assert.equal(error.code, "MISSING_API_KEY");
        return true;
      },
    );
  });

  it("handles invalid API key responses without retrying or leaking the key", async () => {
    let calls = 0;
    const client = createGroqClient({
      apiKey: TEST_API_KEY,
      maxRetries: 2,
      retryDelayMs: 0,
      fetchImpl: async () => {
        calls += 1;
        return new Response(
          JSON.stringify({ error: { message: "Invalid API Key" } }),
          { status: 401, headers: { "Content-Type": "application/json" } },
        );
      },
    });

    await assert.rejects(client.chatJson(chatRequest()), (error) => {
      assert.ok(error instanceof GroqError);
      assert.equal(error.code, "AUTHENTICATION_ERROR");
      assert.equal(error.status, 401);
      assert.match(error.message, /GROQ_API_KEY/);
      assert.equal(error.message.includes(TEST_API_KEY), false);
      return true;
    });
    assert.equal(calls, 1);
  });

  it("reports rate limits and retries within the configured bound", async () => {
    let calls = 0;
    const client = createGroqClient({
      apiKey: TEST_API_KEY,
      maxRetries: 1,
      retryDelayMs: 0,
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) {
          return new Response(
            JSON.stringify({ error: { message: "Rate limit reached" } }),
            {
              status: 429,
              headers: {
                "Content-Type": "application/json",
                "Retry-After": "0",
              },
            },
          );
        }
        return successResponse();
      },
    });

    const response = await client.chatJson(chatRequest());

    assert.equal(response.content, '{"ok":true}');
    assert.equal(calls, 2);
  });

  it("fails with RATE_LIMIT after retries are exhausted", async () => {
    let calls = 0;
    const client = createGroqClient({
      apiKey: TEST_API_KEY,
      maxRetries: 1,
      retryDelayMs: 0,
      fetchImpl: async () => {
        calls += 1;
        return new Response(
          JSON.stringify({ error: { message: "Rate limit reached" } }),
          { status: 429, headers: { "Content-Type": "application/json" } },
        );
      },
    });

    await assert.rejects(client.chatJson(chatRequest()), (error) => {
      assert.equal(error.code, "RATE_LIMIT");
      assert.equal(error.status, 429);
      return true;
    });
    assert.equal(calls, 2);
  });

  it("handles server errors with bounded retries", async () => {
    let calls = 0;
    const client = createGroqClient({
      apiKey: TEST_API_KEY,
      maxRetries: 1,
      retryDelayMs: 0,
      fetchImpl: async () => {
        calls += 1;
        return new Response("upstream unavailable", { status: 503 });
      },
    });

    await assert.rejects(client.chatJson(chatRequest()), (error) => {
      assert.equal(error.code, "SERVER_ERROR");
      assert.equal(error.status, 503);
      return true;
    });
    assert.equal(calls, 2);
  });

  it("handles request timeouts without retrying", async () => {
    let calls = 0;
    const client = createGroqClient({
      apiKey: TEST_API_KEY,
      timeoutMs: 20,
      maxRetries: 2,
      retryDelayMs: 0,
      fetchImpl: async (_url, { signal }) => {
        calls += 1;
        return new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => {
            const error = new Error("aborted");
            error.name = "AbortError";
            reject(error);
          });
        });
      },
    });

    await assert.rejects(client.chatJson(chatRequest()), (error) => {
      assert.equal(error.code, "TIMEOUT");
      assert.match(error.message, /timed out after 20ms/);
      return true;
    });
    assert.equal(calls, 1);
  });

  it("handles network failures", async () => {
    let calls = 0;
    const client = createGroqClient({
      apiKey: TEST_API_KEY,
      maxRetries: 0,
      fetchImpl: async () => {
        calls += 1;
        throw new Error("network unreachable");
      },
    });

    await assert.rejects(client.chatJson(chatRequest()), (error) => {
      assert.equal(error.code, "NETWORK_ERROR");
      assert.match(error.message, /network unreachable/);
      return true;
    });
    assert.equal(calls, 1);
  });

  it("handles invalid JSON response bodies and missing content", async () => {
    const invalidJsonClient = createGroqClient({
      apiKey: TEST_API_KEY,
      maxRetries: 0,
      fetchImpl: async () =>
        new Response("not-json", {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    });

    await assert.rejects(
      invalidJsonClient.chatJson(chatRequest()),
      (error) => {
        assert.equal(error.code, "INVALID_RESPONSE");
        return true;
      },
    );

    const missingContentClient = createGroqClient({
      apiKey: TEST_API_KEY,
      maxRetries: 0,
      fetchImpl: async () =>
        new Response(JSON.stringify({ choices: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    });

    await assert.rejects(
      missingContentClient.chatJson(chatRequest()),
      (error) => {
        assert.equal(error.code, "INVALID_RESPONSE");
        return true;
      },
    );
  });
});
