# Day 21 — Registration, Login and the Access Token

## Goal

Follow one account from sign-up to its first login. This entry looks back at the authentication work from November 16, 2026.

## What I Built

On registration, Recall checks the request, normalizes the email address and hashes the password with bcrypt. MongoDB stores the hash. The response contains the user's ID, name and email. A second registration with the same email gets 409.

On login, the service finds the account and uses `bcrypt.compare()` to check the password. A successful login returns the safe user details and a signed access token that lasts 15 minutes. I can take `data.accessToken` from this response and use it in Postman.

## Interview Round

**How can Recall check my password later if it only stores a hash?**

> At login I pass the entered password and the stored hash to bcrypt. It tells me whether they match. That gives the service enough information to accept or reject the login.

**What happens if I enter the wrong email? What if only the password is wrong?**

> Both get 401 with “Invalid email or password.” The person trying to log in gets the same answer in both cases.

## Project Report Work

| Endpoint | What the client receives on success |
| --- | --- |
| `POST /api/auth/register` | 201 and safe account details |
| `POST /api/auth/login` | 200, safe account details and an access token |

Use this table in the authentication section. For the demo, explain where the token comes from and show a placeholder wherever its value would appear.

**Code to revisit** — [Authentication service](../../server/src/services/auth.service.js) · [Token service](../../server/src/services/token.service.js)
