import express from "express";
import { createJobCollectionHandler } from "./api/jobCollectionEndpoint.js";
import { createJobDiscoveryHandler } from "./api/jobDiscoveryEndpoint.js";
import { createJobMatchHandler } from "./api/jobMatchEndpoint.js";
import { createRequireN8nApiKey } from "./api/n8nAuth.js";
import { createNotificationHandler } from "./api/notificationEndpoint.js";
import { createProfileHandler } from "./api/profileEndpoint.js";

function handleExpressError(error, req, res, next) {
  if (res.headersSent) {
    next(error);
    return;
  }

  const status = Number(error?.status ?? error?.statusCode);

  if (
    error?.type === "entity.parse.failed" ||
    (status === 400 && error instanceof SyntaxError)
  ) {
    res.status(400).json({
      success: false,
      error: {
        code: "INVALID_JSON",
        message: "Request body must contain valid JSON.",
      },
    });
    return;
  }

  if (error?.type === "entity.too.large" || status === 413) {
    res.status(413).json({
      success: false,
      error: {
        code: "PAYLOAD_TOO_LARGE",
        message: "Request body is too large.",
      },
    });
    return;
  }

  res.status(500).json({
    success: false,
    error: {
      code: "INTERNAL_ERROR",
      message: "An unexpected error occurred.",
    },
  });
}

export function createApp({
  runDiscovery,
  runCollection,
  loadProfile,
  matchService,
  notificationService,
  getApiKey,
  logger,
} = {}) {
  const app = express();

  app.disable("x-powered-by");
  app.use(express.json());

  app.get("/api/health", (req, res) => {
    res.status(200).json({
      success: true,
      message: "Job Discovery API is running!",
    });
  });

  const requireN8nApiKey = createRequireN8nApiKey({ getApiKey });
  const handleJobDiscovery = createJobDiscoveryHandler({ runDiscovery });
  const handleJobCollection = createJobCollectionHandler({ runCollection });
  const handleProfile = createProfileHandler({ loadProfile });
  const handleJobMatch = createJobMatchHandler({ matchService, logger });
  const handleNotification = createNotificationHandler({ notificationService });

  app.post("/api/jobs/discover", requireN8nApiKey, handleJobDiscovery);
  app.post("/api/jobs/collect", requireN8nApiKey, handleJobCollection);
  app.get("/api/profile", requireN8nApiKey, handleProfile);
  app.post("/api/jobs/:id/match", requireN8nApiKey, handleJobMatch);
  app.post("/api/notifications", requireN8nApiKey, handleNotification);

  app.use((req, res) => {
    res.status(404).json({
      success: false,
      error: {
        code: "NOT_FOUND",
        message: "Route not found.",
      },
    });
  });

  app.use(handleExpressError);

  return app;
}

const app = createApp();

export default app;
