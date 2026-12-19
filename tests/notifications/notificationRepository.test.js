import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createNotificationRepository } from "../../src/notifications/notificationRepository.js";

const JOB_IDS = [
  "3f1c2a9e-7b4d-4c1a-9e2f-1234567890ab",
  "8c1f7c9e-2a10-4a43-8dd4-1234567890ab",
];

const validNotification = {
  jobIds: JOB_IDS,
  type: "JOB_DIGEST",
  channel: "EMAIL",
  email: "candidate@example.com",
  subject: "Your daily job recommendations",
  status: "SENT",
  sentAt: new Date("2026-12-20T09:30:00.000Z"),
};

function createMockPrisma(createImpl) {
  const calls = { create: [] };
  const client = {
    notification: {
      async create(args) {
        calls.create.push(args);
        if (createImpl) {
          return createImpl(args);
        }
        return {
          id: "4d65f8a1-4c3c-4c62-9e23-1234567890ab",
          jobId: null,
          ...args.data,
          createdAt: new Date("2026-12-20T09:31:00.000Z"),
        };
      },
    },
  };
  return { client, calls };
}

describe("notificationRepository", () => {
  it("persists notification fields with the existing Prisma client", async () => {
    const { client, calls } = createMockPrisma();
    const repository = createNotificationRepository(client);

    const result = await repository.createNotification(validNotification);

    assert.deepEqual(calls.create, [
      {
        data: {
          jobId: null,
          jobIds: JOB_IDS,
          type: "JOB_DIGEST",
          channel: "EMAIL",
          email: "candidate@example.com",
          subject: "Your daily job recommendations",
          status: "SENT",
          sentAt: validNotification.sentAt,
        },
      },
    ]);
    assert.equal(result.id, "4d65f8a1-4c3c-4c62-9e23-1234567890ab");
    assert.equal(result.jobId, null);
    assert.deepEqual(result.jobIds, JOB_IDS);
    assert.equal(result.type, "JOB_DIGEST");
    assert.equal(result.channel, "EMAIL");
    assert.equal(result.email, "candidate@example.com");
    assert.equal(result.subject, "Your daily job recommendations");
    assert.equal(result.status, "SENT");
    assert.deepEqual(result.sentAt, validNotification.sentAt);
  });

  it("supports an optional primary jobId without altering other fields", async () => {
    const { client, calls } = createMockPrisma();
    const repository = createNotificationRepository(client);
    const primaryJobId = JOB_IDS[0];

    await repository.createNotification({
      ...validNotification,
      jobId: primaryJobId,
    });

    assert.equal(calls.create[0].data.jobId, primaryJobId);
    assert.deepEqual(calls.create[0].data.jobIds, JOB_IDS);
  });

  it("propagates database errors for safe API handling", async () => {
    const dbError = Object.assign(new Error("insert failed"), {
      code: "P1001",
    });
    const { client } = createMockPrisma(async () => {
      throw dbError;
    });
    const repository = createNotificationRepository(client);

    await assert.rejects(
      repository.createNotification(validNotification),
      dbError,
    );
  });

  it("requires a Prisma client with a notification model", () => {
    assert.throws(
      () => createNotificationRepository({}),
      /notification model is required/,
    );
  });
});
