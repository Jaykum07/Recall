# Day 24 — Problem Validation and Stable List Results

## Goal

Make sure the data I save makes sense and the problems I browse appear in a predictable order. Task 3 was committed on November 19, 2026, in `8704945`.

## What I Learned

| Input | What Recall does |
| --- | --- |
| A problem link with spaces around it | Trims it and checks for an absolute HTTP or HTTPS URL with a hostname. The link can be up to 2,048 characters. |
| Tags `[" DP ", "DP", "dp"]` | Stores `["DP", "dp"]`. It removes exact duplicates and keeps case. Each tag can have 1–50 characters after trimming, with up to 20 entries on input. |
| First solved on `2028-02-29`, last solved at `2028-02-29T05:30:00+05:30` | Accepts both. The date alone means midnight UTC. The second value is that same instant in another timezone. |
| A search for `C++` | Looks for those three characters in the problem name, ignoring case. The plus signs are part of the name. |

The dates must be real calendar dates, and the last solve must be at or after the first. A future date is allowed. An invalid URL, tag list or date is caught before CREATE calls the database.

## Interview Round

**Two problems have the same confidence. Which appears first?**

> For an ascending confidence sort, the smaller `_id` comes first when confidence is equal. For descending order, the larger `_id` comes first. Each ID is unique, so the tie has one answer even when the two problems fall on different pages.

**What happens when I ask for a page past my last problem?**

> I get 200 and an empty list if the offset is within the allowed range. The offset is `(page - 1) * limit`. At a limit of 100, page 1001 skips exactly 100,000 records and is allowed. Page 1002 goes over the cap and gets 400.

## Project Report Work

For the testing chapter, use the recorded Task 3 results. The focused run covered the Problem API and direct model writes. The full run also checked earlier features, including authentication and ownership.

| Run with isolated MongoDB | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| Focused Problem integration tests | 26 | 0 | 0 |
| Complete backend suite, including the focused tests | 85 | 0 | 0 |

**In my own words** — “One test searches for a name containing `C++`. Two users have the same name saved. The response contains only the caller’s problem, and the total is one. That checks the search text, ownership and count in a single example.”

**Code to revisit** — [Shared field rules](../../server/src/validators/problem-fields.js) · [List service](../../server/src/services/problem.service.js)
