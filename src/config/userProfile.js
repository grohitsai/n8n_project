import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

export const DEFAULT_USER_PROFILE_PATH = fileURLToPath(
  new URL("../../config/user-profile.json", import.meta.url),
);

export const USER_PROFILE_EXAMPLE_PATH = fileURLToPath(
  new URL("../../config/user-profile.example.json", import.meta.url),
);

export const EXPERIENCE_LEVELS = Object.freeze([
  "entry",
  "mid",
  "senior",
  "lead",
]);

export const EMPLOYMENT_TYPES = Object.freeze([
  "full-time",
  "part-time",
  "contract",
  "internship",
  "freelance",
  "temporary",
]);

const nonEmptyText = z.string().trim().min(1);
const nonEmptyTextList = z.array(nonEmptyText).min(1);

export const userProfileSchema = z
  .object({
    preferredRoles: nonEmptyTextList,
    skills: nonEmptyTextList,
    experienceLevel: z.enum(EXPERIENCE_LEVELS),
    preferredDomains: nonEmptyTextList,
    preferredLocations: nonEmptyTextList,
    employmentTypes: z.array(z.enum(EMPLOYMENT_TYPES)).min(1),
    additionalPreferences: z.string().trim().max(2000).default(""),
  })
  .strict();

export class UserProfileError extends Error {
  constructor(
    message,
    { code = "INVALID_USER_PROFILE", issues = [], cause } = {},
  ) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "UserProfileError";
    this.code = code;
    this.issues = issues;
  }
}

function containsPlaceholder(value) {
  if (typeof value === "string") {
    return /REPLACE_WITH_/i.test(value);
  }
  if (Array.isArray(value)) {
    return value.some(containsPlaceholder);
  }
  if (value && typeof value === "object") {
    return Object.values(value).some(containsPlaceholder);
  }
  return false;
}

function formatIssues(error) {
  return error.issues
    .map((issue) => `${issue.path.join(".") || "profile"}: ${issue.message}`)
    .join("; ");
}

export function validateUserProfile(input) {
  if (containsPlaceholder(input)) {
    throw new UserProfileError(
      "Invalid user profile: replace the example placeholder values in config/user-profile.json before using it.",
      { code: "INVALID_USER_PROFILE" },
    );
  }

  const result = userProfileSchema.safeParse(input);
  if (!result.success) {
    throw new UserProfileError(
      `Invalid user profile: ${formatIssues(result.error)}`,
      {
        code: "INVALID_USER_PROFILE",
        issues: result.error.issues,
      },
    );
  }

  return result.data;
}

export async function loadUserProfile({
  profilePath = DEFAULT_USER_PROFILE_PATH,
} = {}) {
  const resolvedPath = path.resolve(profilePath);
  let rawProfile;

  try {
    rawProfile = await readFile(resolvedPath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") {
      throw new UserProfileError(
        `User profile not found at ${resolvedPath}. Copy config/user-profile.example.json to config/user-profile.json and fill in your details.`,
        { code: "PROFILE_NOT_FOUND", cause: error },
      );
    }
    throw new UserProfileError(
      `Unable to read user profile at ${resolvedPath}.`,
      { code: "PROFILE_READ_ERROR", cause: error },
    );
  }

  let parsedProfile;
  try {
    parsedProfile = JSON.parse(rawProfile);
  } catch (error) {
    throw new UserProfileError(
      `Invalid user profile JSON in ${resolvedPath}.`,
      { code: "INVALID_USER_PROFILE", cause: error },
    );
  }

  return validateUserProfile(parsedProfile);
}
