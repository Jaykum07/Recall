# Day 20 — Backend Review and Project Defense Practice

## Goal

Explain how a problem goes from Postman to MongoDB and back. Day 19 brought search, filters, sorting and pagination together. Today’s practice uses one request to review all four. Use the current backend and a local test account.

## Postman Practice

Log in and save `data.accessToken` in a local Postman variable. Choose **Bearer Token** and enter `{{accessToken}}` on the Problem requests. Use the [CREATE example](../api.md#add-a-problem) to add **Two Sum** with difficulty `easy`.

| Try it | Expected result |
| --- | --- |
| Send `GET /api/problems?difficulty=easy&search=sum&sortBy=confidence&order=desc&page=1&limit=1` | 200. The page holds at most one matching problem. The total counts all matches for this user. |
| Change the search to a name this account has never saved | 200. The list is empty and the matching total is zero. |
| Send `GET /api/problems?order=desc` with the token | 400. The error points to `order` because the request needs a sort field. |
| Send the first request again with Postman authorization set to **No Auth** | 401. The Problem controller never runs. |

## Interview Round

**Walk me through the first request.**

> The token tells Recall who is asking. Zod checks the query. The service uses the user ID, difficulty and search text to find matching problems. It sorts those matches and returns one page. It uses the same filter to count them, so the frontend can show how many matches there are.

**If the page contains one problem, how can the total be five?**

> Five problems matched my filter. I asked for one per page. The page length tells me what I can see now, and the total tells me how many I can browse.

## Project Report Work

Draw the request flow from memory. Under the service, draw two arrows. Label one “sorted page” and the other “total matching problems.” After trying the requests, record one actual result beside each expected result. Leave tokens out of screenshots.

**Practice check** — Can I explain why an empty search result gets 200 and a missing token gets 401?
