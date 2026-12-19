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
- `400` — Invalid request body, malformed JSON, or invalid job ID.
- `401` — Missing or invalid Bearer token.
- `404` — Job not found.
- `409` — A discovery run is already in progress.
- `503` — `N8N_API_KEY` is not configured on the server.
- `500` — Unexpected server error; details are not exposed.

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

Collects jobs from registered sources, validates/normalizes them, and persists new
jobs with duplicate detection. Does **not** call Groq or perform AI matching.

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
  "errors": []
}
```

Partial failures still return `200` with `success: false`, `collection.success: false`
when a source failed, and staged entries in `errors` (`collection` or `persistence`).
Any newly inserted jobs are still returned in `insertedJobs`.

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

- `400 INVALID_JOB_ID` — job ID is not a valid UUID
- `400 INVALID_REQUEST` — invalid match payload
- `404 JOB_NOT_FOUND` — no job exists with that ID
- `500 INTERNAL_ERROR` — unexpected persistence failure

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
