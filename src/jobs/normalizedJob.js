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

function isValidHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

const applyUrl = z
  .string()
  .trim()
  .refine(isValidHttpUrl, { message: "applyUrl must be a valid http(s) URL" });

const nullableHttpUrl = z.preprocess(
  (value) => {
    if (value === null || value === undefined) {
      return null;
    }
    if (typeof value !== "string") {
      return value;
    }
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  },
  z
    .string()
    .trim()
    .refine(isValidHttpUrl, { message: "must be a valid http(s) URL" })
    .nullable(),
);

const textList = z.preprocess(
  (value) => {
    if (value === null || value === undefined) {
      return [];
    }
    if (typeof value === "string") {
      const trimmed = value.trim();
      return trimmed === "" ? [] : [trimmed];
    }
    if (!Array.isArray(value)) {
      return value;
    }

    const normalized = [];
    const seen = new Set();
    for (const item of value) {
      if (typeof item !== "string") {
        normalized.push(item);
        continue;
      }
      const trimmed = item.trim();
      if (trimmed === "" || seen.has(trimmed)) {
        continue;
      }
      seen.add(trimmed);
      normalized.push(trimmed);
    }
    return normalized;
  },
  z.array(requiredText),
);

const nullableNumber = z.preprocess(
  (value) => {
    if (value === null || value === undefined) {
      return null;
    }
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed === "") {
        return null;
      }
      const numeric = Number(trimmed);
      return Number.isFinite(numeric) ? numeric : value;
    }
    return value;
  },
  z.number().finite().nonnegative().nullable(),
);

const nullableBoolean = z.preprocess(
  (value) => {
    if (value === null || value === undefined || value === "") {
      return null;
    }
    return value;
  },
  z.boolean().nullable(),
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
    sourceUrl: nullableHttpUrl,
    employmentTypes: textList,
    experienceLevel: nullableText,
    salaryMin: nullableNumber,
    salaryMax: nullableNumber,
    salaryCurrency: nullableText,
    salaryPeriod: nullableText,
    tags: textList,
    remote: nullableBoolean,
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
