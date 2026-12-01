# Recall V1 API

Local base URL: `http://localhost:5000/api` when `PORT=5000`.

Registration, login, JWT generation, and JWT verification middleware are implemented and tested.
Problem ownership, Topic management, and Problem-topic association are implemented.
All Problem and Topic routes require a Bearer access token. Health, registration, and login
remain public.

## Email-verified registration workflow

Use the same email address throughout these steps. The server normalizes it by
trimming whitespace and converting it to lowercase.

1. [Request a verification code](#request-a-registration-verification-code) by
   sending the email address. A 202 response does not guarantee delivery.
2. [Verify the code](#verify-a-registration-code) and retain the returned
   `registrationProof` for the registration request.
3. [Register the user](#register-a-user) with the email, name, password, and
   required proof before it expires. Registration does not log the user in.
4. [Log in](#log-in) separately to receive an access token. Email verification
   is not repeated during login.

## Request a registration verification code

**POST `/api/auth/verification/send`**

Send `Content-Type: application/json` with:

```json
{
  "email": "user@example.com"
}
```

Email is trimmed, lowercased, and validated using the registration email rules.
Extra fields are rejected. An accepted request returns **202 Accepted**:

```json
{
  "success": true,
  "message": "If eligible, a verification code will be sent.",
  "data": null
}
```

This generic response does not guarantee that an email was sent or delivered.
The endpoint follows the same send path for existing and new email addresses.
A challenge expires after 10 minutes. A send within the 60-second per-email
cooldown receives the same response without another email. A new challenge issued
after the cooldown replaces the previous challenge and clears its proof. The
response is also used for email-specific rate-limit suppression and delivery failures. IP rate limits
return 429; invalid requests return 400; configuration or database failures
return a generic 500. Provider timeouts and uncertain delivery outcomes retain
the challenge, while a definite Resend rejection invalidates that generation.
Resend HTTP 408, 409, 429, and 5xx responses are treated as uncertain. EmailJS
failures are treated as uncertain and retain the challenge.

Sending uses `EMAIL_PROVIDER=emailjs` for local development or `resend` for
production. Resend requires a verified sender domain, `EMAIL_PROVIDER_API_KEY`,
and `EMAIL_FROM`. EmailJS requires its service ID, template ID, public key, and
private key. Disable history in the EmailJS template settings to avoid retaining
OTP template variables. Both providers require `OTP_HMAC_SECRET` and
`EMAIL_RATE_LIMIT_HMAC_SECRET`. See the
[server README](../server/README.md#otp-foundation-configuration) for setup and
shared rate limits. Verify the received code to obtain a registration proof.

## Verify a registration code

**POST `/api/auth/verification/verify`**

Send `Content-Type: application/json` with:

```json
{
  "email": "user@example.com",
  "code": "004812"
}
```

The email uses the registration normalization rules. The code must be a
six-digit string, preserving leading zeroes. Extra fields are rejected. A
correct, unexpired code returns **200 OK**:

```json
{
  "success": true,
  "message": "Email verified",
  "data": {
    "registrationProof": "<registration-proof>",
    "expiresIn": 600
  }
}
```

The response has `Cache-Control: no-store`. The proof expires 10 minutes after
verification and is single-use. The server stores an HMAC digest of the OTP and
a hash of the proof, never either value as plaintext. A challenge can be verified
once. Five incorrect attempts exhaust it. Missing, incorrect, expired,
exhausted, superseded, and already verified challenges use
the same **400** response:

```json
{
  "success": false,
  "message": "Invalid or expired verification code",
  "errors": null
}
```

Email-specific verification suppression uses that response. IP limits return
429. Invalid request shapes return 400 with validation details, and unexpected
configuration or database failures return a generic 500. Issuing a new challenge
replaces the earlier challenge and invalidates its proof. Registration consumes
the proof once within a MongoDB transaction.

## Authentication rate limits

OTP limits use separate fixed windows for each operation and identity:

| Operation | Identity | Per hour | Per day |
| --------- | -------- | -------- | ------- |
| Send      | Email    | 5        | 10      |
| Send      | IP       | 10       | 30      |
| Verify    | Email    | 10       | 20      |
| Verify    | IP       | 30       | 100     |

Exceeding an IP limit returns **429 Too Many Requests** with a `Retry-After`
header and:

```json
{
  "success": false,
  "message": "Too many requests",
  "errors": null
}
```

Email-specific send suppression returns the generic 202 response. Email-specific
verification suppression returns the generic invalid-code 400 response. Login
and registration each have a separate limit of 20 requests per IP per 15 minutes.
Their 429 responses use `success: false`, `errors: null`, and these respective messages:

- `Too many login attempts. Please try again later.`
- `Too many registration attempts. Please try again later.`

Counters are stored in MongoDB and shared by backend instances using the same
database. Store and configuration failures fail closed with a generic 500.

When a request reaches validation, malformed or missing fields and unexpected
fields return **400 Validation failed** with an `errors` array containing
`{ "field", "message" }` objects, as shown in
the [error format](#error-format-and-testing). For registration, a missing or
malformed `registrationProof` is a validation error. A well-formed but unusable
proof receives the generic registration failure described below. Rate limiting
runs before the endpoint validators.

## Browser access and CORS

For local development, add `CORS_ALLOWED_ORIGINS=http://localhost:5173` to
`server/.env` and restart the API. Open the Vite frontend at that origin and use
`http://localhost:5000/api` as the API base URL when `PORT=5000`. The server
accepts comma-separated exact origins, including scheme, host, and port. List
the actual frontend origin if the host or port changes. In production, set the
list to the deployed frontend's HTTPS origin, such as `https://recall.example.com`.

- Approved origins receive their exact `Access-Control-Allow-Origin` value and
  `Access-Control-Allow-Credentials: true` for future cookie-based requests.
- Approved `OPTIONS` preflights receive 204 before authentication and rate
  limiting. The advertised methods are `GET`, `HEAD`, `POST`, `PATCH`, and
  `DELETE`, and the advertised request headers are `Authorization` and
  `Content-Type` for JSON bodies. Individual endpoints enforce their own methods.
- Unapproved origins receive 403 `Forbidden` with `errors: null` and no CORS
  permission headers. An unset or empty allowlist rejects any request with an
  `Origin` header.
- Requests without `Origin` proceed through normal API handling. Every protected
  request still requires a valid Bearer token, regardless of its origin.

## Progress summary

**GET `/api/progress/summary`**

Requires `Authorization: Bearer <accessToken>`. Accepts no query parameters;
`userId`, pagination, dates and all other query keys return 400. Ownership always
comes from the authenticated user, never request input.

Response: **200 OK** (illustrative counts):

```json
{
  "success": true,
  "message": "Progress summary fetched",
  "data": {
    "totalProblems": 1,
    "dueRevisions": 1,
    "overdueRevisions": 0,
    "completedRevisions": 2,
    "todayStartUTC": "2026-11-27T00:00:00.000Z"
  }
}
```

| Field              | Meaning                                                                                                                                               |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| totalProblems      | Existing Problem documents owned by the caller, not solve events                                                                                      |
| dueRevisions       | Pending caller-owned revisions with a live caller-owned Problem and scheduledFor on or before todayStartUTC                                           |
| overdueRevisions   | Same eligibility as due, but scheduledFor strictly before todayStartUTC                                                                               |
| completedRevisions | All-time completed revision records with both caller ownership and a live caller-owned Problem; multiple completions for one Problem count separately |
| todayStartUTC      | UTC midnight computed once for this response, serialized as an ISO timestamp                                                                          |

Today counts as due; yesterday counts as both due and overdue. Overdue is a subset
of due: do not add the two counts. Future pending and skipped records contribute
to none of the revision counts. Missing, deleted, ownerless and foreign parents
are excluded, as are foreign revisions referencing an owned Problem. A new
account receives four zero counts and the current cutoff, with HTTP 200.

Counts are calculated in MongoDB without fetching queue pages. Problem and
Revision counts use separate reads, not a cross-collection snapshot; concurrent
writes can affect the view between those reads. Queue comparisons assume the same
unchanged data and UTC day. No history, Problem data or scheduling is modified.

Errors use the existing `{ success: false, message, errors }` contract:

- 400 `Validation failed` with a field array for any query parameters.
- 401 `Authentication required` for missing/invalid/expired tokens or deleted users.
- 500 `Internal Server Error`, with null errors, for unexpected failures.

## Register a user

**POST `/api/auth/register`**

Authentication: none. Send `Content-Type: application/json`.

Required body:

```json
{
  "name": "Jay",
  "email": "jay@example.com",
  "password": "example-only-long-password",
  "registrationProof": "<43-character-registration-proof>"
}
```

- Name: trimmed, 2 to 80 characters.
- Email: trimmed, lowercased, valid format, at most 254 characters.
- Password: at least 12 characters and at most 72 UTF-8 bytes. It is not trimmed.
- Registration proof: required, 43 characters using `A-Z`, `a-z`, `0-9`, `_`,
  or `-`, and returned by the successful verification response for the same
  normalized email.
- Extra fields are rejected. The password above is an example, not a credential.

Response: **201 Created**

```json
{
  "success": true,
  "message": "Registration successful",
  "data": {
    "user": {
      "id": "<user-id>",
      "name": "Jay",
      "email": "jay@example.com"
    }
  }
}
```

Registration does not automatically log the user in. Call the login endpoint
separately to receive an access token. No password, password hash, or access token
is returned by registration. Passwords are stored as
bcrypt hashes with work factor 12. Users have a unique email and timestamps.
The stored hash is excluded from normal queries and document serialization.
Request a code, verify it, then send the returned proof before it expires. The
proof is bound to the normalized email and can be consumed once. The server
consumes it and creates the User with `emailVerifiedAt` in one MongoDB transaction.
If User creation fails, consumption rolls back. A replica set is required for
transactions, including in local development. Production needs an appropriate
replica-set topology. Existing users can log in without re-verifying their email.

Possible errors:

| Status | Reason                                                       |
| ------ | ------------------------------------------------------------ |
| 400    | Invalid fields, malformed JSON, invalid proof, or duplicate email |
| 429    | More than 20 registration attempts per IP in 15 minutes      |
| 500    | Unexpected server error                                      |

Invalid, expired, consumed, or mismatched proofs and duplicate emails return the
same response:

```json
{
  "success": false,
  "message": "Registration could not be completed",
  "errors": null
}
```

Registration counters are stored in MongoDB and shared by backend instances using
the same database. Expired windows reset on the next request, and a TTL index
eventually removes expired counters. If the store is unavailable, requests fail
with a generic 500 before registration handling. Client IPs follow Express's
existing proxy settings. Configure trusted proxies explicitly for a reverse-proxy
deployment before relying on forwarded client IPs.

## Log in

**POST `/api/auth/login`**

Authentication: none. Send `Content-Type: application/json`.

```json
{
  "email": "jay@example.com",
  "password": "example-only-long-password"
}
```

Email is trimmed, lowercased, validated, and limited to 254 characters. Password
uses the registration rules: at least 12 characters and at most 72 UTF-8 bytes;
it is never trimmed. Extra fields are rejected.

Response: **200 OK**

```json
{
  "success": true,
  "message": "Login successful",
  "data": {
    "user": {
      "id": "<user-id>",
      "name": "Jay",
      "email": "jay@example.com"
    },
    "accessToken": "<signed-jwt>"
  }
}
```

The user object contains only ID, name, and email. The service explicitly selects the hidden
password hash for `bcrypt.compare()`; it never includes the hash in the response.
After password verification, the service issues an HS256 access token with a
15-minute expiry. The login response includes `data.accessToken` alongside
`data.user`. No cookie or server session is created. The Problem and Topic routers
apply JWT verification middleware; health, registration, and login remain public.

The payload contains only `sub` (the user's MongoDB ID), `iss`, `aud`, `iat`, and
`exp`. Name, email, passwords, hashes, and the signing secret are excluded. JWTs
are signed, not encrypted; treat the access token as a credential and do not log
or share it. The algorithm, issuer, audience, and expiry are set using the
[jsonwebtoken signing options](https://github.com/auth0/node-jsonwebtoken#jwtsignpayload-secretorprivatekey-options-callback).

JWT setup in `server/.env`:

```dotenv
JWT_SECRET=<hex-encoded-secret-generated-locally>
JWT_ISSUER=recall-api
JWT_AUDIENCE=recall-client
```

Generate `JWT_SECRET` from at least 32 cryptographically random bytes, encoded as
hex (at least 64 characters). See the [server README](../server/README.md) for the
local generation command. Missing, malformed, short, or single-byte repeated
secrets are rejected; issuer and audience must be nonempty, at most 256 characters,
and contain no whitespace. No fallback secret is used. Configuration is validated
after successful password verification; configuration or signing failures return
500 with `Internal Server Error` and `errors: null`, without a token.

Unknown emails and incorrect passwords both return **401 Unauthorized**:

```json
{
  "success": false,
  "message": "Invalid email or password",
  "errors": null
}
```

| Status | Reason                                                     |
| ------ | ---------------------------------------------------------- |
| 400    | Missing or invalid fields, extra fields, or malformed JSON |
| 401    | Unknown email or incorrect password                        |
| 429    | More than 20 login attempts per IP in 15 minutes           |
| 500    | Unexpected server error                                    |

Login has a separate MongoDB-backed rate limit from registration, with the same
shared-store, failure, and trusted-proxy behavior described above.
Unknown emails still trigger a bcrypt comparison to reduce timing differences.

## Check API health

**GET `/api/health`**

Authentication: none. Request body: none.

Response: **200 OK**

```json
{
  "success": true,
  "message": "Recall API is running."
}
```

This confirms the API responds; it does not check MongoDB readiness. There are
no endpoint-specific validation errors.

## Problem ownership schema

Checkpoint 3, Stage 1 adds `userId` to `server/src/models/problem.model.js`:

| Property         | Schema behavior                                             |
| ---------------- | ----------------------------------------------------------- |
| Type             | `mongoose.Schema.Types.ObjectId`                            |
| Reference        | `User` (the existing registered model name)                 |
| Required         | Yes, during normal document validation on create/save       |
| Index            | Non-unique ascending `{ userId: 1 }` for user-based queries |
| Default/backfill | None; existing ownerless records are not assigned an owner  |

Existing ownerless records remain readable directly in MongoDB or through the
model, outside these authenticated APIs. Normal document saves fail required
validation until an owner is explicitly provided. Query updates validate only
affected paths; this schema change is not a database collection validator or a
complete authorization mechanism. `ref` permits population but does not require
the referenced account to exist. Multiple problems may reference the same user.

Checkpoint 3, Stage 3 enforces ownership after authentication. Controllers pass
`req.user.id` separately from request data. CREATE sets `userId` from that trusted
identity, ignoring ownership fields and `_id` in the body.

UPDATE accepts only the supported `userLearningInfo` fields and
`problemInfo.topicIds`. Supplied Topic IDs are checked against the authenticated
owner. UPDATE cannot modify `userId` or associate a Problem with another user's
Topic.

LIST begins with `{ userId: ObjectId(req.user.id) }` in its aggregation `$match`
and uses the same filter for counts. Search, filters, sorting, pagination, and
pagination totals therefore only operate on the caller's problems. Single-record
queries and atomic writes use `{ _id: problemId, userId: req.user.id }`.

Missing, other-user, and ownerless records return 404 for GET/UPDATE/DELETE with
the same error for each operation, without disclosing whether another user owns
the ID. Malformed IDs still return 400. Existing ownerless documents remain
unchanged in MongoDB and are excluded from all API queries and counts. There is
no automatic assignment, migration, or claim endpoint. Frontend integration is deferred.
The November 18, 2026 Checkpoint 3, Stage 3 run passed all 62 tests with isolated
MongoDB enabled and none skipped, including two-user authorization, spoofing,
ownerless preservation, and scoped search/filter/sort/pagination/count checks.

The November 17, 2026 Checkpoint 3, Stage 1 run passed all 50 tests with isolated
MongoDB enabled and none skipped. Ownership tests verify persistence with a real
user reference, the non-unique index, required/invalid ID validation, and unchanged
ownerless records.

## Topic management

All Topic endpoints require `Authorization: Bearer <accessToken>`. The authenticated
user is the owner; do not send `userId` or `normalizedName` in request bodies.
Topic routes are mounted at `/api/topics`.

### Create a Topic

**POST `/api/topics`**

Send `Content-Type: application/json`:

```json
{
  "name": "Arrays",
  "description": "Array fundamentals",
  "parentTopicId": null
}
```

`name` is required, trimmed, and must contain 2–50 characters. `description` is
optional, nullable, trimmed, and limited to 500 characters. `parentTopicId` is
optional and accepts a MongoDB ObjectId string or `null`; omitted or `null` means
a root Topic. When a parent ID is supplied, that parent must belong to the same
user. Extra fields, including `userId`, `normalizedName`, `_id`, timestamps and
`__v`, are rejected with **400**.

Response: **201 Created**, with `success: true`, message `Topic created`, and the
created Topic document in `data`.

### List Topics

**GET `/api/topics`**

Returns **200 OK** with `data` as a flat array containing only the authenticated
user's Topics. Results are sorted by `name` ascending and then `_id` ascending.
Each Topic carries `parentTopicId`; the endpoint does not return a nested tree.

### Get one Topic

**GET `/api/topics/:id`**

Replace `:id` with a MongoDB ObjectId. Returns **200 OK** with message
`Topic fetched` and the Topic in `data`. A malformed ID returns **400** with
`Validation failed`; a missing or another user's Topic returns **404** with
`Topic not found`.

### Update a Topic

**PATCH `/api/topics/:id`**

Send at least one supported field:

```json
{
  "expectedVersion": 0,
  "name": "Array Fundamentals",
  "description": "Updated description",
  "parentTopicId": null
}
```

`expectedVersion` is required and must be the current `__v` from the Topic. It must
be a non-negative integer below `Number.MAX_SAFE_INTEGER`. At least one editable
field is required. A successful update increments `__v` once. A stale version
returns **409** with `Topic version conflict`. Reload the Topic and review changes
before submitting again. `name` and `description`
use the same rules as CREATE. `parentTopicId` can be an owned Topic ID or `null`
(to move the Topic to the root level). The new parent must belong to the same user.
Self-parenting and any change that would create a hierarchy cycle return **400**
with `Topic hierarchy cannot contain cycles`. Unknown and client-controlled fields
are rejected with **400**. Successful updates return **200 OK** with message
`Topic updated` and the updated Topic in `data`.

### Delete a Topic

**DELETE `/api/topics/:id`**

A Topic can be deleted only when it has no child Topics and no Problem references.
The reference check covers Problems across the database, so a reference from a
Problem owned by another user also blocks deletion. The API does not cascade-delete
children or modify Problems. Topic hierarchy writes use transactions coordinated
per user, including the child check and deletion. Problem association writes do not
share that coordination, so a concurrent association can still race the Problem
reference check. Topic writes require transaction-capable MongoDB. Successful deletion returns **200 OK** with message
`Topic deleted` and the deleted Topic in `data`.

### Topic naming and hierarchy rules

- Names are trimmed and normalized to lowercase for uniqueness checks.
- The unique constraint is scoped by `userId`, `parentTopicId`, and `normalizedName`.
  A user cannot create the same normalized name twice under the same parent (or
  twice at the root level). Different users may use the same name, and a user may
  reuse a name under different parents.
- Parent Topics must be owned by the same user. Hierarchy cycles are rejected,
  including cycles already present in an ancestor chain. Reparenting also rejects
  a resulting hierarchy containing a cycle elsewhere.
- Deletion returns **409** with `Topic has child Topics` when children exist, or
  `Topic is assigned to Problems` when a Problem references the Topic.

Topic endpoint error summary:

| Status | Reason                                                                                             |
| ------ | -------------------------------------------------------------------------------------------------- |
| 400    | Invalid body or ID, empty PATCH, unsupported fields, or hierarchy cycle                            |
| 401    | Missing, invalid, or expired access token                                                          |
| 404    | `Topic not found` or `Parent Topic not found` for missing/inaccessible Topics                      |
| 409    | `Topic already exists at this level`, `Topic has child Topics`, or `Topic is assigned to Problems` |
| 500    | Unexpected failure, returned as `Internal Server Error`                                            |

The Topic model stores `normalizedName` as an internal field generated from `name`;
clients must not supply it. Ordinary Topic queries exclude it. Because CREATE returns
the newly created Mongoose document directly, its response may also contain the
generated `normalizedName`; clients should treat that field as read-only.

## Problem-topic associations

A Problem can reference multiple Topics through `problemInfo.topicIds`. Each
referenced Topic must exist and belong to the authenticated Problem owner. The
Problem response contains Topic IDs, not populated Topic documents.

During **POST `/api/problems`**, `problemInfo.topicIds` is optional and defaults
to `[]`. Send an array of MongoDB ObjectId strings when assigning Topics. A
malformed ID or duplicate ID (including duplicates that differ only by hex letter
case) returns **400** with `Validation failed`. A well-formed but missing or
foreign-owned Topic ID returns **404** with `Topic not found`; no Problem is
inserted. There is no configured maximum array length in the current validator.

During **PATCH `/api/problems/:id`**, include `problemInfo.topicIds` to replace
the complete association list:

```json
{
  "expectedVersion": 0,
  "problemInfo": {
    "topicIds": ["507f1f77bcf86cd799439011"]
  }
}
```

The update can be combined with supported `userLearningInfo` fields. Supplying
`topicIds: []` explicitly clears all associations. Omitting `problemInfo.topicIds`
leaves the existing associations unchanged. PATCH rejects malformed/duplicate
IDs with **400** and missing/foreign-owned Topic IDs with **404**; a rejected
association update leaves the existing Problem unchanged. The Problem update
remains scoped to `{ _id, userId }` and is performed as one `findOneAndUpdate`.

`GET /api/problems` does not currently accept a `topicIds` filter. Topic filtering
is not part of the current list-query contract.

## Add a problem

**POST `/api/problems`**

Authentication: Bearer access token required. Send `Content-Type: application/json`.

Minimum body:

```json
{
  "problemInfo": {
    "problemName": "Two Sum",
    "problemUrl": "https://leetcode.com/problems/two-sum/",
    "platform": "leetcode",
    "difficulty": "easy"
  },
  "userLearningInfo": {
    "firstSolvedAt": "2026-11-16T10:00:00.000Z",
    "lastSolvedAt": "2026-11-16T10:00:00.000Z"
  }
}
```

Optional fields: `problemInfo.description`, `problemInfo.tags`, `problemInfo.topicIds`,
`userLearningInfo.whatILearned`, `userLearningInfo.whatIStruggledWith`, and
`userLearningInfo.mistake`. `topicIds` defaults to `[]` and accepts multiple IDs of
Topics owned by the authenticated user; see [Problem-topic associations](#problem-topic-associations).
Each learning-text field allows up to 1,000 characters.
Problem names must contain 3 to 100 characters after trimming.

- `problemUrl` is a required absolute HTTP or HTTPS URL with a valid hostname.
  Surrounding whitespace is trimmed before the 2,048-character limit is applied.
  Any platform may use any valid host. Validation makes no network requests.
- Omit `tags` to store `[]`, or send an array of up to 20 strings before deduplication.
  Each trimmed tag must contain 1–50 characters and cannot contain a comma.
  Exact duplicates collapse to the first occurrence. `[" DP ", "DP", "dp"]` stores `["DP", "dp"]`.
- Both solved dates are required. Send a calendar date such as `2028-02-29` for
  midnight UTC, or an ISO date-time with `Z` or an explicit offset, such as
  `2028-02-29T05:30:00+05:30`. Numeric timestamps, local date-times and invalid
  calendar dates return 400. Future dates are allowed. The last instant must be
  on or after the first. Responses use UTC ISO strings with millisecond precision.

Do not send `userId`. The service supplies the authenticated user's ID, satisfying
the schema's required ObjectId field. Body-supplied ownership fields (`userId`,
`ownerId`, `user`) and `_id` are safely ignored; they cannot create a problem for
another account or overwrite an existing document. The response includes the
server-assigned `userId` (illustrated below).

Platforms: `leetcode`, `gfg`, `codechef`, `codeforces`, `other`.
Difficulties: `easy`, `medium`, `hard`.

Creation always sets confidence to `3` and ignores any supplied value.

Response: **201 Created**

```json
{
  "success": true,
  "message": "problem created",
  "data": {
    "_id": "<problem-id>",
    "userId": "507f1f77bcf86cd799439011",
    "problemInfo": {
      "problemName": "Two Sum",
      "problemUrl": "https://leetcode.com/problems/two-sum/",
      "description": null,
      "platform": "leetcode",
      "difficulty": "easy",
      "topicIds": [],
      "tags": []
    },
    "userLearningInfo": {
      "confidence": 3,
      "firstSolvedAt": "2026-11-16T10:00:00.000Z",
      "lastSolvedAt": "2026-11-16T10:00:00.000Z"
    },
    "createdAt": "<timestamp>",
    "updatedAt": "<timestamp>",
    "__v": 0
  }
}
```

Possible errors: **400** for schema validation, malformed JSON, or an invalid body
shape; **500** for unexpected failures. After authentication, missing/unparsed or
non-object bodies return `Invalid request body` with `errors: null`. An object
such as `{}` returns `Validation failed` with field details. CREATE validates
URLs, tags and solved dates before insertion. Model validation also uses the
standard field-error envelope.

## List problems

**GET `/api/problems`**

Authentication: Bearer access token required. Request body: none.

All query parameters are optional:

Results and all pagination totals include only the authenticated user's problems.
Search, filters, and sorting cannot expand access to another user's or an ownerless
record. Client-supplied owner query parameters are rejected as unknown fields.

| Parameter    | Accepted values                                                                                                                                                         |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `difficulty` | `easy`, `medium`, `hard`                                                                                                                                                |
| `platform`   | One of the platforms listed above                                                                                                                                       |
| `tags`       | Up to 20 comma-separated entries. Matches any tag, case-sensitively. Entries follow CREATE trimming, length and deduplication rules. Empty entries return 400.          |
| `search`     | Literal case-insensitive substring of the problem name, up to 100 characters after trimming. A blank value omits the search filter. Regex punctuation is ordinary text. |
| `page`       | Integer of at least 1; default 1                                                                                                                                        |
| `limit`      | Integer from 1 to 100; default 10                                                                                                                                       |
| `sortBy`     | `difficulty`, `confidence`, `firstSolvedAt`, `lastSolvedAt`                                                                                                             |
| `order`      | `asc` or `desc`; requires `sortBy`; defaults to ascending when sorting                                                                                                  |

Example:

```http
GET /api/problems?difficulty=easy&search=two&sortBy=confidence&order=desc&page=1&limit=5
```

Response: **200 OK**. Each entry in `problems` has the document shape shown in
the create response. This example shows an empty result:

```json
{
  "success": true,
  "message": "problems fetched",
  "data": {
    "problems": [],
    "pagination": {
      "page": 1,
      "limit": 5,
      "totalProblems": 0,
      "totalPages": 0,
      "hasNextPage": false,
      "hasPreviousPage": false
    }
  }
}
```

Possible errors: **400** for invalid or unknown query parameters; **500** for
unexpected database/query failures.

The default order is newest first (`createdAt` descending, then `_id` descending).
Explicit sorts use `_id` in the requested direction to break ties. Ascending
difficulty follows easy, medium, hard. The offset `(page - 1) * limit` must be
a safe integer at most 100,000. For example, `page=1001&limit=100` is valid and
`page=1002&limit=100` returns 400. A valid page past the results returns an empty
array with the filtered totals.

## Get one problem

**GET `/api/problems/:id`**

Authentication: Bearer access token required. Request body: none. Replace `:id` with
a MongoDB ObjectId.

Response: **200 OK** (problem fields abbreviated):

```json
{
  "success": true,
  "message": "problem with id fetched",
  "data": {
    "_id": "<problem-id>",
    "__v": 0,
    "problemInfo": { "problemName": "Two Sum" }
  }
}
```

The full document uses the shape shown in the create response.
Possible errors: **400** for an invalid ID; **404** if absent, owned by another user,
or ownerless; **500** for an
unexpected failure.

## Update learning fields and Topic associations

**PATCH `/api/problems/:id`**

Authentication: Bearer access token required. Send `Content-Type: application/json`.

Send at least one supported learning field inside `userLearningInfo`,
or supply `problemInfo.topicIds` to replace the Topic association list. Both can
be updated in the same request:

```json
{
  "expectedVersion": 0,
  "problemInfo": {
    "topicIds": ["507f1f77bcf86cd799439012"]
  },
  "userLearningInfo": {
    "confidence": 4,
    "whatILearned": "Use a map to find the complement.",
    "whatIStruggledWith": "Recognizing the invariant.",
    "mistake": "Forgot to check the empty input."
  }
}
```

`expectedVersion` is required and must match the current Problem `__v` from GET
or LIST. It must be a non-negative integer below `Number.MAX_SAFE_INTEGER`.
Successful updates increment `__v` once. A stale version returns **409** with
`Problem version conflict`. Reload and review the Problem before submitting again.

| Field                | Accepted value                     |
| -------------------- | ---------------------------------- |
| `confidence`         | Number from 0 to 5, inclusive      |
| `whatILearned`       | String of at most 1,000 characters |
| `whatIStruggledWith` | String of at most 1,000 characters |
| `mistake`            | String of at most 1,000 characters |

Only supplied fields are changed; omitted learning fields, Topic associations, solved dates,
metadata, and ownership remain unchanged. Supplying `problemInfo.topicIds` replaces
the full array; `[]` clears all Topic associations. `0` is a valid confidence, and
`""` clears a learning-text field. Text is not trimmed. Nulls and incorrect types are rejected.

The top-level body, `problemInfo`, and `userLearningInfo` objects are strict. Empty
updates, unsupported keys such as `notes`, solved dates, metadata, update operators,
and ownership fields such as `userId` return 400, even alongside valid fields.
`problemInfo` accepts only `topicIds` in PATCH; other Problem metadata is not editable.
Unlike CREATE, PATCH rejects body-supplied ownership fields rather than ignoring
them. Validation failures never reach the update query and do not write any
Problem data. Property names are case-sensitive.

The controller passes validated input and the authenticated owner ID to the
service. The service verifies every supplied Topic ID belongs to that owner, then
builds a dotted-field `$set` for the Topic array and the four supported learning
fields. It retains one atomic `findOneAndUpdate` using `{ _id: id, userId }`, with
Mongoose validators enabled. Another user's, ownerless, or missing Problem returns
404 for a valid update body. There is no ownership assignment or migration.

Phase 1 verification: all 17 targeted integration tests and all 66 backend tests
passed with isolated MongoDB enabled and none skipped. The invalid-body checks
assert that the update query is never called and stored Problem records,
including timestamps, remain unchanged.

Response: **200 OK** (problem fields abbreviated):

```json
{
  "success": true,
  "message": "update succesfully",
  "data": {
    "_id": "<problem-id>",
    "__v": 1,
    "userLearningInfo": {
      "confidence": 4,
      "whatILearned": "Use a map to find the complement.",
      "whatIStruggledWith": "Recognizing the invariant.",
      "mistake": "Forgot to check the empty input."
    }
  }
}
```

The message spelling matches the current code. Possible errors: **400** for invalid input, invalid ID, or no supported update;
**404** if the Problem is absent, owned by another user, or ownerless, or if a
referenced Topic is missing/foreign-owned (`Topic not found`); **500** for unexpected failures.

## Delete a problem

**DELETE `/api/problems/:id`**

Authentication: Bearer access token required. Request body: none.

Response: **200 OK** (problem fields abbreviated):

```json
{
  "success": true,
  "message": "problem deleted",
  "data": { "_id": "<problem-id>" }
}
```

`data` contains the deleted document. Possible errors: **400** for an invalid
ID; **404** if absent, owned by another user, or ownerless; **500** for unexpected failures.

## Schedule a revision

**POST `/api/revisions`** requires a Bearer access token and a JSON object with exactly two fields.

```json
{
  "problemId": "507f1f77bcf86cd799439011",
  "scheduledFor": "2026-11-20"
}
```

Use the ID of a Problem owned by the authenticated user. Send a real calendar
date in `YYYY-MM-DD` format. Recall stores that day at UTC midnight. The owner,
revision number and initial state are server-assigned. Supply a date explicitly
on every schedule request. The date must be on or after the Problem's first
solved UTC calendar day. A valid earlier day returns **400** with a `scheduledFor`
field error.

Example **201 Created** response:

```json
{
  "success": true,
  "message": "Revision scheduled",
  "data": {
    "_id": "507f191e810c19729de860ea",
    "userId": "507f191e810c19729de860eb",
    "problemId": "507f1f77bcf86cd799439011",
    "revisionNumber": 1,
    "scheduledFor": "2026-11-20T00:00:00.000Z",
    "completedAt": null,
    "confidence": null,
    "status": "pending",
    "createdAt": "2026-11-19T10:00:00.000Z",
    "updatedAt": "2026-11-19T10:00:00.000Z",
    "__v": 0
  }
}
```

Numbers start at 1 per Problem. Only one revision per Problem can be pending.
Scheduling again while one is pending, or losing a race for the same number,
returns **409** with `{"success":false,"message":"Revision scheduling conflict","errors":null}`.
Fetch history after a conflict to see the current record.

## Due and overdue revision queues

**GET `/api/revisions/due?page=1&limit=10`** and
**GET `/api/revisions/overdue?page=1&limit=10`** require a Bearer access token.

Due includes pending revisions scheduled on or before today's **UTC midnight**.
Overdue includes pending revisions scheduled strictly before that cutoff, so
overdue revisions also appear in due. The server computes the cutoff once per
request; it does not use the user's local timezone or accept a client date.
Both queues sort by `scheduledFor` ascending, then `_id` ascending.

Only `page` and `limit` are accepted. Page defaults to 1 and must be an integer
at least 1. Limit defaults to 10 and must be an integer from 1 through 100.
The computed offset `(page - 1) * limit` must be a safe integer no greater than 100000. Unknown or repeated parameters are rejected with HTTP 400 and the
existing `Validation failed` envelope. Authentication runs before validation.

Both the Revision and its parent Problem must belong to the authenticated user.
Missing, deleted, ownerless and foreign parents are excluded **before pagination
and counting**. These exclusions do not produce a queue-level 404.

HTTP 200 example for an empty due queue:

```json
{
  "success": true,
  "message": "Due revisions fetched",
  "data": {
    "revisions": [],
    "pagination": {
      "page": 1,
      "limit": 10,
      "totalRevisions": 0,
      "totalPages": 0,
      "hasNextPage": false,
      "hasPreviousPage": false
    }
  }
}
```

The overdue message is `Overdue revisions fetched`. Entries have the existing
Revision record shape, including `problemId` and `__v`, without populated Problem
data. Out-of-range pages return an empty array with the actual total;
`hasPreviousPage` follows the existing `page > 1` convention.
Invalid authentication returns 401; unexpected failures return a sanitized 500.

Queue reads do not modify records. Results can change between page requests as
revisions are completed, skipped or rescheduled. Parent verification occurs
during the database read; it does not lock Problems against concurrent deletion.

## Revision lifecycle

All three endpoints require `Authorization: Bearer <accessToken>`, a valid
Revision ObjectId in `:id`, and a JSON body containing exactly the allowed fields:

| Endpoint                              | Example body                                        | Success message        |
| ------------------------------------- | --------------------------------------------------- | ---------------------- |
| PATCH `/api/revisions/:id/complete`   | `{"confidence":0,"expectedVersion":0}`              | `Revision completed`   |
| PATCH `/api/revisions/:id/skip`       | `{"expectedVersion":0}`                             | `Revision skipped`     |
| PATCH `/api/revisions/:id/reschedule` | `{"scheduledFor":"2026-12-01","expectedVersion":0}` | `Revision rescheduled` |

`expectedVersion` is required: use the record's current `__v`. It must be a
non-negative safe integer less than `Number.MAX_SAFE_INTEGER`. Every successful
action increments `__v` exactly once. Only pending revisions may be changed.
Unknown/client-controlled body fields (including `userId`, `problemId`, `status`,
`revisionNumber`, `completedAt` and `__v`) are rejected.

Complete requires finite numeric confidence from 0 through 5, including decimals
and zero. It sets `completedAt` using server time. Skip keeps completion time and
confidence null. Reschedule accepts a real `YYYY-MM-DD` calendar date on or after
the Problem's first solved UTC calendar day and stores UTC midnight. An earlier
day returns **400** with a `scheduledFor` field error. It updates the same pending record
without changing its ID or revision number.

HTTP 200 returns `{ "success": true, "message": "Revision completed", "data": ... }`,
where `data` is the full updated Revision with the same fields as the scheduling
response, its updated state, timestamps and incremented `__v`. The other actions
use the messages listed above. Completion/skipping removes the record from
pending queues while retaining history. No action creates a follow-up revision
or changes Problem confidence, solve dates or learning fields.

| Status | Public message / reason                                                                          |
| ------ | ------------------------------------------------------------------------------------------------ |
| 400    | `Validation failed`: invalid ID/body, missing fields or unknown fields                           |
| 401    | `Authentication required`: missing/invalid authentication                                        |
| 404    | `Revision not found`: missing or foreign Revision                                                |
| 404    | `Problem not found`: missing/deleted/ownerless/foreign parent Problem                            |
| 409    | `Revision state conflict`: stale version or completed/skipped Revision with an accessible parent |
| 500    | `Internal Server Error`: sanitized unexpected failure                                            |

General errors retain `{"success":false,"message":"Revision state conflict","errors":null}`;
validation errors retain their `{field,message}` array. On 409, fetch history and
review the current state/version before retrying. Authentication runs before ID
and body validation. Unknown API routes still return 404 `Route not found`.

Ownership is checked before and after the atomic update. A concurrent parent
deletion may leave an updated, retained Revision while the response is 404;
these checks are not a cross-collection transaction.

## Get revision history

**GET `/api/revisions?problemId=507f1f77bcf86cd799439011`** requires a Bearer
access token. The only query parameter is the required `problemId`. A **200**
response includes all of the caller's revisions for that Problem in ascending
`revisionNumber` order. Each entry has the shape of the scheduled record above.
An owned Problem with no revisions returns:

```json
{ "success": true, "message": "Revision history fetched", "data": [] }
```

Both endpoints return **400** for invalid input or unknown fields, **401** for
missing or invalid credentials, and **404** with `Problem not found` for a
missing, deleted, foreign-owned or ownerless Problem. Deleting a Problem keeps
its revision records in storage and removes access to their history. Unexpected
failures use the standard sanitized **500** response.

## Error format and testing

Application errors retain three properties: `success: false`, a human-readable
`message`, and `errors`. Field validation details are a nonempty array of only
`{ field, message }` objects; general errors use `errors: null`, not an empty array
or a native error object. Successful response contracts are unchanged.

```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [{ "field": "email", "message": "Invalid email address" }]
}
```

Zod details retain their existing messages and dotted field paths, including an
empty path for a root-level issue. Mongoose validation uses the same array shape,
with `Validation failed` as the parent message. Native Mongoose messages are never
forwarded, including the parent `err.message`. Controlled field messages include
`This field is required`, `Invalid option`, `Value is too short`, `Value is too long`,
`Value is below the minimum`, `Value exceeds the maximum`, and `Invalid value type`.
Unknown validation kinds use `Invalid value`. A native detail without a path uses
`field: null`. Rejected values, reasons, native metadata, and stacks are omitted.

General example (404 for missing, other-user, or ownerless Problem records):

```json
{
  "success": false,
  "message": "Problem not found",
  "errors": null
}
```

| Status | General response message or behavior                                                                                                                                      |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `Invalid JSON body` for parse failures; `Invalid request body` for the CREATE body guard; existing invalid-ID `Bad Request` remains                                       |
| 401    | `Invalid email or password` for login; `Authentication required` for protected API credentials                                                                            |
| 404    | `Problem not found`, `Revision not found`, `Topic not found`, or `Parent Topic not found` for inaccessible records; `Route not found` for unmatched API routes or methods |
| 409    | Revision conflicts, `Topic already exists at this level`, `Topic has child Topics`, or `Topic is assigned to Problems`                     |
| 413    | `Request body too large` (existing JSON parser limit: 102,400 bytes)                                                                                                      |
| 415    | `Unsupported request charset` or `Unsupported request encoding`                                                                                                           |
| 429    | Existing endpoint-specific rate-limit message; `Retry-After` and rate-limit headers are preserved                                                                         |
| 500    | `Internal Server Error`; unexpected details are hidden                                                                                                                    |

General responses have `errors: null`. Unsupported or unrecognized internal error
messages are not forwarded blindly. Error normalization leaves the original error
object intact for server-side debugging. No new 403 ownership behavior is added.

The JSON not-found fallback is mounted only under `/api`; non-API routes retain
Express's existing fallback behavior. The removed POST `/api/test` returns JSON
404 with `Route not found`. Paths and query strings are not echoed in the body.

JSON parsing precedes routers, so parser failures can return 400/413/415 before
authentication. Once parsing succeeds, Problem and Topic authentication precedes
validation and the not-found fallback, including for unmatched paths under their
API prefixes. Registration/login rate limiting still precedes their validators. If headers have
already been sent, the error is delegated; a closed connection cannot be promised
a new JSON response.

Task 2 verification on November 18, 2026 passed 9 focused error-handling tests,
68 authentication/Problem regression tests, and all 79 backend tests, with no
failures or skips. Database integration used isolated MongoDB. Checks cover
sanitized Mongoose parent/field errors, invalid CREATE requests without writes,
API-only JSON 404s, parser 400/413/415 responses, and preserved authentication,
ownership, successful responses, and rate-limit headers.

For Postman, use a development database. Check registration succeeds, repeated
normalized emails and invalid proofs return the same generic 400, and repeated attempts
reach 429 with a Retry-After header. Never put passwords in URLs or logs.
Request logs omit query strings. Use HTTPS for deployment.

The [server README](../server/README.md) explains automated tests. The
Checkpoint 2, Stage 3 run on November 17, 2026 passed all 46 tests with isolated MongoDB enabled and none skipped,
including middleware authentication and rejection after deleting a real user.
Ownership is enforced. Ownerless records have not been changed;
there is no automatic assignment or public claim endpoint.

## JWT middleware contract

`authenticate` in `server/src/middleware/auth.middleware.js` expects:

```http
Authorization: Bearer <accessToken>
```

The scheme is case-insensitive. Missing credentials, incorrect schemes, extra
credentials, and malformed compact JWTs return 401. The middleware verifies the
signature using **HS256 only**, and checks configured `JWT_ISSUER`,
`JWT_AUDIENCE`, and expiration. `exp` must be present and numeric; expired tokens
are rejected at the expiration boundary. `sub` must be a string containing a
24-character hexadecimal MongoDB ObjectId. Invalid claims fail before a user query.

The middleware then looks up the user in MongoDB on every authenticated request.
An absent/deleted account returns 401 even if the token is correctly signed and
unexpired. On success it attaches only `{ id, name, email }` from the current
database record to `req.user` and calls the next handler. No password hash is
selected or attached, and extra token claims do not become identity fields.

All authentication rejections have the same **401 Unauthorized** response:

```json
{
  "success": false,
  "message": "Authentication required",
  "errors": null
}
```

Database or JWT configuration failures use **500 Internal Server Error** with
`errors: null`. No verification exception, configuration value, or database detail
is exposed. All five Problem routes and all five Topic routes apply this middleware before
route validators and controllers via `router.use(authenticate)`. Missing/invalid
credentials return 401 before Problem or Topic data access. Global JSON parsing still runs before routers, so
malformed JSON can return 400 before authentication.

After authentication, Problem and Topic services scope their operations to
`req.user.id`. Problem endpoints exclude other users' and ownerless records; Topic
endpoints expose only the caller's Topics. Frontend authentication is unchanged.
Problem and Topic endpoints can return the generic 401 above in addition to their
documented errors. Health, registration, and login remain public.

## Manual Postman testing for JWT middleware

The Checkpoint 3, Stage 2 run on November 18, 2026 passed all 54 tests with isolated
MongoDB enabled and none skipped. Integration checks cover missing/invalid tokens
on all five Problem routes, authenticated CRUD through the existing controllers,
and public health/register/login access.

Use a disposable development database in `server/.env` and start the normal API
from the repository root with `npm run server`. No temporary probe server is needed.

1. With a fresh development email you can access, call the send and verify
   endpoints above. Submit the resulting proof with the registration JSON to
   `POST http://localhost:5000/api/auth/register`. No access token is needed.
2. Log in with `POST http://localhost:5000/api/auth/login`. Save
   `data.accessToken` in a local Postman variable named `accessToken` and save
   `data.user.id` as `userId`.
3. Send `GET http://localhost:5000/api/problems`. Select Authorization > Bearer Token
   and enter `{{accessToken}}`. Expect **200** with the existing problems/pagination
   response containing only that account's problems. This endpoint does not return `req.user`.
4. Exercise POST, GET by ID, PATCH, and DELETE with the same Bearer token and the
   documented request bodies. Omit `userId` on POST; it is assigned from the token.
5. Run the failure cases below against `GET /api/problems`; expect the exact generic
   401 response above. Ensure inherited authorization is disabled when testing a
   missing header, and avoid duplicate Authorization headers.
6. Register and log in a second disposable user with a separate token. Create a
   problem as User A and save its `_id`. With User B's token, verify LIST excludes
   it and GET/PATCH/DELETE by that ID return 404. For PATCH use a valid confidence body.
7. As User B, POST a problem with User A's `userId` in the body: expect 201 with
   User B's ID in the response. As User A, PATCH its own problem with a valid
   learning-field change plus User B's `userId`: expect 400 with the problem
   completely unchanged. Remove `userId` and resend: expect 200 with ownership
   still set to User A. Repeat searches/filters and paginated lists using both tokens;
   each account's records and totals must remain separate.

8. Using User A's token, create a root Topic and a child Topic.
   Test GET list, GET by ID, and PATCH. Verify both Topics belong only to User A.

9. Try creating a duplicate normalized Topic name at the same hierarchy level:
   expect 409. Try self-parenting or creating a hierarchy cycle: expect 400.

10. Create a Problem with multiple owned Topic IDs. Verify GET returns those IDs.
    PATCH with another list to replace the associations, then PATCH with
    `topicIds: []` to clear them.

11. Verify malformed and duplicate Topic IDs return 400, and missing or
    foreign-owned Topic IDs return 404. With User B's token, attempt to access
    User A's Topic and expect 404. Verify Topic deletion is blocked by child
    Topics or Problem references with 409.

| Case            | How to test                                                                                                                     | Expected |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Missing token   | Select No Auth and remove any Authorization header                                                                              | 401      |
| Malformed token | Set `Authorization: Bearer not-a-jwt`, or use `Basic abc`                                                                       | 401      |
| Tampered token  | Change a character in the payload segment of the saved JWT, preserving its signature                                            | 401      |
| Expired token   | Wait at least 15 minutes after login, or use the locally signed expired fixture below                                           | 401      |
| Wrong issuer    | Use a locally signed fixture with a different issuer (below)                                                                    | 401      |
| Wrong audience  | Use a locally signed fixture with a different audience (below)                                                                  | 401      |
| Deleted user    | Log in again; delete only that disposable account in MongoDB Compass by `_id: ObjectId("<userId>")`; resend its unexpired token | 401      |

To create the wrong-issuer, wrong-audience, and expired fixtures quickly, open
another PowerShell terminal in `server/`, set the registered user's ID, and run:

```powershell
$env:RECALL_TEST_USER_ID = '<userId>'
@'
import "dotenv/config";
import jwt from "jsonwebtoken";
import { getJwtConfig } from "./src/config/jwt.js";
const { secret, issuer, audience } = getJwtConfig();
const options = { algorithm: "HS256", subject: process.env.RECALL_TEST_USER_ID, issuer, audience, expiresIn: 900 };
console.log("wrongIssuer:", jwt.sign({}, secret, { ...options, issuer: issuer + "-wrong" }));
console.log("wrongAudience:", jwt.sign({}, secret, { ...options, audience: audience + "-wrong" }));
console.log("expired:", jwt.sign({}, secret, { ...options, expiresIn: -1 }));
'@ | node --input-type=module
Remove-Item Env:RECALL_TEST_USER_ID
```

Use each printed development token as the Problem request's Bearer token. These fixtures
are signed locally with the same key, so issuer/audience failures exercise claim
checks rather than a signature mismatch. Do not paste secrets or real tokens
into online JWT tools, shared Postman environments, or committed files.
All `/api/problems` and `/api/topics` endpoints require a valid token.
`/api/health` and the registration/login endpoints remain public.
