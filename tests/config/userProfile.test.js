import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  USER_PROFILE_EXAMPLE_PATH,
  UserProfileError,
  loadUserProfile,
  validateUserProfile,
} from "../../src/config/userProfile.js";

const validProfile = {
  preferredRoles: ["Backend Engineer"],
  skills: ["JavaScript", "Node.js"],
  experienceLevel: "mid",
  preferredDomains: ["Software"],
  preferredLocations: ["Remote"],
  employmentTypes: ["full-time"],
  additionalPreferences: "Remote-friendly teams",
};

describe("user profile validation", () => {
  it("accepts a complete valid profile", () => {
    const profile = validateUserProfile(validProfile);

    assert.deepEqual(profile, validProfile);
  });

  it("defaults additionalPreferences when omitted", () => {
    const withoutAdditional = structuredClone(validProfile);
    delete withoutAdditional.additionalPreferences;
    const profile = validateUserProfile(withoutAdditional);

    assert.equal(profile.additionalPreferences, "");
  });

  it("rejects incomplete profiles with clear field errors", () => {
    const incomplete = structuredClone(validProfile);
    delete incomplete.skills;
    delete incomplete.preferredRoles;

    assert.throws(
      () => validateUserProfile(incomplete),
      (error) => {
        assert.ok(error instanceof UserProfileError);
        assert.equal(error.code, "INVALID_USER_PROFILE");
        assert.match(error.message, /preferredRoles/);
        assert.match(error.message, /skills/);
        return true;
      },
    );
  });

  it("rejects invalid enum values and empty lists", () => {
    assert.throws(
      () =>
        validateUserProfile({
          ...validProfile,
          experienceLevel: "expert",
          employmentTypes: ["permanent"],
          preferredLocations: [],
        }),
      (error) => {
        assert.equal(error.code, "INVALID_USER_PROFILE");
        assert.match(error.message, /experienceLevel/);
        assert.match(error.message, /employmentTypes/);
        assert.match(error.message, /preferredLocations/);
        return true;
      },
    );
  });

  it("rejects the example template until placeholders are replaced", async () => {
    await assert.rejects(
      loadUserProfile({ profilePath: USER_PROFILE_EXAMPLE_PATH }),
      (error) => {
        assert.ok(error instanceof UserProfileError);
        assert.equal(error.code, "INVALID_USER_PROFILE");
        assert.match(error.message, /placeholder/i);
        return true;
      },
    );
  });

  it("reports a clear error when the personal profile file is missing", async () => {
    await assert.rejects(
      loadUserProfile({
        profilePath: "config/user-profile-does-not-exist.json",
      }),
      (error) => {
        assert.ok(error instanceof UserProfileError);
        assert.equal(error.code, "PROFILE_NOT_FOUND");
        assert.match(error.message, /user-profile\.example\.json/);
        return true;
      },
    );
  });
});
