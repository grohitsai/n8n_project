# Job Discovery API

Base URL (local): `http://localhost:3000`

Protected endpoints require the header:

```http
Authorization: Bearer <N8N_API_KEY>
```

The API key is read from `N8N_API_KEY` in `.env`. Never include real keys in
documentation, workflow exports, or logs.

## Error response format

```json
{
  "success": false,
  "error": {
    "code": "UNAUTHORIZED",
    "message": "Missing or invalid API key."
  }
}
```

Validation errors may also include an `errors` array:

```json
{
  "success": false,
  "error": {
    "code": "INVALID_REQUEST",
    "message": "Invalid job match request body."
  },
  "errors": [
    {
      "stage": "validation",
      "path": "score",
      "code": "too_big",
      "message": "Too big: expected number to be <=100"
    }
  ]
}
```

Common status codes:

- `200` — Request completed and a summary is returned (partial pipeline failures are reported with `success: false`).
- `201` — Notification record created.
- `400` — Invalid request body, malformed JSON, or invalid job ID.
- `401` — Missing or invalid Bearer token.
- `404` — Job not found.
- `409` — A discovery run is already in progress.
- `503` — `N8N_API_KEY` is not configured on the server.
- `500` — Unexpected server error; details are not exposed.

## Integrated job sources

All four sources are public, keyless JSON APIs registered in this order. Collection
runs bound request volume with timeouts and per-source pagination caps. A failure
in one source is reported in `errors` and does not prevent the other sources from
returning jobs.

| Order | Source ID | Endpoint | Request / pagination limits | Notes and limitations |
| --- | --- | --- | --- | --- |
| 1 | `remotive` | `GET https://remotive.com/api/remote-jobs` | Single request; no pagination | Public terms require crediting Remotive and linking to its job URL. Requests should stay infrequent (about 4 per day maximum). |
| 2 | `jobicy` | `GET https://jobicy.com/api/jobs` | Cursor pagination (`nextCursor` → `cursor`), capped at 2 pages of up to 100 jobs per run | Covers jobs published in the last 7 days with a 3-hour delay. Cursors are opaque and expire after 24 hours. Rate limit is 30 requests/second per IP; cache responses and start new traversals no more than once per hour. Credit Jobicy and link to its listing URL. |
| 3 | `remoteok` | `GET https://remoteok.com/api` | Single request; fixed feed of the newest ~100 jobs, no pagination | The first array element is API/legal metadata and is always skipped. Credit Remote OK and link back to the Remote OK job URL; do not use the Remote OK logo. |
| 4 | `arbeitnow` | `GET https://www.arbeitnow.com/api/job-board-api` | Page pagination (`?page=N`), capped at 2 pages of up to 300 jobs per run | Europe/Germany-focused feed; no salary field; `remote` is a boolean. Response headers advertise a rate limit of 50 (window not documented). Credit Arbeitnow and link back to its listing URL. |

Normalized jobs use the same keys for every source: the core fields
`externalId`, `title`, `company`, `location`, `description`, `applyUrl`,
`source`, and `publishedAt`, plus optional metadata `sourceUrl`,
`employmentTypes`, `experienceLevel`, `salaryMin`, `salaryMax`,
`salaryCurrency`, `salaryPeriod`, `tags`, and `remote`. Original application
URLs (`applyUrl`, including Remote OK's `apply_url` when available with fallback
to its original `url`) and source links (`sourceUrl`) are preserved; application
links are never fabricated. Existing database schema is unchanged, so only the
core fields are stored in PostgreSQL; extra normalized metadata is available
during collection/normalization and is not persisted.

## GET /api/health

Public health check.

Response `200`:

```json
{
  "success": true,
  "message": "Job Discovery API is running!"
}
```

## POST /api/jobs/collect

Collects jobs from all four registered sources (`remotive`, `jobicy`, `remoteok`,
`arbeitnow`), validates/normalizes them, and persists new jobs with duplicate
detection. Also returns jobs that still need AI matching: newly inserted jobs plus
previously stored jobs that do not yet have a `JobMatch`. Jobs that already have a
match are excluded. Does **not** call Groq or perform AI matching; n8n is
responsible for processing `processableJobs`.

Partial source failures are isolated: jobs from healthy sources are still
normalized, persisted, and returned, while failed sources appear in `errors` with
their `source` ID. No source requires an API key, no HTML scraping is used, and
experienced-role support is unchanged.

Request body is optional and must be an empty JSON object `{}` if provided.

Example:

```http
POST /api/jobs/collect
Authorization: Bearer <N8N_API_KEY>
```

Response `200`:

```json
{
  "success": true,
  "collection": {
    "success": true,
    "totalFetched": 2,
    "errorCount": 0
  },
  "persistence": {
    "totalFetched": 2,
    "inserted": 1,
    "skippedAsDuplicates": 1,
    "failed": 0
  },
  "insertedJobs": [
    {
      "id": "3f1c2a9e-7b4d-4c1a-9e2f-1234567890ab",
      "externalId": "2091220",
      "title": "Backend Engineer",
      "company": "Example Co",
      "location": "Remote",
      "description": "Build Node.js APIs.",
      "applyUrl": "https://example.com/jobs/2091220",
      "source": "remotive",
      "publishedAt": "2026-12-17T08:53:56.000Z",
      "createdAt": "2026-12-19T00:00:00.000Z",
      "updatedAt": "2026-12-19T00:00:00.000Z"
    }
  ],
  "processableJobs": [
    {
      "id": "3f1c2a9e-7b4d-4c1a-9e2f-1234567890ab",
      "externalId": "2091220",
      "title": "Backend Engineer",
      "company": "Example Co",
      "location": "Remote",
      "description": "Build Node.js APIs.",
      "applyUrl": "https://example.com/jobs/2091220",
      "source": "remotive",
      "publishedAt": "2026-12-17T08:53:56.000Z",
      "createdAt": "2026-12-19T00:00:00.000Z",
      "updatedAt": "2026-12-19T00:00:00.000Z"
    },
    {
      "id": "8c1f7c9e-2a10-4a43-8dd4-1234567890ab",
      "externalId": "2090999",
      "title": "Platform Engineer",
      "company": "Example Co",
      "location": "Remote",
      "description": "Build developer platforms.",
      "applyUrl": "https://example.com/jobs/2090999",
      "source": "remotive",
      "publishedAt": "2026-12-16T08:53:56.000Z",
      "createdAt": "2026-12-16T09:00:00.000Z",
      "updatedAt": "2026-12-16T09:00:00.000Z"
    }
  ],
  "totalProcessable": 2,
  "errors": []
}
```

Response fields for matching:

- `insertedJobs` — jobs inserted during this run (retained for backward compatibility).
- `processableJobs` — persisted job records that still need a `JobMatch`, including
  newly inserted jobs and previously stored unmatched jobs. This is the list n8n
  should use for AI matching. Jobs with an existing `JobMatch` are not included.
- `totalProcessable` — number of jobs returned in `processableJobs`.

`processableJobs` is capped at 100 jobs per response by default. Newly inserted
jobs are included first, followed by the oldest previously unmatched jobs. Existing
jobs and existing `JobMatch` records are never overwritten by this endpoint.

Partial failures still return `200` with `success: false`, `collection.success: false`
when a source failed, and staged entries in `errors` (`collection` or `persistence`).
Any newly inserted jobs are still returned in `insertedJobs`, and processable jobs
are still returned when available. If loading previously unmatched jobs fails, the
newly inserted jobs remain available and a `PROCESSABLE_JOBS_LOOKUP_ERROR` entry is
reported with `success: false`.

## GET /api/profile

Returns the validated user profile from `config/user-profile.json`. No environment
variables or other server configuration are included.

Example:

```http
GET /api/profile
Authorization: Bearer <N8N_API_KEY>
```

Response `200`:

```json
{
  "success": true,
  "profile": {
    "preferredRoles": ["Backend Developer"],
    "skills": ["JavaScript", "Node.js"],
    "experienceLevel": "entry",
    "preferredDomains": ["Backend Development"],
    "preferredLocations": ["Remote"],
    "employmentTypes": ["full-time"],
    "additionalPreferences": "Optional additional preferences."
  }
}
```

Profile errors return `500` with code `PROFILE_UNAVAILABLE`, `PROFILE_INVALID`, or
`INTERNAL_ERROR`, without exposing filesystem paths or sensitive details.

## POST /api/jobs/:id/match

Persists an externally generated, already validated AI matching result for a job.
Does **not** call Groq. The result is stored with the existing `JobMatch` upsert
behavior, so re-submitting for the same job updates its match.

`:id` must be the UUID of an existing job.

Request body:

```json
{
  "score": 87,
  "matchedSkills": ["JavaScript", "Node.js"],
  "missingSkills": ["Docker"],
  "explanation": "Strong backend fit based on the listed skills.",
  "recommendation": "STRONG_MATCH",
  "model": "openai/gpt-oss-120b"
}
```

Field rules:

- `score`: integer from `0` to `100`
- `matchedSkills`: array of non-empty strings
- `missingSkills`: array of non-empty strings
- `explanation`: non-empty string, maximum 2000 characters
- `recommendation`: `STRONG_MATCH`, `POTENTIAL_MATCH`, or `LOW_MATCH`
- `model`: optional non-empty string, maximum 200 characters
- Unknown fields are rejected

Example:

```http
POST /api/jobs/3f1c2a9e-7b4d-4c1a-9e2f-1234567890ab/match
Authorization: Bearer <N8N_API_KEY>
Content-Type: application/json
```

Response `200`:

```json
{
  "success": true,
  "jobId": "3f1c2a9e-7b4d-4c1a-9e2f-1234567890ab",
  "match": {
    "id": "8c1f7c9e-2a10-4a43-8dd4-1234567890ab",
    "jobId": "3f1c2a9e-7b4d-4c1a-9e2f-1234567890ab",
    "score": 87,
    "matchedSkills": ["JavaScript", "Node.js"],
    "missingSkills": ["Docker"],
    "recommendation": "STRONG_MATCH",
    "explanation": "Strong backend fit based on the listed skills.",
    "model": "openai/gpt-oss-120b",
    "matchedAt": "2026-12-19T00:00:00.000Z"
  }
}
```

Errors:

- `400 INVALID_JOB_ID` - job ID is not a valid UUID
- `400 INVALID_REQUEST` - invalid match payload
- `404 JOB_NOT_FOUND` - no job exists with that ID
- `500 INTERNAL_ERROR` - unexpected persistence failure

Transient database connection failures (for example, `P1001`/`P1017`, driver
connection-closed errors, socket resets, or brief administrator shutdowns) and
upsert races are retried up to three times before returning `500`. The underlying
persistence exception is logged server-side with the job ID, but error details
are never included in the HTTP response.

## POST /api/notifications

Records a successfully sent job recommendation digest. The endpoint only persists
the notification metadata; it does **not** send email or call Gmail. Email delivery
is handled by n8n.

Request body:

```json
{
  "type": "JOB_DIGEST",
  "channel": "EMAIL",
  "email": "candidate@example.com",
  "subject": "Your daily job recommendations",
  "status": "SENT",
  "sentAt": "2026-12-20T09:30:00.000Z",
  "jobIds": [
    "3f1c2a9e-7b4d-4c1a-9e2f-1234567890ab",
    "8c1f7c9e-2a10-4a43-8dd4-1234567890ab"
  ]
}
```

Field rules:

- `type`: non-empty string, maximum 100 characters; defaults to `JOB_DIGEST`
- `channel`: non-empty string, maximum 50 characters; defaults to `EMAIL`
- `email`: valid recipient email address; required
- `subject`: non-empty string, maximum 500 characters; required
- `status`: must be `SENT`; defaults to `SENT`
- `sentAt`: ISO 8601 date-time with timezone offset; required
- `jobIds`: non-empty array of up to 100 unique job UUIDs; required
- Unknown fields are rejected

Example:

```http
POST /api/notifications
Authorization: Bearer <N8N_API_KEY>
Content-Type: application/json
```

Response `201`:

```json
{
  "success": true,
  "notification": {
    "id": "4d65f8a1-4c3c-4c62-9e23-1234567890ab",
    "jobId": null,
    "jobIds": [
      "3f1c2a9e-7b4d-4c1a-9e2f-1234567890ab",
      "8c1f7c9e-2a10-4a43-8dd4-1234567890ab"
    ],
    "type": "JOB_DIGEST",
    "channel": "EMAIL",
    "email": "candidate@example.com",
    "subject": "Your daily job recommendations",
    "status": "SENT",
    "sentAt": "2026-12-20T09:30:00.000Z",
    "createdAt": "2026-12-20T09:31:00.000Z"
  }
}
```

Errors:

- `400 INVALID_REQUEST` — invalid notification payload
- `400 INVALID_JSON` — malformed JSON body
- `500 INTERNAL_ERROR` — unexpected persistence failure; details are not exposed

## POST /api/jobs/discover

Legacy combined endpoint retained for compatibility. Runs collection, persistence,
and AI matching through Groq, then returns `collection`, `persistence`, and `matching`
summaries plus `errors`.

Request body is optional:

```json
{
  "reevaluate": false
}
```

Only `reevaluate` is accepted. Other fields are rejected with `400 INVALID_REQUEST`.
Returns `409 DISCOVERY_IN_PROGRESS` if another discovery run is already active in the
same server process.
