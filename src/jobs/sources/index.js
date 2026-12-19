import { JobCollectionError } from "../errors.js";
import { remotiveSource } from "./remotiveSource.js";

const registeredSources = new Map([[remotiveSource.name, remotiveSource]]);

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
