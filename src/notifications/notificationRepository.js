import prisma from "../config/database.js";

export function createNotificationRepository(prismaClient = prisma) {
  if (!prismaClient?.notification) {
    throw new TypeError(
      "A Prisma client with a notification model is required.",
    );
  }

  return Object.freeze({
    async createNotification(notification) {
      return prismaClient.notification.create({
        data: {
          jobId: notification.jobId ?? null,
          jobIds: notification.jobIds,
          type: notification.type,
          channel: notification.channel,
          email: notification.email,
          subject: notification.subject,
          status: notification.status,
          sentAt: notification.sentAt,
        },
      });
    },
  });
}

export const defaultNotificationRepository = createNotificationRepository(
  prisma,
);

export default defaultNotificationRepository;
