# Day 23 — Problem Ownership, PATCH and API Errors

## Goal

Use two accounts to explain who can change a problem, which fields can change, and what the client sees if a request fails. These backend changes were completed on November 18, 2026.

## What Changed

1. **Ownership.** When I create a problem, the service takes the owner ID from `req.user.id`. For a read, update or delete by ID, MongoDB checks both `_id` and `userId`. The list and its count also use the owner filter.
2. **Learning fields.** The PATCH validator already accepted three text fields, but the service used to save only confidence. The service now saves each supplied field using a dotted path such as `userLearningInfo.mistake`.
3. **Errors.** A field error gives the client a field name and a message. A general error uses `errors: null`. Unexpected database failures get a generic 500 response.

## One Example to Remember

Suppose I want to clear an old mistake and set my confidence to zero. I can send this body to `PATCH /api/problems/:id`.

```json
{
  "userLearningInfo": {
    "mistake": "",
    "confidence": 0
  }
}
```

Both values are intentional. The service checks whether I supplied each field. My earlier `whatILearned` and `whatIStruggledWith` entries stay in place.

## Interview Round

**User B has a valid token and knows the ID of User A’s problem. What happens if B sends this PATCH?**

> Recall gets B’s ID from the token. The update asks MongoDB for a problem with that problem ID and B’s user ID. Nothing matches, so B gets 404. A’s problem stays the same.

**What if A sends `notes` in the same request?**

> The PATCH validator rejects the whole request with 400. Even the valid confidence change in that request never reaches the database.

## Project Report Work

Use three rows in the access-control test table. Give the same problem ID to A and B. Record the expected results for A’s valid update (200), B’s valid update (404), and A’s update with an unsupported field (400). Add a final read as A to show the stored values.

**Evidence** — [Two-user integration tests](../../server/tests/problem-authorization.integration.test.js) · [API error examples](../api.md#error-format-and-testing)
