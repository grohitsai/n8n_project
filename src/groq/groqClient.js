import "dotenv/config";

export const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";
export const GROQ_CHAT_COMPLETIONS_URL =
  "https://api.groq.com/openai/v1/chat/completions";

export class GroqError extends Error {
  constructor(
    message,
    { code = "GROQ_ERROR", status = null, retryable = false, cause } = {},
  ) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "GroqError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAbortError(error, signal) {
  return (
    signal.aborted ||
    error?.name === "AbortError" ||
    error?.name === "TimeoutError"
  );
}

function getRetryDelayMs(response, attempt, retryDelayMs) {
  const retryAfter = response?.headers?.get?.("retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(seconds * 1000, 10_000);
    }
  }
  return Math.min(retryDelayMs * 2 ** attempt, 10_000);
}

async function readErrorMessage(response) {
  try {
    const body = await response.json();
    const message = body?.error?.message;
    return typeof message === "string" && message.trim() !== ""
      ? message.trim().slice(0, 300)
      : null;
  } catch {
    return null;
  }
}

export function createGroqClient({
  apiKey = process.env.GROQ_API_KEY,
  model = process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL,
  endpoint = GROQ_CHAT_COMPLETIONS_URL,
  fetchImpl = globalThis.fetch,
  timeoutMs = 30_000,
  maxRetries = 2,
  retryDelayMs = 1_000,
} = {}) {
  if (typeof apiKey !== "string" || apiKey.trim() === "") {
    throw new GroqError("GROQ_API_KEY is not configured.", {
      code: "MISSING_API_KEY",
    });
  }
  if (typeof model !== "string" || model.trim() === "") {
    throw new GroqError("GROQ_MODEL must be a non-empty model ID.", {
      code: "INVALID_CONFIG",
    });
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new GroqError("timeoutMs must be a positive integer.", {
      code: "INVALID_CONFIG",
    });
  }
  if (!Number.isInteger(maxRetries) || maxRetries < 0) {
    throw new GroqError("maxRetries must be a non-negative integer.", {
      code: "INVALID_CONFIG",
    });
  }
  if (typeof fetchImpl !== "function") {
    throw new GroqError("A fetch implementation is required.", {
      code: "INVALID_CONFIG",
    });
  }

  const resolvedApiKey = apiKey.trim();
  const configuredModel = model.trim();

  return Object.freeze({
    model: configuredModel,

    async chatJson({
      messages,
      schemaName = "response",
      schema,
      temperature = 0,
    } = {}) {
      if (!Array.isArray(messages) || messages.length === 0) {
        throw new GroqError("messages must be a non-empty array.", {
          code: "INVALID_OPTIONS",
        });
      }
      if (!schema || typeof schema !== "object") {
        throw new GroqError("A JSON schema is required for structured output.", {
          code: "INVALID_OPTIONS",
        });
      }
      if (
        typeof schemaName !== "string" ||
        !/^[a-zA-Z0-9_-]{1,64}$/.test(schemaName)
      ) {
        throw new GroqError(
          "schemaName must use 1-64 letters, numbers, underscores, or dashes.",
          { code: "INVALID_OPTIONS" },
        );
      }

      const requestBody = {
        model: configuredModel,
        messages,
        temperature,
        response_format: {
          type: "json_schema",
          json_schema: {
            name: schemaName,
            strict: true,
            schema,
          },
        },
      };

      let lastError = null;

      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
        let response;

        try {
          try {
            response = await fetchImpl(endpoint, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${resolvedApiKey}`,
                "Content-Type": "application/json",
                Accept: "application/json",
              },
              body: JSON.stringify(requestBody),
              signal: controller.signal,
            });
          } catch (error) {
            const timedOut = isAbortError(error, controller.signal);
            const wrapped = new GroqError(
              timedOut
                ? `Groq request timed out after ${timeoutMs}ms`
                : `Groq request failed: ${error instanceof Error ? error.message : String(error)}`,
              {
                code: timedOut ? "TIMEOUT" : "NETWORK_ERROR",
                cause: error,
                retryable: !timedOut,
              },
            );

            if (wrapped.retryable && attempt < maxRetries) {
              lastError = wrapped;
              clearTimeout(timeoutId);
              await sleep(getRetryDelayMs(null, attempt, retryDelayMs));
              continue;
            }

            throw wrapped;
          }

          if (!response.ok) {
            const status = response.status;

            if (status === 401 || status === 403) {
              throw new GroqError(
                `Groq authentication failed (HTTP ${status}). Check GROQ_API_KEY.`,
                { code: "AUTHENTICATION_ERROR", status },
              );
            }

            const details = await readErrorMessage(response);
            const suffix = details ? ` ${details}` : "";

            if (status === 429) {
              const error = new GroqError(
                `Groq rate limit exceeded (HTTP 429).${suffix}`,
                { code: "RATE_LIMIT", status, retryable: true },
              );

              if (attempt < maxRetries) {
                lastError = error;
                clearTimeout(timeoutId);
                await sleep(getRetryDelayMs(response, attempt, retryDelayMs));
                continue;
              }

              throw error;
            }

            if (status >= 500) {
              const error = new GroqError(
                `Groq server error (HTTP ${status}).${suffix}`,
                { code: "SERVER_ERROR", status, retryable: true },
              );

              if (attempt < maxRetries) {
                lastError = error;
                clearTimeout(timeoutId);
                await sleep(getRetryDelayMs(response, attempt, retryDelayMs));
                continue;
              }

              throw error;
            }

            throw new GroqError(
              `Groq API request failed (HTTP ${status}).${suffix}`,
              { code: "API_ERROR", status },
            );
          }

          let payload;
          try {
            payload = await response.json();
          } catch (error) {
            throw new GroqError(
              "Groq returned an invalid JSON response.",
              { code: "INVALID_RESPONSE", cause: error },
            );
          }

          const content = payload?.choices?.[0]?.message?.content;
          if (typeof content !== "string" || content.trim() === "") {
            throw new GroqError(
              "Groq response did not include message content.",
              { code: "INVALID_RESPONSE" },
            );
          }

          return {
            content,
            model:
              typeof payload.model === "string" &&
              payload.model.trim() !== ""
                ? payload.model.trim()
                : configuredModel,
            usage: payload.usage ?? null,
          };
        } finally {
          clearTimeout(timeoutId);
        }
      }

      throw (
        lastError ??
        new GroqError("Groq request failed after retries.", {
          code: "GROQ_ERROR",
        })
      );
    },
  });
}
