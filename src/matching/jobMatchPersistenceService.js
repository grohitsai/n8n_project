const FOREIGN_KEY_CONSTRAINT_ERROR_CODE = "P2003";
const DEFAULT_MAX_UPSERT_ATTEMPTS = 3;
const DEFAULT_UPSERT_RETRY_DELAY_MS = 100;

const RETRYABLE_ERROR_CODES = new Set([
  "P1001",
  "P1002",
  "P1008",
  "P1017",
  "P2002",
  "P2024",
  "P2025",
  "P2034",
  "08000",
  "08001",
  "08003",
  "08004",
  "08006",
  "08007",
  "08P01",
  "40001",
  "40P01",
  "57P01",
  "57P02",
  "57P03",
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EPIPE",
  "ETIMEDOUT",
]);

const RETRYABLE_DRIVER_KINDS = new Set([
  "ConnectionClosed",
  "DatabaseNotReachable",
  "SocketTimeout",
  "TransactionWriteConflict",
]);

const RETRYABLE_MESSAGE_PATTERNS = [
  "can't reach database server",
  "client has encountered a connection error and is not queryable",
  "connection closed",
  "connection terminated unexpectedly",
  "server has closed the connection",
  "terminating connection due to administrator command",
];

function defaultSleep(delayMs) {
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

function collectErrorDetails(error, details, seen, depth = 0) {
  if (
    !error ||
    typeof error !== "object" ||
    seen.has(error) ||
    depth > 5
  ) {
    return;
  }

  seen.add(error);

  if (typeof error.code === "string") {
    details.codes.push(error.code);
  }
  if (typeof error.kind === "string") {
    details.kinds.push(error.kind);
  }
  if (typeof error.message === "string") {
    details.messages.push(error.message.toLowerCase());
  }

  collectErrorDetails(error.cause, details, seen, depth + 1);
  collectErrorDetails(error.meta?.driverAdapterError, details, seen, depth + 1);
  collectErrorDetails(error.meta?.cause, details, seen, depth + 1);
}

export function isRetryableMatchPersistenceError(error) {
  const details = { codes: [], kinds: [], messages: [] };
  collectErrorDetails(error, details, new Set());

  if (details.codes.some((code) => RETRYABLE_ERROR_CODES.has(code))) {
    return true;
  }
  if (details.kinds.some((kind) => RETRYABLE_DRIVER_KINDS.has(kind))) {
    return true;
  }
  return details.messages.some((message) =>
    RETRYABLE_MESSAGE_PATTERNS.some((pattern) => message.includes(pattern)),
  );
}

function normalizeMaxAttempts(value) {
  return Number.isInteger(value) && value > 0
    ? value
    : DEFAULT_MAX_UPSERT_ATTEMPTS;
}

function normalizeRetryDelayMs(value) {
  return Number.isInteger(value) && value >= 0
    ? value
    : DEFAULT_UPSERT_RETRY_DELAY_MS;
}

async function resolveJobRepository(jobRepository) {
  if (jobRepository) {
    return jobRepository;
  }

  const { default: defaultJobRepository } = await import(
    "../jobs/jobRepository.js"
  );
  return defaultJobRepository;
}

async function resolveMatchRepository(matchRepository) {
  if (matchRepository) {
    return matchRepository;
  }

  const { default: defaultJobMatchRepository } = await import(
    "./jobMatchRepository.js"
  );
  return defaultJobMatchRepository;
}

export function createJobMatchPersistenceService({
  jobRepository,
  matchRepository,
  maxUpsertAttempts = DEFAULT_MAX_UPSERT_ATTEMPTS,
  upsertRetryDelayMs = DEFAULT_UPSERT_RETRY_DELAY_MS,
  sleep = defaultSleep,
} = {}) {
  const attempts = normalizeMaxAttempts(maxUpsertAttempts);
  const retryDelayMs = normalizeRetryDelayMs(upsertRetryDelayMs);
  const wait = typeof sleep === "function" ? sleep : defaultSleep;

  return Object.freeze({
    async saveMatch(jobId, match) {
      if (typeof jobId !== "string" || jobId.trim() === "") {
        throw new TypeError("jobId must be a non-empty string.");
      }

      const jobRepositoryImpl = await resolveJobRepository(jobRepository);
      const matchRepositoryImpl = await resolveMatchRepository(matchRepository);

      if (typeof jobRepositoryImpl?.findJobById !== "function") {
        throw new TypeError(
          "A job repository with findJobById() is required.",
        );
      }
      if (typeof matchRepositoryImpl?.upsertMatch !== "function") {
        throw new TypeError(
          "A match repository with upsertMatch() is required.",
        );
      }

      const job = await jobRepositoryImpl.findJobById(jobId);
      if (!job) {
        return { status: "job_not_found", jobId };
      }

      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
          const storedMatch = await matchRepositoryImpl.upsertMatch(
            jobId,
            match,
          );
          return { status: "stored", jobId, match: storedMatch };
        } catch (error) {
          if (error?.code === FOREIGN_KEY_CONSTRAINT_ERROR_CODE) {
            return { status: "job_not_found", jobId };
          }

          if (
            attempt >= attempts ||
            !isRetryableMatchPersistenceError(error)
          ) {
            throw error;
          }

          if (retryDelayMs > 0) {
            await wait(retryDelayMs * attempt);
          }
        }
      }

      throw new Error("Match upsert retry loop exited unexpectedly.");
    },
  });
}

export const defaultJobMatchPersistenceService =
  createJobMatchPersistenceService();

export function saveJobMatch(jobId, match) {
  return defaultJobMatchPersistenceService.saveMatch(jobId, match);
}
