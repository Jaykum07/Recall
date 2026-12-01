# Recall Backend

This is the backend for Recall. It handles user registration, login credential
verification, JWT issuance and verification, and APIs for saving, organizing, and revising DSA problems. Users can create
hierarchical Topics and associate multiple owned Topics with a Problem. Login
returns a signed access token; reusable JWT verification middleware is implemented.
Problem and Topic APIs require Bearer authentication and enforce per-user ownership.

## Technologies used

- Node.js and Express.js
- cors for browser API access
- MongoDB and Mongoose
- Zod, bcrypt, and express-rate-limit
- jsonwebtoken for signed access tokens
- Node's test runner and Supertest

## Folder structure

```text
server/
  src/
    config/        Database connection, JWT, and OTP configuration
    controllers/   Request and response handling
    middleware/    CORS, JWT authentication, error handling, and authentication request limits
    models/        User, Problem, Topic, Revision, and OTP challenge schemas
    routes/        Auth, Problem, Topic, Revision, Progress, and health endpoints
    services/      Authentication, Problem, Topic, Revision, and Progress operations
    validators/    Request and field validation
    app.js         Express app setup
    server.js      Database connection and server startup
  tests/           Unit and isolated-MongoDB integration tests for auth, Problems, Topics, Revisions, and Progress
```

## Install and configure

Run this from the project root:

```sh
npm ci --prefix server
```

Copy `server/.env.example` to `server/.env` and set:

```dotenv
PORT=5000
MONGO_URI=mongodb://127.0.0.1:27017/recall_dev?replicaSet=rs0
JWT_SECRET=<hex-encoded-secret-generated-locally>
JWT_ISSUER=recall-api
JWT_AUDIENCE=recall-client
CORS_ALLOWED_ORIGINS=http://localhost:5173
```

`PORT` is the API port. `MONGO_URI` is your development database URL. The example
assumes a locally initialized single-member replica set named `rs0`. Never commit
real credentials or `.env`.

Generate a secret locally from the project root. This PowerShell command captures
it in a variable without printing it:

```powershell
$recallJwtSecret = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"
```

Use that value for `JWT_SECRET` in `server/.env`; do not share it or commit it.
The secret must be hex-encoded, have an even length of at least 64 characters
(32 decoded bytes), and cannot consist of one repeated byte. Randomness cannot
be established from length or format alone: use the generator, not a passphrase.
`JWT_ISSUER` identifies this API and `JWT_AUDIENCE` identifies its intended client.
Both must be nonempty strings of at most 256 characters without whitespace.
The example identifiers above are suitable for development.

The signing algorithm is explicitly HS256; expiry is fixed at 900 seconds.
Configuration is checked when issuing a token after valid credentials. Missing
or invalid settings return a generic 500 without a token or configuration details.
Registration and invalid-credential responses do not depend on JWT settings.
Restart the server after changing `.env`.

### OTP foundation configuration

The OTP foundation uses two independent hex-encoded secrets of at least 32
random bytes. `OTP_HMAC_SECRET` protects OTP digests, and
`EMAIL_RATE_LIMIT_HMAC_SECRET` protects email rate-limit keys. Generate
each secret separately without printing it:

```powershell
$recallOtpSecret = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"
$recallEmailRateLimitSecret = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"
```

Use those values for the matching variables in `server/.env`. Do not share or
commit them. The values must be valid even-length hex, contain at least 64 hex
characters, differ from each other, and not consist of one repeated byte. Format
checks cannot prove randomness, so generate each value independently as above.
The configuration helper validates these settings when called. Startup and login
do not require them. The email send and verification steps require them.

The registration OTP email adapter selects `EMAIL_PROVIDER=emailjs` or `resend`.
An unset selector defaults to Resend for existing deployments. Only the selected
provider's settings are validated. For local EmailJS use, set `EMAILJS_SERVICE_ID`,
`EMAILJS_TEMPLATE_ID`, `EMAILJS_PUBLIC_KEY`, and `EMAILJS_PRIVATE_KEY` in
`server/.env`. Configure the template recipient as `{{to_email}}` and include
`{{otp_code}}` and `{{expires_in_minutes}}` in its content. Explain that the code
expires after 10 minutes, that the newest code should be used, and that it must
not be shared. Disable email history in the EmailJS template settings before
using it, because history can retain template variables including the OTP. The
application cannot verify that dashboard setting. Enable private-key authorization
in the EmailJS account security settings. Keep all keys on the server.

For production, select `EMAIL_PROVIDER=resend` and set `EMAIL_PROVIDER_API_KEY`
and `EMAIL_FROM`. Set `EMAIL_FROM` to an address at a sender domain you own and
have verified in Resend, for example `Recall <verify@example.com>`. Add the key
and sender to `server/.env` without committing them. Provider configuration is
validated when the adapter is called, so the existing application can start
without it. Both adapters wait at most eight seconds and do not automatically
retry. The EmailJS SDK does not expose request cancellation, so an in-flight
request can complete after the timeout and its delivery outcome is uncertain.
EmailJS failures retain the challenge. Resend uses a challenge-specific
idempotency key. Resend retains idempotency keys for 24 hours. A later retry for
the same challenge must use the same recipient, code, and sender. The adapter
does not automatically retry. Provider acceptance does not guarantee delivery to
the inbox. New users request a code, verify it, and submit the resulting proof
with name, email, and password to register.

OTP challenges have a unique normalized email and a TTL cleanup date. Their
database collection validator keeps the cleanup date at or after any proof
expiry. Verification explicitly checks OTP expiration because TTL deletion is
asynchronous. A correct code produces a registration proof valid for 10 minutes.
Only its hash is stored. Five incorrect attempts exhaust the challenge.
Registration consumes the unexpired proof and creates the verified User in one
MongoDB transaction. Duplicate emails and invalid proofs receive the same generic
400 response. Existing users can still log in without an `emailVerifiedAt` value.
Use a transaction-capable replica set in local development and an appropriate
replica-set topology in production.

The OTP rate-limit middleware uses shared MongoDB counters for both
hourly and daily windows. Send limits are 5 per email and 10 per IP per hour,
and 10 per email and 30 per IP per day. Verify limits are 10 per email and 30
per IP per hour, and 20 per email and 100 per IP per day. Email keys are HMACs
of validated, normalized addresses. IP limits return 429, while email suppression
uses the shared generic send or invalid-verification response. Store and OTP
configuration errors fail closed. The send endpoint uses the generic response
helper. Verification uses the generic invalid-code response for email suppression.

### Browser access

Set `CORS_ALLOWED_ORIGINS` to a comma-separated list of approved frontend
origins. Use the exact scheme, host, and port shown in the browser's origin.
Entries must be HTTP(S) origins without paths, trailing slashes, or wildcards.
Invalid entries prevent startup. An unset or empty list denies requests that
include an `Origin` header.

Run `npm run client` and `npm run server` from the project root. The Vite frontend
typically opens at `http://localhost:5173` and can call `http://localhost:5000/api`
with the settings above. Add the exact origin if Vite uses a different port or
you open it via `127.0.0.1`. In production, set the variable to the deployed
frontend's HTTPS origin, for example `https://recall.example.com`, and list only
the origins needed in that environment.

Approved browser requests can send `Authorization` and JSON `Content-Type`.
The API answers approved preflights with 204 and enables credentialed CORS for
approved origins, ahead of any future HttpOnly refresh-cookie support.
Unapproved origins receive 403. Requests without `Origin`, such as typical
Postman and server-to-server calls, proceed normally. Protected routes still
require a valid Bearer token. See the [CORS API contract](../docs/api.md#browser-access-and-cors).

## Available endpoints

| Method | Endpoint                                 | Purpose                                                                                      |
| ------ | ---------------------------------------- | -------------------------------------------------------------------------------------------- |
| POST   | `/api/auth/register`                     | Create an account                                                                            |
| POST   | `/api/auth/login`                        | Verify credentials and return an access token and safe user details                          |
| POST   | `/api/auth/verification/send`            | Request a registration email verification code                                               |
| POST   | `/api/auth/verification/verify`          | Verify a code and receive a short-lived registration proof                                   |
| GET    | `/api/health`                            | Check that the API responds                                                                  |
| GET    | `/api/progress/summary`                  | Authenticated owned Problem, due, overdue and completed-revision counts; no query parameters |
| POST   | `/api/problems`                          | Add a problem                                                                                |
| GET    | `/api/problems`                          | List, search, filter, sort, and paginate problems                                            |
| GET    | `/api/problems/:id`                      | Get one problem                                                                              |
| PATCH  | `/api/problems/:id`                      | Update supported learning fields and/or replace Topic associations                           |
| DELETE | `/api/problems/:id`                      | Delete a problem                                                                             |
| POST   | `/api/topics`                            | Create a Topic                                                                               |
| GET    | `/api/topics`                            | List the authenticated user's Topics                                                         |
| GET    | `/api/topics/:id`                        | Get one owned Topic                                                                          |
| PATCH  | `/api/topics/:id`                        | Update Topic name, description, or parent                                                    |
| DELETE | `/api/topics/:id`                        | Delete an unreferenced Topic without children                                                |
| POST   | `/api/revisions`                         | Schedule one revision for an owned Problem                                                   |
| GET    | `/api/revisions?problemId=<id>`          | Read that Problem's revision history in number order                                         |
| GET    | `/api/revisions/due?page=1&limit=10`     | Pending revisions scheduled on or before UTC midnight today                                  |
| GET    | `/api/revisions/overdue?page=1&limit=10` | Pending revisions scheduled before UTC midnight today                                        |
| PATCH  | `/api/revisions/:id/complete`            | Complete a pending revision with confidence                                                  |
| PATCH  | `/api/revisions/:id/skip`                | Skip a pending revision                                                                      |
| PATCH  | `/api/revisions/:id/reschedule`          | Change a pending revision's scheduled date                                                   |

Every Problem and Topic endpoint requires `Authorization: Bearer <accessToken>`.
Health, registration, and login remain public. The Problem integration tests cover
CREATE validation, literal search, matches-any tag filtering, deterministic
pagination, two-user ownership, and Topic association rules against isolated
MongoDB. See the [API reference](../docs/api.md).

## Revision foundation

All Revision endpoints authenticate before validating input. Scheduling takes
an owned Problem ID and a strict calendar date, stored at midnight UTC. A new
record has immutable `userId`, `problemId` and positive `revisionNumber`, a
`scheduledFor` date, `pending` status, null `completedAt` and `confidence`,
timestamps and Mongoose's version key. The model also represents skipped and
completed history. Only completed records have a completion instant and numeric
confidence from 0 through 5. These fields belong to the Revision.

The deployment provisioning command installs the state validator and indexes for
unique numbers, one pending row per Problem, and owner/status/date ordering. The service uses
the highest stored number plus one. The database arbitrates simultaneous writes.
History checks both owner IDs and requires a live parent. Deleting a Problem
retains its revision rows. See the [requests, responses and errors](../docs/api.md#schedule-a-revision).

Revision queues accept `page` (default 1) and `limit` (default 10, maximum 100),
with a maximum offset of 100000. They sort oldest first, then by `_id`, and filter
both Revision and parent Problem ownership before paging and counting. Due
includes overdue; the cutoff is UTC midnight. Deleted/ownerless/foreign parents
are excluded while stored history remains intact.

Lifecycle PATCH endpoints authenticate, validate the ID and strict action body,
then call the existing owner-scoped atomic services. All require `expectedVersion`
equal to the record's `__v`; success increments it once and returns HTTP 200 with
the updated Revision in `{ success, message, data }`.
Complete also requires confidence 0–5 (zero and decimals are valid); skip keeps
completion fields null; reschedule requires a strict calendar `scheduledFor`
date stored at UTC midnight, including past/future dates. Only pending records
can change. No action schedules another revision or updates Problem learning data.
Missing/foreign Revisions return 404 `Revision not found`; inaccessible parents
return 404 `Problem not found`; stale/terminal records with accessible parents
return 409 `Revision state conflict`. See the [lifecycle contract](../docs/api.md#revision-lifecycle).

## API error responses

Errors use `{ success: false, message, errors }`. Field validation details are
an array of only `{ field, message }`; general errors use `errors: null`.
Zod field arrays are preserved. Native Mongoose validation becomes a safe array
with parent message `Validation failed` and controlled field messages. Neither
native parent/field messages nor rejected values, reasons, or metadata are exposed.

`src/middleware/error.middleware.js` normalizes errors centrally, validates status
codes, handles known parser errors, and delegates if headers were already sent.
Unknown messages are not forwarded blindly; unexpected failures remain generic
500 responses. The original error is not mutated. Existing 401 responses and
429 bodies/headers remain unchanged, as do successful API responses.

`app.js` has an `/api`-scoped JSON 404 fallback (`Route not found`); non-API routing
is unchanged. Problem services use `Problem not found` for missing, foreign-owned,
and ownerless records.
CREATE returns 400 `Invalid request body` for missing, unparsed, or array bodies.
Its Zod validator checks HTTP(S) URLs, normalizes tags, and checks solved dates
before the controller passes the parsed body to the service. The model also
checks these fields for direct document writes.

For API requests that pass CORS, JSON parsing runs before routing. Malformed JSON
returns sanitized 400 `Invalid JSON body`, oversized JSON retains 413, and
unsupported charset/encoding retains 415. The parser limit remains 102,400 bytes.
These errors can precede authentication; otherwise protected Problem routes
authenticate before validation or route fallback.
See the [API error reference](../docs/api.md#error-format-and-testing) for examples.

Task 2 verification on November 18, 2026 passed 9 focused error tests, 68 existing
authentication/Problem regression tests, and all 79 backend tests with isolated
MongoDB enabled and none skipped. Tests verify native error sanitization, API-only
fallback behavior, parser statuses, and invalid CREATE requests without writes.

## Run the server

Before starting the server, provision the database as described below. From the project root:

```sh
npm run server
```

To run without automatic restarts:

```sh
npm start --prefix server
```

Before a new deployment or schema change, stop all application writers, back up
the database, and run the complete provisioning command with a deployment identity
against the same database as the backend:

```sh
npm run provision:database --prefix server
```

The repeatable command creates missing collections and indexes, installs a missing
OTP or Revision validator after checking existing documents, and verifies the
result. It rejects incompatible validators or indexes and unexpected TTL indexes.
It never drops indexes or replaces a nonempty incompatible validator. It may
create earlier missing objects before reporting a later problem, so inspect the
reported collection and index, preserve or repair the existing data and metadata
through a reviewed migration, and rerun it. No migration runs at startup.

The deployment identity needs `listCollections`, `listIndexes`, `find`,
`createCollection`, `createIndex`, and `collMod` privileges for the database.
The runtime identity needs `listCollections` and `listIndexes` for readiness,
and the document read, insert, update, and delete privileges required by the
application and its transactions. It does not need collection or index creation
or `collMod` privileges. Test the selected role against the deployment topology.

Each server checks all collections, required indexes and validators before
listening. Disconnecting invalidates readiness; reconnection rechecks metadata
without DDL. API requests other than health return 503 until verification
succeeds. If verification fails, fix the reported deployment issue and restart or
reconnect to trigger a new check. Cached readiness cannot detect arbitrary schema
changes on an active connection. Coordinate schema changes across all instances
and reverify before resuming traffic.

The inventory consists of `users` (unique email), `problems` (userId), `topics`
(unique userId/parentTopicId/normalizedName), `revisions` (unique problemId and
revisionNumber, one pending revision per problem, user/status/date queue, and
state validator), `otpchallenges` (unique email, cleanupAt TTL, and cleanup
validator), and `auth_rate_limits` (resetTime TTL). Every collection has the
MongoDB `_id_` index. Both TTL indexes use `expireAfterSeconds: 0`.

Login and registration each allow 20 requests per IP per 15 minutes. Their
separate counters use the existing MongoDB connection and are shared across
backend instances using the same database. Expired windows reset on the next
request, and a TTL index eventually removes expired counters. If the rate-limit
store is unavailable, these requests fail closed with a generic 500 response.
Express does not trust forwarded IP headers by default. A reverse-proxy deployment
must explicitly configure its trusted proxies before using forwarded client IPs.

## Run tests

From the project root:

```sh
npm test --prefix server
```

MongoDB-dependent tests are skipped unless `MONGOD_BINARY` is set.
To include them, point that variable to your local `mongod` executable. For example,
in PowerShell (replace the path with yours):

```powershell
$env:MONGOD_BINARY = 'C:\Program Files\MongoDB\Server\8.2\bin\mongod.exe'
npm test --prefix server
```

Set this variable in your terminal, not in `.env`. The tests do not read or use
the application's `MONGO_URI`. Each integration suite starts its own loopback-only
MongoDB process on a random local port with a temporary data directory. The shared
fixture initializes a single-member replica set and waits for primary readiness
before connecting Mongoose. After each test, it stops the process and removes the
temporary directory. The transaction integration test verifies multi-document
transaction commit and rollback.

MongoDB multi-document transactions require a replica set or sharded cluster.
Production deployment needs an appropriate replica-set topology for availability
and transaction support.

The latest recorded full backend run passed 258 tests with 0 failures and 0 skips,
with isolated MongoDB enabled. Earlier checkpoint runs below are retained as historical
verification milestones.

The Checkpoint 2, Stage 3 run on November 17, 2026 passed all 46 tests with isolated MongoDB
enabled and none skipped.
They cover registration, password hashing, validation, duplicate emails, safe
errors, request limits, and exclusion of query strings from request logs. The
database test also checks saved accounts after reconnecting and confirms an
existing ownerless problem fixture stays unchanged. Login tests cover successful
verification, incorrect passwords, unknown emails, invalid input, safe response
fields, hidden-hash retrieval, generic errors, and a separate login rate limit.
JWT tests verify signatures, minimal claims, the 15-minute expiry boundary,
configuration failures, and that invalid credentials never call the signer.
Tests generate temporary random signing keys and never read your `.env`.

## Problem ownership schema

Checkpoint 3, Stage 1 adds this field in `src/models/problem.model.js`:

```js
userId: {
  type: mongoose.Schema.Types.ObjectId,
  ref: "User",
  required: true,
  index: true,
}
```

The ascending `{ userId: 1 }` index is non-unique: one user may own many problems.
`ref` enables population; it does not check that the user exists or enforce access.
The schema requirement applies to normal Mongoose document validation, including create
and save. There is no default, backfill, migration, or database collection validator.
Existing ownerless documents remain readable directly through the model/database
and unchanged in storage. Saving one normally
fails validation until an explicit owner is supplied; query updates only validate
the affected paths, so this is not a blanket ownership requirement for every write.

Checkpoint 3, Stage 3 enforces ownership in the controllers and services:

- Controllers pass `req.user.id` as a separate argument to every Problem service.
- CREATE accepts only problem content and sets `userId` from that trusted argument.
  Client-supplied `userId`, ownership aliases, and `_id` are ignored. Omit `userId`
  from the request body; the schema requirement is fulfilled by the service.
- LIST starts with an ObjectId owner filter before search, filters, sorting, and
  pagination; aggregation and `countDocuments` share that filter.
- GET, UPDATE, and DELETE use `{ _id: id, userId }`. Writes are scoped in the
  database operation itself. Missing, other-user, and ownerless records return 404.
- UPDATE supports the four allowed `userLearningInfo` fields and
  `problemInfo.topicIds`. Supplied Topic IDs must belong to the authenticated
  owner. The service builds dotted-field `$set` operations only for supplied
  fields. Omitted fields remain unchanged; `topicIds: []` clears all associations.
  Confidence accepts 0–5, and learning-text fields allow up to 1,000 characters.
  The top-level body and both nested objects are strict: unsupported fields, including ownership fields
  and `notes`, return 400 before the update query. The owner-scoped atomic write
  and Mongoose validators are retained.

Ownerless records stay in MongoDB without assignment or migration and are excluded
from every user's API access and counts. The schema's `ref` alone is not an access
control; the scoped service queries enforce it. No frontend change is included.

`tests/problem-ownership.integration.test.js` uses isolated MongoDB to verify
creation with a real user reference, population, multiple problems per user, the
actual non-unique index, missing/null/malformed IDs, and preservation of a legacy
ownerless record after model initialization and a rejected save.
The Checkpoint 3, Stage 1 run on November 17, 2026 passed all 50 tests with both
isolated database tests enabled and none skipped.

## Topic management and Problem associations

`src/models/topic.model.js` stores Topics with an owning `userId`, a trimmed `name`,
a generated lowercase `normalizedName`, an optional `description`, and an optional
`parentTopicId`. A Topic belongs to one user. `normalizedName` is excluded from
ordinary Topic queries and is not accepted from API clients. The CREATE controller
returns the newly created Mongoose document directly, so its response may include
the generated `normalizedName`; treat it as read-only.

The unique compound index is `{ userId: 1, parentTopicId: 1, normalizedName: 1 }`.
This makes names case-insensitively unique for one user at the same hierarchy level.
Different users can use the same name, and the same user can reuse a name beneath
different parents. GET `/api/topics` returns a flat, name-sorted list with
`parentTopicId` references; it does not build a nested tree.

The five routes are mounted at `/api/topics`, and `router.use(authenticate)` runs
before their validators and controllers:

- `POST /api/topics` creates a root or child Topic. `name` is required (2–50
  characters); `description` is optional/nullable (up to 500 characters); and
  `parentTopicId` is optional/nullable.
- `GET /api/topics` lists only the authenticated user's Topics.
- `GET /api/topics/:id` reads one owned Topic.
- `PATCH /api/topics/:id` accepts a nonempty subset of `name`, `description`, and
  `parentTopicId`; `parentTopicId: null` moves the Topic to the root level.
- `DELETE /api/topics/:id` deletes only a Topic with no children and no Problem
  references. Deletion does not cascade.

Parent Topics must belong to the same user. Self-parenting and hierarchy cycles
return 400. Duplicate normalized names at one hierarchy level return 409. Missing
or foreign Topics return 404. Deletion returns 409 when child Topics exist or when
any Problem in the database references the Topic, including a Problem owned by
another user. Topic creation, updates, and deletion use replica-set transactions and
a per-user coordination write to serialize hierarchy changes across API instances.
They require transaction-capable MongoDB and write access to the owning User. The
existing unique Topic index must be present. The transaction checks Problem
references, but Problem association writes do not share this coordination point,
so a concurrent association can still race Topic deletion.

The Problem schema defines `problemInfo.topicIds` as an ObjectId array referencing
`Topic`, defaulting to `[]`, with a duplicate-ID model validator. The Problem
validators accept an optional array of 24-character hexadecimal ID strings and
reject duplicate IDs case-insensitively. The service then confirms that every ID
belongs to the authenticated owner before creating or updating a Problem. A
missing or foreign-owned Topic returns 404 `Topic not found`.

CREATE accepts multiple owned Topic IDs. PATCH can update Topic associations alone
or together with supported learning fields. Supplying `problemInfo.topicIds`
replaces the entire array; an empty array clears all associations, while omitting
the field preserves the existing associations. The service uses an owner-scoped
atomic Problem update. The current Problem list query does not support filtering
by Topic ID, and Problem responses contain Topic IDs rather than populated Topic
objects.

Relevant tests include `topic.test.js`, `topic.validator.test.js`,
`topic.integration.test.js`, `topic-service.integration.test.js`,
`problem-authorization.integration.test.js`, and
`problem-ownership.integration.test.js`. With `MONGOD_BINARY` configured, these
exercise model constraints, validator behavior, owner isolation, hierarchy cycle
prevention, duplicate names, deletion restrictions, multiple associations,
replace/clear semantics, and rejection of foreign or malformed Topic IDs.

## JWT verification middleware

`src/middleware/auth.middleware.js` exports `authenticate`. In Checkpoint 3,
Stage 2, `src/routes/problem.routes.js` applies `router.use(authenticate)` before
all five Problem route declarations, their validators, and their controllers.
`src/routes/topic.routes.js` applies the same middleware before all five Topic routes.
Health, registration, and login are mounted separately and remain public. The
controllers and services enforce ownership after authentication succeeds.

1. Read `Authorization: Bearer <token>` (case-insensitive scheme; one credential).
2. Verify with the decoded configured secret and `algorithms: ["HS256"]`, the
   configured issuer and audience, and expiration checking enabled.
3. Require a finite numeric `exp` and a string `sub` that is a 24-digit hex MongoDB ID.
4. Query MongoDB for that ID, selecting only `_id`, `name`, and `email`.
5. Reject absent/deleted users; otherwise set `req.user = { id, name, email }`
   from the current database record and call `next()`.

Missing, malformed, invalid, expired, or deleted-user credentials all return
401 with `{ "success": false, "message": "Authentication required", "errors": null }`.
Configuration and database failures return the existing generic 500 response.
No token, password hash, or internal error is returned. The JWT must contain an
expiration; merely omitting `exp` cannot create a non-expiring accepted token.

Middleware tests cover all required rejection cases, missing claims, invalid
subjects, HS384 and unsigned tokens, future `nbf`, safe identity fields, and
generic infrastructure failures. The isolated database test authenticates a
real login token, deletes that account, and checks the same token returns 401.
The isolated registration integration test also checks missing/invalid tokens on
all five Problem routes before Problem database calls, successful CRUD through the
existing controllers with a login token, and public health/register/login access.
Topic HTTP integration tests additionally verify that Topic routes reject missing
credentials and prevent cross-user Topic reads and deletes.
The Checkpoint 3, Stage 2 run on November 18, 2026 passed all 54 tests with isolated
MongoDB enabled and none skipped.
`tests/problem-authorization.integration.test.js` registers and logs in two users,
checks cross-user and ownerless denials, ignores spoofed CREATE ownership,
rejects spoofed PATCH ownership,
and verifies owner-scoped filters, search, every supported sort, pagination, and counts.
The Checkpoint 3, Stage 3 run on November 18, 2026 passed all 62 tests with all three
isolated MongoDB integration fixtures enabled and none skipped.
PATCH tests also cover each supported field independently, combined updates,
omitted-field preservation, empty text, confidence boundaries, 1,000-character
limits, invalid values and unsupported fields. Invalid bodies never reach the
update operation, and database snapshots confirm no Problem records change.
The Phase 1 PATCH verification passed all 17 targeted integration tests and all
66 backend tests with isolated MongoDB enabled and none skipped.
See [manual Postman testing](../docs/api.md#manual-postman-testing-for-jwt-middleware)
for requests against the authenticated Problem API.

Login normalizes the email, retrieves the account's hidden password hash only
for verification, and checks the password with `bcrypt.compare()`. Success
returns a user containing only `id`, `name`, and `email`, alongside `accessToken`.
The token contains only `sub` (the user's MongoDB ID), `iss`, `aud`, `iat`, and
`exp`; it contains no name, email, password, or password hash. Unknown emails and wrong passwords both
return 401 with `Invalid email or password`. No password or hash is returned.

The dependency audit during this stage reported 7 issues in existing dependencies
(2 moderate, 4 high, 1 critical); none was reported for jsonwebtoken. Dependency
remediation is separate from this JWT issuance change.
