# Recall V1 — Daywise Interview Practice and Project Report Work

Pick one row. Answer the question out loud before opening the diary entry. Give one Recall example, then do the small report task in the last column. Over time, those pieces form the design, implementation and testing sections of the report.

## Days 1–8 — From the Idea to the First Saved Problem

| Day | Interview question | Project report work |
| --- | --- | --- |
| [01 · Project planning](day-01.md) | Why would a student save a problem after already solving it? | Write the problem statement in three sentences. Use remembering a mistake in Two Sum as the example. |
| [02 · Data modeling](day-02.md) | If one user saves ten problems, where does each problem keep its owner ID? | Draw one User connected to many Problems. Put planned revision features under future work. |
| [03 · Mongoose schemas](day-03.md) | Why are the platform and difficulty grouped under `problemInfo`, while confidence sits under `userLearningInfo`? | Make a small data dictionary with field name, type and one sample value. |
| [04 · Node.js and environment variables](day-04.md) | How can the same server code connect to a different database during testing? | List the purpose of each configuration variable. Use placeholders for values. |
| [05 · HTTP](day-05.md) | Why does creating a problem return 201 while fetching it returns 200? | Add one CREATE row and one GET row to the endpoint table, including the success status. |
| [06 · Routes and controllers](day-06.md) | Where does Express send `POST /api/problems`, and who sends the response? | Draw the route and controller as two boxes. Label the arrow with the request method and path. |
| [07 · Services](day-07.md) | Where does Recall set initial confidence to 3? Why there? | Add the initial-confidence rule to the business rules section and name the service that applies it. |
| [08 · Saving a problem](day-08.md) | What does the controller get back after `await Problem.create(...)` finishes? | Add a small example of a saved problem. Point out the database ID and the initial confidence. |

## Days 9–14 — CRUD and Validation

| Day | Interview question | Project report work |
| --- | --- | --- |
| [09 · Express errors](day-09.md) | Where does an error go after a controller calls `next(err)`? | Trace one service error through the controller to the error middleware. |
| [10 · GET and PATCH](day-10.md) | How can I update confidence and keep my earlier learning text? | Show a before-and-after example with one dotted field update. |
| [11 · CRUD completion](day-11.md) | Why does a second DELETE on the same problem return 404? | Add a two-step delete test case with the expected status for each request. |
| [12 · PATCH rules](Day-12.md) | What should happen if the update contains no learning fields? | Record an empty PATCH as a 400 test case. Explain why there is nothing to save. |
| [13 · Zod](day-13.md) | After `safeParse()` succeeds, which data does the controller use? | Trace a valid confidence value from the request body to `req.validatedBody`. |
| [14 · Field errors](Day-14.md) | How can a form tell which field needs fixing? | Show a 400 response from the API reference and underline the dotted field path. |

## Days 15–20 — Queries and Backend Review

| Day | Interview question | Project report work |
| --- | --- | --- |
| [15 · Filtering](Day-15.md) | If I request `tags=stack,array`, does a problem need both tags to match? | Give two sample problems with different tags and show which ones match the filter. |
| [16 · Search](Day-16.md) | How does today's API find a literal name like `C++`? | Show one search request. Use Day 24 for the current rule about regex punctuation. |
| [17 · Sorting](Day-17.md) | How does MongoDB put easy, medium and hard in the order a student expects? | Show the temporary ranks 0, 1 and 2, and explain when the service removes them. |
| 18 · Pagination practice | With 12 matches and a limit of 5, which matches appear on page 3? | Work it out on paper. Skip 10, return matches 11 and 12, and report 3 total pages. |
| [19 · Combined queries](Day-19.md) | Which parts of the query decide what matches, and which decide what appears on this page? | Draw the filter, sort, skip and limit in order. Add a separate count using the same filter. |
| [20 · Backend review](Day-20.md) | Can I walk through one protected request from Postman to the response? | Run the four practice requests and record the actual result for each one. |

The Day 16 diary schedules pagination for Day 18. Day 18 is a revision exercise here. The combined implementation is recorded in Day 19.

## Days 21–24 — Authentication, Ownership and Backend Stabilization

| Day | Interview question | Project report work |
| --- | --- | --- |
| [21 · Registration and login](Day-21.md) | How does Recall check my password and give me a token? | Add the registration and login success responses to the authentication section. |
| [22 · JWT verification](Day-22.md) | What happens to a valid token after its user is deleted? | Draw the account lookup and its 401 branch on the authentication diagram. |
| [23 · Ownership and PATCH](Day-23.md) | How can two users send the same valid PATCH and get different results? | Write the two-user access table. Include the owner’s final stored value. |
| [24 · Data integrity](Day-24.md) | How did I check that stable sorting, literal search and ownership work together? | Add the test results and explain one case in enough detail for someone else to repeat it. |

For the final report, check endpoint examples against the [current API reference](../api.md). The older entries show how Recall worked at that stage of development.
