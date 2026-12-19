import assert from "node:assert/strict";
import { once } from "node:events";
import { describe, it } from "node:test";
import { createApp } from "../../src/app.js";
import { createNotificationService } from "../../src/notifications/notificationService.js";

const TEST_API_KEY = "unit-test-n8n-api-key";
const WRONG_API_KEY = "wrong-unit-test-n8n-api-key";
const INTERNAL_SECRET_MARKER = "internal-secret-marker-do-not-expose";
const JOB_IDS = [
  "3f1c2a9e-7b4d-4c1a-9e2f-1234567890ab",
  "8c1f7c9e-2a10-4a43-8dd4-1234567890ab",
];
const RECIPIENT_EMAIL = "candidate@example.com";
const SUBJECT = "Your daily job recommendations";
const SENT_AT = "2026-12-20T09:30:00.000Z";

const validPayload = {
  type: "JOB_DIGEST",
  channel: "EMAIL",
  email: RECIPIENT_EMAIL,
  subject: SUBJECT,
  status: "SENT",
  sentAt: SENT_AT,
  jobIds: JOB_IDS,
};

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

function createTestApp(overrides = {}) {
  return createApp({
    getApiKey: () => TEST_API_KEY,
    ...overrides,
  });
}

async function postNotification(baseUrl, { authorization, body } = {}) {
  const headers = {};
  if (authorization !== undefined) {
    headers.Authorization = authorization;
  }
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(`${baseUrl}/api/notifications`, {
    method: "POST",
    headers,
    body:
      body === undefined || typeof body === "string"
        ? body
        : JSON.stringify(body),
  });
  const text = await response.text();

  return {
    response,
    text,
    body: text === "" ? null : JSON.parse(text),
  };
}

function createMockNotificationRepository(createImpl) {
  const calls = [];
  const repository = {
    calls,
    async createNotification(notification) {
      calls.push(notification);
      if (createImpl) {
        return createImpl(notification);
      }
      return {
        id: "4d65f8a1-4c3c-4c62-9e23-1234567890ab",
        jobId: null,
        jobIds: notification.jobIds,
        type: notification.type,
        channel: notification.channel,
        email: notification.email,
        subject: notification.subject,
        status: notification.status,
        sentAt: notification.sentAt,
        createdAt: new Date("2026-12-20T09:31:00.000Z"),
      };
    },
  };
  return repository;
}

describe("POST /api/notifications", () => {
  it("records a sent notification digest and returns the created record", async () => {
    const repository = createMockNotificationRepository();
    const app = createTestApp({
      notificationService: createNotificationService({ repository }),
    });

    await withTestServer(app, async (baseUrl) => {
      const { response, body } = await postNotification(baseUrl, {
        authorization: `Bearer ${TEST_API_KEY}`,
        body: validPayload,
      });

      assert.equal(response.status, 201);
      assert.deepEqual(body, {
        success: true,
        notification: {
          id: "4d65f8a1-4c3c-4c62-9e23-1234567890ab",
          jobId: null,
          jobIds: JOB_IDS,
          type: "JOB_DIGEST",
          channel: "EMAIL",
          email: RECIPIENT_EMAIL,
          subject: SUBJECT,
          status: "SENT",
          sentAt: SENT_AT,
          createdAt: "2026-12-20T09:31:00.000Z",
        },
      });
    });

    assert.equal(repository.calls.length, 1);
    assert.deepEqual(repository.calls[0], {
      type: "JOB_DIGEST",
      channel: "EMAIL",
      email: RECIPIENT_EMAIL,
      subject: SUBJECT,
      status: "SENT",
      sentAt: new Date(SENT_AT),
      jobIds: JOB_IDS,
    });
    assert.ok(repository.calls[0].sentAt instanceof Date);
  });

  it("applies defaults for optional notification metadata", async () => {
    const repository = createMockNotificationRepository();
    const app = createTestApp({
      notificationService: createNotificationService({ repository }),
    });

    await withTestServer(app, async (baseUrl) => {
      const { response, body } = await postNotification(baseUrl, {
        authorization: `Bearer ${TEST_API_KEY}`,
        body: {
          email: RECIPIENT_EMAIL,
          subject: SUBJECT,
          sentAt: SENT_AT,
          jobIds: JOB_IDS,
        },
      });

      assert.equal(response.status, 201);
      assert.equal(body.success, true);
      assert.equal(body.notification.type, "JOB_DIGEST");
      assert.equal(body.notification.channel, "EMAIL");
      assert.equal(body.notification.status, "SENT");
    });

    assert.equal(repository.calls.length, 1);
    assert.equal(repository.calls[0].type, "JOB_DIGEST");
    assert.equal(repository.calls[0].channel, "EMAIL");
    assert.equal(repository.calls[0].status, "SENT");
  });

  it("rejects invalid payloads with HTTP 400 without persisting", async () => {
    const repository = createMockNotificationRepository();
    const app = createTestApp({
      notificationService: createNotificationService({ repository }),
    });

    const invalidPayloads = [
      undefined,
      {},
      { ...validPayload, email: "not-an-email" },
      { ...validPayload, email: "" },
      { ...validPayload, subject: " " },
      { ...validPayload, subject: "x".repeat(501) },
      { ...validPayload, sentAt: "not-a-date" },
      { ...validPayload, sentAt: "2026-12-20" },
      { ...validPayload, status: "FAILED" },
      { ...validPayload, type: "" },
      { ...validPayload, channel: "" },
      { ...validPayload, jobIds: [] },
      { ...validPayload, jobIds: ["not-a-uuid"] },
      { ...validPayload, jobIds: [JOB_IDS[0], JOB_IDS[0]] },
      { ...validPayload, metadata: { provider: "gmail" } },
    ];

    await withTestServer(app, async (baseUrl) => {
      for (const payload of invalidPayloads) {
        const { response, body } = await postNotification(baseUrl, {
          authorization: `Bearer ${TEST_API_KEY}`,
          body: payload,
        });

        assert.equal(response.status, 400);
        assert.equal(body.success, false);
        assert.equal(body.error.code, "INVALID_REQUEST");
        assert.ok(Array.isArray(body.errors));
        assert.ok(body.errors.length > 0);
      }
    });

    assert.equal(repository.calls.length, 0);
  });

  it("handles malformed JSON safely", async () => {
    const repository = createMockNotificationRepository();
    const app = createTestApp({
      notificationService: createNotificationService({ repository }),
    });

    await withTestServer(app, async (baseUrl) => {
      const { response, text, body } = await postNotification(baseUrl, {
        authorization: `Bearer ${TEST_API_KEY}`,
        body: "{",
      });

      assert.equal(response.status, 400);
      assert.equal(body.error.code, "INVALID_JSON");
      assert.equal(text.includes("SyntaxError"), false);
      assert.equal(text.includes("stack"), false);
    });

    assert.equal(repository.calls.length, 0);
  });

  it("rejects missing authentication", async () => {
    const repository = createMockNotificationRepository();
    const app = createTestApp({
      notificationService: createNotificationService({ repository }),
    });

    await withTestServer(app, async (baseUrl) => {
      const { response, body } = await postNotification(baseUrl, {
        body: validPayload,
      });

      assert.equal(response.status, 401);
      assert.equal(response.headers.get("www-authenticate"), "Bearer");
      assert.deepEqual(body, {
        success: false,
        error: {
          code: "UNAUTHORIZED",
          message: "Missing or invalid API key.",
        },
      });
    });

    assert.equal(repository.calls.length, 0);
  });

  it("rejects invalid authentication without exposing keys", async () => {
    const repository = createMockNotificationRepository();
    const app = createTestApp({
      notificationService: createNotificationService({ repository }),
    });

    await withTestServer(app, async (baseUrl) => {
      for (const authorization of [
        `Bearer ${WRONG_API_KEY}`,
        `Basic ${TEST_API_KEY}`,
        "Bearer",
      ]) {
        const { response, text, body } = await postNotification(baseUrl, {
          authorization,
          body: validPayload,
        });

        assert.equal(response.status, 401);
        assert.equal(body.error.code, "UNAUTHORIZED");
        assert.equal(text.includes(TEST_API_KEY), false);
        assert.equal(text.includes(WRONG_API_KEY), false);
      }
    });

    assert.equal(repository.calls.length, 0);
  });

  it("fails safely when authentication is not configured", async () => {
    const repository = createMockNotificationRepository();
    const app = createTestApp({
      getApiKey: () => undefined,
      notificationService: createNotificationService({ repository }),
    });

    await withTestServer(app, async (baseUrl) => {
      const { response, body } = await postNotification(baseUrl, {
        authorization: `Bearer ${TEST_API_KEY}`,
        body: validPayload,
      });

      assert.equal(response.status, 503);
      assert.equal(body.success, false);
      assert.equal(body.error.code, "SERVER_CONFIGURATION_ERROR");
    });

    assert.equal(repository.calls.length, 0);
  });

  it("returns a safe error when persistence fails", async () => {
    const repository = createMockNotificationRepository(async () => {
      throw Object.assign(
        new Error(`${INTERNAL_SECRET_MARKER}\n at db.js:12:3`),
        { code: "P1001" },
      );
    });
    const app = createTestApp({
      notificationService: createNotificationService({ repository }),
    });

    await withTestServer(app, async (baseUrl) => {
      const { response, text, body } = await postNotification(baseUrl, {
        authorization: `Bearer ${TEST_API_KEY}`,
        body: validPayload,
      });

      assert.equal(response.status, 500);
      assert.deepEqual(body, {
        success: false,
        error: {
          code: "INTERNAL_ERROR",
          message: "Unable to record notification.",
        },
      });
      assert.equal(text.includes(INTERNAL_SECRET_MARKER), false);
      assert.equal(text.includes("db.js"), false);
      assert.equal(text.includes("P1001"), false);
    });

    assert.equal(repository.calls.length, 1);
  });
});
