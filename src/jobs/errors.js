export class JobCollectionError extends Error {
  constructor(
    message,
    { source = null, code = "COLLECTION_FAILED", cause } = {},
  ) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "JobCollectionError";
    this.source = source;
    this.code = code;
  }
}
