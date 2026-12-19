import { JobCollectionError } from "../errors.js";
import { arbeitnowSource } from "./arbeitnowSource.js";
import { jobicySource } from "./jobicySource.js";
import { remoteOkSource } from "./remoteOkSource.js";
import { remotiveSource } from "./remotiveSource.js";

const registeredSources = new Map([
  [remotiveSource.name, remotiveSource],
  [jobicySource.name, jobicySource],
  [remoteOkSource.name, remoteOkSource],
  [arbeitnowSource.name, arbeitnowSource],
]);

export function listJobSources() {
  return [...registeredSources.keys()];
}

export function getJobSource(name) {
  const source = registeredSources.get(name);

  if (!source) {
    throw new JobCollectionError(
      `Unknown job source "${name}". Available sources: ${listJobSources().join(", ")}`,
      {
        source: typeof name === "string" ? name : null,
        code: "SOURCE_NOT_FOUND",
      },
    );
  }

  return source;
}
