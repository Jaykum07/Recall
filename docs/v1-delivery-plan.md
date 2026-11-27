# Recall V1 delivery plan — backend first

Updated 27 November 2026. Preserve and update this plan through V1 completion.

## Verified baseline and delivery order

Baseline: `main`, `29c7ca6` — lifecycle HTTP integration. Authentication, owner-scoped
Problem CRUD and learning-field PATCH, validation/data integrity, revision scheduling
and history, atomic lifecycle actions, due/overdue queues and safe API errors are
implemented. Previously reported full backend result: **141 passed, 0 failed,
0 skipped**. The integrated checkpoint below supersedes that result for the current working tree.

| Milestone | Status / acceptance evidence | Remaining work |
| --- | --- | --- |
| 2A — Backend lifecycle HTTP integration | Implemented and reviewed at baseline | Preserve existing contracts |
| Current backend slice — Progress summary | Implemented; focused summary + queue tests: 16 passed, 0 failed, 0 skipped in disposable MongoDB | Code review |
| Integrated backend checkpoint | Full suite: 149 passed, 0 failed, 0 skipped; disposable fresh-database and application-restart checks passed | Review results; startup enforcement and missing/incompatible existing constraints remain separate decisions |
| 2B — Frontend shell/auth/read-only Problems | Paused; earlier uncommitted slice is absent from this checkout and recovery is unverified | Locate/recover prior work before resuming; browser acceptance remains unverified |
| 2C — Problem management and learning journal UI | Paused / not accepted | Implement only after backend checkpoint and scope agreement |
| 2D — Revision workflow UI | Paused / not accepted | Integrate existing manual scheduling, history, lifecycle and queues |
| 2E — Approved progress UI and presentation polish | Paused | Use summary definitions below; approve any additional metrics first |
| 2F — Integrated verification and rehearsal | Pending | Full frontend checks when resumed, integrated regression, build and demo rehearsal |
| Final — Evidence-based release-readiness audit | Pending | Review actual checks, unresolved limitations and deployment readiness |

## Current slice result

`GET /api/progress/summary` authenticates first and rejects all query parameters.
It returns owned existing Problem count, pending due/overdue counts, all-time
completed revision count and one UTC-midnight cutoff. Revision counts require
both Revision ownership and a live owned parent. Completions count records, not
distinct Problems. Due includes overdue. Skipped revisions are excluded.

The queue and summary reuse identical parent-ownership aggregation stages.
Counts stay in MongoDB; no queue-page fetching or application-side counting.
The Problem count and Revision aggregation are separate reads, not a cross-collection
snapshot. Concurrent writes can change the database between reads. No transaction
or startup/migration behavior was added.

Verification command from repository root (PowerShell):

```powershell
$env:MONGOD_BINARY = 'C:\Program Files\MongoDB\Server\8.3\bin\mongod.exe'
node --test server/tests/progress.integration.test.js server/tests/revision.queue.integration.test.js
```

Result: **16 passed / 0 failed / 0 skipped** (two parent tests and fourteen subtests).
MongoDB integration tests actually executed using temporary directories and isolated
local processes; no developer database or `.env` was used. Tests verify authentication,
query rejection, empty accounts, deterministic UTC boundaries, two completions for one
Problem, missing/deleted/foreign/ownerless parent exclusion, foreign Revision exclusion,
agreement with queue totals, HTTP lifecycle changes, unchanged Problem data and safe errors.
Existing queue regression tests also pass. Full regression was subsequently completed below.

## Integrated backend review — 27 November 2026

No confirmed progress-summary defect found. All requested regression cases already
exist, so no additional tests or application changes were made in this review.
Both callers match Revision.userId before the shared live-owned-Problem lookup.
Separate-read consistency remains a documented limitation, not snapshot isolation.

Full suite command from repository root:

```powershell
$env:MONGOD_BINARY = 'C:\Program Files\MongoDB\Server\8.3\bin\mongod.exe'
npm test --prefix server
```

Result: **149 passed / 0 failed / 0 skipped / 0 cancelled**, exit code 0.
All eight disposable MongoDB groups executed: registration, Problem ownership,
Problem authorization, progress summary, revision scheduling/history, lifecycle
HTTP, queues and lifecycle services. The Node test runner reports 79 top-level
tests and 149 tests including subtests. MockTimers emits an experimental warning;
it is not a failure or a skipped check.

Fresh database evidence:
- Revision integration tests inspect all three actual indexes and independently
  exercise unique revision numbers and one pending revision per Problem.
- Invalid query updates are rejected with MongoDB code 121, verifying collection
  state validation rather than only Mongoose document validation.
- Registration integration tests exercise duplicate/concurrent email rejection.

Separate application-restart audit: an inline Node ESM harness launched disposable
MongoDB, then the actual `server/src/server.js` in a separate Node process with a
temporary working directory and explicit test-only environment. No repository
`.env`, configured development database or production database was used. HTTP
registration, login, Problem creation and revision scheduling seeded the database.
Direct database inspection confirmed the unique email index, both Revision unique
indexes, partial pending filter, queue index and installed collection validator.
Duplicate inserts returned 11000; an invalid completed-state update returned 121.

The application process was stopped and a new Node process started against the
same running disposable database. Login, summary and history worked. Stored User,
Problem and Revision documents, indexes and validator options were unchanged;
all constraint rejection checks passed again. **Two audit phases passed** (fresh
start and app restart), separate from the 149 automated tests. Temporary processes
and database files were cleaned up. This was an application restart, not a MongoDB
daemon restart or crash-recovery test.

Still unverified: startup against a pre-existing collection with missing or
incompatible constraints, restricted database permissions, and the actual deployment
database. The server still listens after connection without an explicit global
constraint-readiness gate. No startup changes or migrations were performed.

## Open V1 decisions

- Goals: target definition, period, history and user workflow are not approved.
- Streaks: qualifying activity, timezone and missed-day rules are not approved.
- Analytics beyond this summary: metrics and denominators need approval.
- Problem metadata editing: current PATCH intentionally supports only confidence,
  whatILearned, whatIStruggledWith and mistake. Expanding it is a product decision.
- Database readiness: verify constraints on actual fresh/existing databases before
  claiming deployment readiness; startup enforcement and migrations are separate work.

## V2 backlog

- Adaptive scheduling remains V2; V1 revision scheduling stays manual.
- External coding-platform integrations remain V2 as documented in the root README.

Frontend files and existing stashes were not modified by this backend slice.
