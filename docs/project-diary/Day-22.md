# Day 22 — Checking the JWT on a Request

## Goal

Explain how Recall knows which user sent a request. The JWT verification middleware was added on November 17, 2026.

## Request Flow

```text
Authorization: Bearer <accessToken>
  → Read the token
  → Verify the HS256 signature, issuer, audience and expiry
  → Read the user ID from the subject claim
  → Find that user in MongoDB
  → Set req.user and continue
```

The subject, called `sub`, must be a valid MongoDB user ID. After the lookup, `req.user` contains only `id`, `name` and `email`. A Problem controller can now pass `req.user.id` to its service.

## Interview Round

**Why look up the user when the token has a valid signature?**

> Imagine I log in and then my account gets deleted. My token might still have ten minutes left. The database lookup tells Recall whether that account still exists. A deleted account gets 401.

**What do issuer and audience mean here?**

> Issuer tells me who issued the token. Audience tells me which client it was issued for. Recall checks both against its configuration.

## Project Report Work

Use the flow above for the middleware diagram. Draw a branch beside “Find that user.” Label one path “account exists → continue” and the other “account deleted → 401.” This shows what the database check adds.

**Code to revisit** — [JWT middleware](../../server/src/middleware/auth.middleware.js) · [Middleware tests](../../server/tests/auth.middleware.test.js)
