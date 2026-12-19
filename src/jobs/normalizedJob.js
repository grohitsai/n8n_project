import { z } from "zod";

const requiredText = z.string().trim().min(1);

const nullableText = z.preprocess((value) => {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== "string") {
    return value;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}, z.string().nullable());

const applyUrl = z
  .string()
  .trim()
  .refine(
    (value) => {
      try {
        const url = new URL(value);
        return url.protocol === "http:" || url.protocol === "https:";
      } catch {
        return false;
      }
    },
    { message: "applyUrl must be a valid http(s) URL" },
  );

function toIsoDateTime(value) {
  if (value === null || value === undefined) {
    return null;
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? value : value.toISOString();
  }

  if (typeof value !== "string" && typeof value !== "number") {
    return value;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") {
      return null;
    }

    const hasTime = trimmed.includes("T");
    const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed);
    const input = hasTime && !hasTimezone ? `${trimmed}Z` : trimmed;
    const date = new Date(input);
    return Number.isNaN(date.getTime()) ? value : date.toISOString();
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toISOString();
}

const publishedAt = z.preprocess(
  toIsoDateTime,
  z.iso.datetime({ offset: true }).nullable(),
);

export const normalizedJobSchema = z
  .object({
    externalId: nullableText,
    title: requiredText,
    company: requiredText,
    location: nullableText,
    description: nullableText,
    applyUrl,
    source: requiredText,
    publishedAt,
  })
  .strict();

export function normalizeJob(candidate) {
  return normalizedJobSchema.parse(candidate);
}

export function formatValidationIssues(error) {
  if (!(error instanceof z.ZodError)) {
    return error instanceof Error ? error.message : String(error);
  }

  return error.issues
    .map((issue) => `${issue.path.join(".") || "job"}: ${issue.message}`)
    .join("; ");
}
