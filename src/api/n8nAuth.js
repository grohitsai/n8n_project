import { createHash, timingSafeEqual } from "node:crypto";

function digest(value) {
  return createHash("sha256").update(value, "utf8").digest();
}

function sendUnauthorized(res) {
  res.set("WWW-Authenticate", "Bearer");
  return res.status(401).json({
    success: false,
    error: {
      code: "UNAUTHORIZED",
      message: "Missing or invalid API key.",
    },
  });
}

export function createRequireN8nApiKey({
  getApiKey = () => process.env.N8N_API_KEY,
} = {}) {
  if (typeof getApiKey !== "function") {
    throw new TypeError("getApiKey must be a function.");
  }

  return function requireN8nApiKey(req, res, next) {
    const configuredKey = getApiKey();

    if (typeof configuredKey !== "string" || configuredKey.trim() === "") {
      return res.status(503).json({
        success: false,
        error: {
          code: "SERVER_CONFIGURATION_ERROR",
          message: "Discovery API authentication is not configured.",
        },
      });
    }

    const authorization = req.get("authorization");
    if (typeof authorization !== "string") {
      return sendUnauthorized(res);
    }

    const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
    if (!match) {
      return sendUnauthorized(res);
    }

    const providedDigest = digest(match[1]);
    const configuredDigest = digest(configuredKey.trim());

    if (!timingSafeEqual(providedDigest, configuredDigest)) {
      return sendUnauthorized(res);
    }

    return next();
  };
}
