# Recall

A simple way to keep track of DSA problems and build a regular revision habit.

## About the project

I am building Recall as my college major project. I wanted one place to save the
DSA problems I solve, organize them by topic, and keep track of what I learn. The
goal is to make it easier to revisit problems, remember mistakes, and plan revisions.

## Features and progress

| Feature                                  | Current status                                                                                                    |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| User registration                        | Backend completed and tested                                                                                      |
| Login API                                | Returns a signed access token and safe user details                                                               |
| JWT authentication                       | Token issuance and verification complete; all Problem and Topic routes require a Bearer token                     |
| Private problems for each user           | Authenticated ownership enforced across all Problem APIs                                                          |
| Problem management                       | Owner-scoped CRUD; PATCH supports learning fields and Topic associations; other metadata editing is not supported |
| Topic management                         | Owner-scoped Topic CRUD, parent-child hierarchy, and duplicate-name protection at each hierarchy level            |
| Problem-topic associations               | A Problem can reference multiple Topics owned by the authenticated user; associations can be replaced or cleared  |
| Search, filters, sorting, and pagination | Owner-scoped literal search, tag filtering, and deterministic pagination verified with isolated MongoDB           |
| Learning fields and mistakes             | PATCH persists confidence, whatILearned, whatIStruggledWith, and mistake                                          |
| Revision tracking                        | Scheduling, history, complete/skip/reschedule, and due/overdue APIs implemented                                   |
| Progress summary                         | Authenticated Problem, due, overdue, and completed-revision counts implemented                                    |
| Frontend                                 | Responsive application shell with Dashboard, Problems, Topics, Revisions, and Progress placeholders               |
| Goals, streaks, and further analytics    | Open V1 scope decisions; not implemented                                                                          |

Frontend routes are defined in `client/src/app`, with shared shell components in
`client/src/components/layout`.
Feature modules will be organized under `client/src/features` as they are implemented.
Authentication and learning workflows are pending in the frontend. See the
[backend README](server/README.md) for backend setup and testing, and the
[API reference](docs/api.md) for request and response contracts.

Problem and Topic APIs require authentication. New Problems and Topics take
`userId` exclusively from the authenticated identity; client-supplied ownership
fields cannot assign resources to another account. A Problem can reference only
Topics owned by its authenticated user. Health, registration, and login remain
public.

## Technologies used

- React, Vite, and Tailwind CSS
- Node.js and Express.js
- MongoDB and Mongoose
- Zod for input validation
- bcrypt for password hashing
- jsonwebtoken for signed access tokens

## Project structure

```text
Recall/
  client/   React frontend
  server/   Express backend, models, services, validators, and tests
  docs/     API reference and project notes
```

## Requirements

- Node.js and npm (tested with Node.js 22.23.2)
- A MongoDB database for local development

## Installation and setup

From the project root, install the dependencies:

```sh
npm ci
npm ci --prefix client
npm ci --prefix server
```

Copy `server/.env.example` to `server/.env`. Set your development database URL and
JWT settings:

```dotenv
PORT=5000
MONGO_URI=mongodb://127.0.0.1:27017/recall_dev
JWT_SECRET=<hex-encoded-secret-generated-locally>
JWT_ISSUER=recall-api
JWT_AUDIENCE=recall-client
```

This example uses local MongoDB. Replace the URL if you use another development
database. Keep `.env` and real credentials out of Git.

Login requires a JWT secret made from at least 32 cryptographically random bytes,
encoded as hex (64 or more hex characters), plus a nonempty issuer and audience.
Generate it locally using the PowerShell command in the
[server README](server/README.md). The placeholder above is intentionally invalid.
Tokens use HS256 and expire in 15 minutes. Missing or invalid JWT settings cause
login to return a generic 500 response without a token.

## Run the project

Use a transaction-capable MongoDB replica set and run the database provisioning
command with a deployment identity before starting the applications:

```sh
npm run provision:database --prefix server
```

See the [backend README](server/README.md) for required permissions, existing-data
checks, and the deployment sequence.

Start both apps from the project root:

```sh
npm run dev
```

Or run them in separate terminals:

```sh
npm run client
npm run server
```

The frontend normally runs at `http://localhost:5173`. The API uses
`http://localhost:5000` with the settings above. The server connects to MongoDB
before it starts listening.

The frontend API base URL defaults to `http://localhost:5000/api`. To use a
different backend, copy `client/.env.example` to `client/.env` and set
`VITE_API_BASE_URL` to its HTTP or HTTPS API base URL. Restart Vite after changing it.

## Backend development status

The backend currently supports registration, login, JWT authentication, owner-scoped
Problem CRUD, Topic management, Problem-topic associations, revision scheduling and
lifecycle operations, due/overdue queues, and an authenticated progress summary.

Topic names are trimmed and normalized for case-insensitive uniqueness per user and
parent Topic. Parent references must belong to the same user, and hierarchy cycles
are rejected. Topic deletion is blocked while child Topics exist or while any Problem
references the Topic; deletion does not cascade.

Problem creation accepts an optional `problemInfo.topicIds` array and defaults it to
empty. PATCH replaces the entire association list when `topicIds` is supplied, and
`topicIds: []` clears it. Malformed or duplicate IDs return 400; missing or
foreign-owned Topic IDs return 404. Problem listing does not currently provide a
Topic filter.

The latest recorded full backend run passed 189 tests, with 0 failures and 0 skips,
using isolated MongoDB for database integration tests. Run the suite using the
instructions in [server/README.md](server/README.md) to verify your local checkout.

V2 is separate. External coding-platform integrations are not part of V1.
