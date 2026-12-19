import {
  loadUserProfile,
  UserProfileError,
  validateUserProfile,
} from "../config/userProfile.js";
import { createErrorResponse } from "./apiResponses.js";

export function createProfileHandler({ loadProfile = loadUserProfile } = {}) {
  if (typeof loadProfile !== "function") {
    throw new TypeError("loadProfile must be a function.");
  }

  return async function handleProfile(req, res) {
    try {
      const profile = validateUserProfile(await loadProfile());
      res.status(200).json({
        success: true,
        profile,
      });
    } catch (error) {
      if (
        error instanceof UserProfileError &&
        (error.code === "PROFILE_NOT_FOUND" ||
          error.code === "PROFILE_READ_ERROR")
      ) {
        res.status(500).json(
          createErrorResponse(
            "PROFILE_UNAVAILABLE",
            "User profile is not available.",
          ),
        );
        return;
      }

      if (
        error instanceof UserProfileError &&
        error.code === "INVALID_USER_PROFILE"
      ) {
        res.status(500).json(
          createErrorResponse(
            "PROFILE_INVALID",
            "User profile configuration is invalid.",
          ),
        );
        return;
      }

      res.status(500).json(
        createErrorResponse("INTERNAL_ERROR", "Unable to load user profile."),
      );
    }
  };
}
