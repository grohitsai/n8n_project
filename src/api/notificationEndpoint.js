import { z } from "zod";
import { defaultNotificationService } from "../notifications/notificationService.js";
import {
  createErrorResponse,
  formatValidationIssues,
} from "./apiResponses.js";

export const NOTIFICATION_STATUSES = Object.freeze(["SENT"]);

const jobIdSchema = z.string().uuid();

export const notificationRequestSchema = z
  .object({
    type: z.string().trim().min(1).max(100).default("JOB_DIGEST"),
    channel: z.string().trim().min(1).max(50).default("EMAIL"),
    email: z
      .string()
      .trim()
      .min(1)
      .max(254)
      .pipe(z.email()),
    subject: z.string().trim().min(1).max(500),
    status: z.enum(NOTIFICATION_STATUSES).default("SENT"),
    sentAt: z
      .string()
      .trim()
      .pipe(z.iso.datetime({ offset: true }))
      .transform((value) => new Date(value)),
    jobIds: z
      .array(jobIdSchema)
      .min(1)
      .max(100)
      .refine((ids) => new Set(ids).size === ids.length, {
        message: "jobIds must not contain duplicates",
      }),
  })
  .strict();

function serializeNotification(notification) {
  return {
    id: notification.id,
    jobId: notification.jobId ?? null,
    jobIds: Array.isArray(notification.jobIds) ? notification.jobIds : [],
    type: notification.type,
    channel: notification.channel,
    email: notification.email,
    subject: notification.subject ?? null,
    status: notification.status,
    sentAt: notification.sentAt ?? null,
    createdAt: notification.createdAt ?? null,
  };
}

export function createNotificationHandler({
  notificationService = defaultNotificationService,
} = {}) {
  if (
    !notificationService ||
    typeof notificationService.recordNotification !== "function"
  ) {
    throw new TypeError(
      "A notification service with recordNotification() is required.",
    );
  }

  return async function handleNotification(req, res) {
    const body = req.body === undefined ? undefined : req.body;
    const validation = notificationRequestSchema.safeParse(body);

    if (!validation.success) {
      res.status(400).json(
        createErrorResponse(
          "INVALID_REQUEST",
          "Invalid notification request body.",
          formatValidationIssues(validation.error),
        ),
      );
      return;
    }

    try {
      const result = await notificationService.recordNotification(
        validation.data,
      );

      if (
        result?.status !== "created" ||
        !result.notification ||
        typeof result.notification.id !== "string" ||
        result.notification.id.trim() === ""
      ) {
        throw new Error("Unexpected notification persistence result.");
      }

      res.status(201).json({
        success: true,
        notification: serializeNotification(result.notification),
      });
    } catch {
      res.status(500).json(
        createErrorResponse(
          "INTERNAL_ERROR",
          "Unable to record notification.",
        ),
      );
    }
  };
}
