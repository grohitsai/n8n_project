export class MatchingError extends Error {
  constructor(message, { code = "MATCHING_ERROR", cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "MatchingError";
    this.code = code;
  }
}
