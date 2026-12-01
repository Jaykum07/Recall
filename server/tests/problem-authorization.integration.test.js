import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import mongoose from "mongoose";
import { startTestMongoDB } from "./helpers/mongodb.js";
import { createVerifiedChallenge } from "./helpers/verified-challenge.js";
import request from "supertest";
import app from "../src/app.js";
import Problem from "../src/models/problem.model.js";
import Topic from "../src/models/topic.model.js";
import User from "../src/models/user.model.js";

// Never load .env or use MONGO_URI: every write goes to this disposable database.
test("Problem APIs enforce ownership for two authenticated users in isolated MongoDB", {
  skip: !process.env.MONGOD_BINARY && "Set MONGOD_BINARY to enable isolated authorization verification",
  timeout: 60000,
}, async (t) => {
  process.env.JWT_SECRET = randomBytes(32).toString("hex");
  process.env.JWT_ISSUER = "recall-authorization-test";
  process.env.JWT_AUDIENCE = "recall-test-client";
  await startTestMongoDB(t, "recall_authorization_test");
  await Problem.init();

  const users = [];
  for (const name of ["User A", "User B"]) {
    const credentials = { email: `${name.replaceAll(" ", "").toLowerCase()}@example.com`, password: "example-only-ownership-password" };
    const registered = await request(app).post("/api/auth/register").send({ name, ...credentials, registrationProof: await createVerifiedChallenge(credentials.email) });
    assert.equal(registered.status, 201);
    const login = await request(app).post("/api/auth/login").send(credentials);
    assert.equal(login.status, 200);
    users.push({ id: login.body.data.user.id, token: login.body.data.accessToken });
  }
  const [a, b] = users;
  const send = (user, method, url) => {
    const pending = request(app)[method](url).set("Authorization", `Bearer ${user.token}`);
    if (method === "patch") {
      const sendBody = pending.send.bind(pending);
      pending.send = (body) => {
        if (!body || typeof body !== "object" || Array.isArray(body) || Object.hasOwn(body, "expectedVersion")) return sendBody(body);
        return (async () => {
          const id = url.split("/").at(-1);
          const model = url.startsWith("/api/topics/") ? Topic : Problem;
          const document = mongoose.isObjectIdOrHexString(id) ? await model.findById(id).lean() : null;
          return sendBody({ ...body, expectedVersion: document?.__v ?? 0 });
        })();
      };
    }
    return pending;
  };
  const content = (name, overrides = {}) => ({
    problemInfo: {
      problemName: name, problemUrl: "https://example.com/problem",
      platform: "leetcode", difficulty: "easy", tags: ["shared"], ...overrides,
    },
    userLearningInfo: { firstSolvedAt: "2026-11-18T00:00:00Z", lastSolvedAt: "2026-11-18T00:00:00Z" },
  });
  const create = async (user, body) => {
    const response = await send(user, "post", "/api/problems").send(body);
    assert.equal(response.status, 201);
    assert.equal(response.body.data.userId, user.id);
    return response.body.data;
  };
  const collection = mongoose.connection.db.collection("problems");
  const legacyId = new mongoose.Types.ObjectId();
  await collection.insertOne({ _id: legacyId, ...content("Shared Legacy"), legacyMarker: "unchanged" });
  const legacyBefore = await collection.findOne({ _id: legacyId });
  let primary;
  let spoofed;

  await t.test("Problem and Topic updates reject stale versions and preserve ownership", async () => {
    const problem = await create(a, content("Versioned problem"));
    const topicResponse = await send(a, "post", "/api/topics").send({ name: "Versioned topic" });
    const topic = topicResponse.body.data;
    assert.equal(problem.__v, 0);
    assert.equal(topic.__v, 0);
    for (const [path, field] of [
      [`/api/problems/${problem._id}`, { userLearningInfo: { confidence: 2 } }],
      [`/api/topics/${topic._id}`, { description: "Versioned change" }],
    ]) {
      for (const expectedVersion of [null, -1, 0.5, "0", Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1]) {
        assert.equal((await send(a, "patch", path).send({ ...field, expectedVersion })).status, 400);
      }
      const missing = await request(app).patch(path).set("Authorization", `Bearer ${a.token}`).send(field);
      assert.equal(missing.status, 400);
      const attempts = await Promise.all([
        send(a, "patch", path).send({ ...field, expectedVersion: 0 }),
        send(a, "patch", path).send({ ...field, expectedVersion: 0 }),
      ]);
      assert.deepEqual(attempts.map((response) => response.status).sort(), [200, 409]);
      assert.equal(attempts.find((response) => response.status === 200).body.data.__v, 1);
      assert.equal((await send(a, "get", path)).body.data.__v, 1);
      assert.equal((await send(b, "patch", path).send({ ...field, expectedVersion: 1 })).status, 404);
    }
    await Problem.collection.updateOne({ _id: new mongoose.Types.ObjectId(problem._id) }, { $unset: { __v: "" } });
    await Topic.collection.updateOne({ _id: new mongoose.Types.ObjectId(topic._id) }, { $unset: { __v: "" } });
    for (const [path, field] of [
      [`/api/problems/${problem._id}`, { userLearningInfo: { confidence: 3 } }],
      [`/api/topics/${topic._id}`, { description: "Legacy version" }],
    ]) {
      assert.equal((await send(a, "get", path)).body.data.__v, 0);
      const updated = await send(a, "patch", path).send({ ...field, expectedVersion: 0 });
      assert.equal(updated.status, 200);
      assert.equal(updated.body.data.__v, 1);
    }
    const staleAssociation = await send(a, "patch", `/api/problems/${problem._id}`).send({
      expectedVersion: 0,
      problemInfo: { topicIds: [new mongoose.Types.ObjectId().toString()] },
    });
    assert.equal(staleAssociation.status, 409);
    assert.equal((await send(a, "delete", `/api/problems/${problem._id}`)).status, 200);
    assert.equal((await send(a, "delete", `/api/topics/${topic._id}`)).status, 200);
  });

  await t.test("missing, unparsed, and non-object CREATE bodies return controlled 400 without writes", async (formatTest) => {
    const createQuery = formatTest.mock.method(Problem, "create", () => {
      throw new Error("Invalid body shapes must not reach the database operation");
    });
    const before = await collection.find({}).sort({ _id: 1 }).toArray();
    const requests = [
      () => send(a, "post", "/api/problems"),
      () => send(a, "post", "/api/problems").type("text").send("private-unparsed-body"),
      () => send(a, "post", "/api/problems").type("form").send({ private: "unparsed" }),
      () => send(a, "post", "/api/problems").send([]),
    ];
    for (const pending of requests) {
      const response = await pending();
      assert.equal(response.status, 400);
      assert.deepEqual(response.body, { success: false, message: "Invalid request body", errors: null });
      assert.equal(createQuery.mock.callCount(), 0);
      assert.deepEqual(await collection.find({}).sort({ _id: 1 }).toArray(), before);
    }
  });

  await t.test("CREATE validator and model failures return safe field arrays without writes", async () => {
    const secret = "private-rejected-value";
    const before = await collection.find({}).sort({ _id: 1 }).toArray();
    const invalid = [
      [content(undefined), "problemInfo.problemName", "This field is required"],
      [content("ab"), "problemInfo.problemName", "Value is too short"],
      [content("Invalid enum", { difficulty: secret }), "problemInfo.difficulty", "Invalid option"],
      [content("Invalid type", { problemUrl: { private: secret } }), "problemInfo.problemUrl", "Invalid value type"],
      [{ ...content("Invalid date"), userLearningInfo: { firstSolvedAt: secret, lastSolvedAt: "2026-11-18T00:00:00Z" } }, "userLearningInfo.firstSolvedAt", "Invalid solved date"],
      [{ ...content("Invalid length"), userLearningInfo: { ...content("Unused").userLearningInfo, whatILearned: secret.repeat(100) } }, "userLearningInfo.whatILearned", "Value is too long"],
    ];
    for (const [body, field, message] of invalid) {
      const response = await send(a, "post", "/api/problems").send(body);
      assert.equal(response.status, 400);
      assert.equal(response.body.success, false);
      assert.equal(response.body.message, "Validation failed");
      assert.ok(response.body.errors.some((detail) => detail.field === field && detail.message === message));
      for (const detail of response.body.errors) assert.deepEqual(Object.keys(detail).sort(), ["field", "message"]);
      for (const privateValue of [secret, "ValidatorError", "CastError", '"value":', '"reason":']) {
        assert.ok(!JSON.stringify(response.body).includes(privateValue));
      }
      assert.deepEqual(await collection.find({}).sort({ _id: 1 }).toArray(), before);
    }
  });

  await t.test("authenticated invalid IDs and missing resources have consistent JSON errors", async () => {
    const before = await collection.find({}).sort({ _id: 1 }).toArray();
    for (const [id, status, message] of [
      ["invalid-id", 400, "Bad Request"],
      [new mongoose.Types.ObjectId().toString(), 404, "Problem not found"],
    ]) {
      for (const method of ["get", "patch", "delete"]) {
        let pending = send(a, method, `/api/problems/${id}`);
        if (method === "patch") pending = pending.send({ userLearningInfo: { confidence: 4 } });
        const response = await pending;
        assert.equal(response.status, status);
        assert.deepEqual(response.body, { success: false, message, errors: null });
      }
    }
    const unsupported = await send(a, "put", "/api/problems/any-id").send({});
    assert.equal(unsupported.status, 404);
    assert.deepEqual(unsupported.body, { success: false, message: "Route not found", errors: null });
    assert.deepEqual(await collection.find({}).sort({ _id: 1 }).toArray(), before);
  });

  await t.test("unexpected Problem service failures remain generic 500 without database writes", async (failureTest) => {
    failureTest.mock.method(Problem, "create", () => {
      throw Object.assign(new Error("private-database-details"), { errors: { value: "private-rejected-content" } });
    });
    const before = await collection.find({}).sort({ _id: 1 }).toArray();
    const response = await send(a, "post", "/api/problems").send(content("Internal failure"));
    assert.equal(response.status, 500);
    assert.deepEqual(response.body, { success: false, message: "Internal Server Error", errors: null });
    assert.deepEqual(await collection.find({}).sort({ _id: 1 }).toArray(), before);
  });

  await t.test("User A creates a problem without sending an owner", async () => {
    primary = await create(a, content("Shared Alpha"));
    const stored = await collection.findOne({ _id: new mongoose.Types.ObjectId(primary._id) });
    assert.equal(stored.userId.toString(), a.id);
  });

  await t.test("User B cannot spoof ownership or reuse another problem ID on create", async () => {
    spoofed = await create(b, {
      ...content("Shared B"), userId: a.id, ownerId: a.id, user: { id: a.id },
      _id: primary._id, $set: { userId: a.id },
    });
    assert.notEqual(spoofed._id, primary._id);
    assert.equal((await Problem.findById(primary._id)).userId.toString(), a.id);
    assert.ok(!Object.hasOwn(spoofed, "ownerId"));
    assert.ok(!Object.hasOwn(spoofed, "user"));
    for (const userId of [null, { $ne: null }, "not-an-id"]) {
      const extra = await create(b, { ...content("Ignored owner"), userId });
      assert.equal((await send(b, "delete", `/api/problems/${extra._id}`)).status, 200);
    }
  });

  await t.test("User B cannot list, retrieve, update, or delete User A's problem", async () => {
    const before = await collection.findOne({ _id: new mongoose.Types.ObjectId(primary._id) });
    const listed = await send(b, "get", "/api/problems");
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.body.data.problems.map((problem) => problem._id), [spoofed._id]);
    assert.equal(listed.body.data.pagination.totalProblems, 1);
    const missingId = new mongoose.Types.ObjectId().toString();
    for (const method of ["get", "patch", "delete"]) {
      let foreign = send(b, method, `/api/problems/${primary._id}`);
      let missing = send(b, method, `/api/problems/${missingId}`);
      if (method === "patch") {
        foreign = foreign.send({ userLearningInfo: { confidence: 5 } });
        missing = missing.send({ userLearningInfo: { confidence: 5 } });
      }
      const response = await foreign;
      const absent = await missing;
      assert.equal(response.status, 404);
      assert.equal(absent.status, 404);
      assert.deepEqual(response.body, absent.body);
    }
    assert.deepEqual(await collection.findOne({ _id: new mongoose.Types.ObjectId(primary._id) }), before);
  });

  await t.test("User A retrieves and updates its problem without changing ownership", async () => {
    const fetched = await send(a, "get", `/api/problems/${primary._id}`);
    assert.equal(fetched.status, 200);
    assert.equal(fetched.body.data._id, primary._id);
    const updated = await send(a, "patch", `/api/problems/${primary._id}`).send({
      userLearningInfo: { confidence: 4 },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.data.userId, a.id);
    assert.equal(updated.body.data.userLearningInfo.confidence, 4);
    assert.equal((await Problem.findById(primary._id)).userId.toString(), a.id);
    const ownershipOnly = await send(a, "patch", `/api/problems/${primary._id}`).send({ userId: b.id });
    assert.equal(ownershipOnly.status, 400);
  });

  await t.test("each supported PATCH field persists independently and omitted fields remain unchanged", async () => {
    for (const [field, value] of [
      ["confidence", 0],
      ["whatILearned", "  Preserve this learning text exactly.  "],
      ["whatIStruggledWith", "Recognizing the invariant"],
      ["mistake", "Forgot the empty input case"],
    ]) {
      const before = await collection.findOne({ _id: new mongoose.Types.ObjectId(primary._id) });
      const response = await send(a, "patch", `/api/problems/${primary._id}`)
        .send({ userLearningInfo: { [field]: value } });
      assert.equal(response.status, 200, field);
      assert.equal(response.body.data.userLearningInfo[field], value);
      const after = await collection.findOne({ _id: before._id });
      // Apart from the automatic update timestamp, only the supplied field changes.
      assert.deepEqual({ ...after, updatedAt: before.updatedAt, __v: before.__v }, {
        ...before, userLearningInfo: { ...before.userLearningInfo, [field]: value },
      });
      const fetched = await send(a, "get", `/api/problems/${primary._id}`);
      assert.equal(fetched.status, 200);
      assert.equal(fetched.body.data.userLearningInfo[field], value);
    }
  });

  await t.test("combined PATCH accepts 1000-character text, confidence boundaries, and empty strings", async () => {
    for (const updates of [
      { confidence: 5, whatILearned: "a".repeat(1000), whatIStruggledWith: "b".repeat(1000), mistake: "c".repeat(1000) },
      { confidence: 0, whatILearned: "", whatIStruggledWith: "", mistake: "" },
    ]) {
      const before = await collection.findOne({ _id: new mongoose.Types.ObjectId(primary._id) });
      const response = await send(a, "patch", `/api/problems/${primary._id}`).send({ userLearningInfo: updates });
      assert.equal(response.status, 200);
      for (const [field, value] of Object.entries(updates)) {
        assert.equal(response.body.data.userLearningInfo[field], value);
      }
      const after = await collection.findOne({ _id: before._id });
      assert.deepEqual({ ...after, updatedAt: before.updatedAt, __v: before.__v }, {
        ...before, userLearningInfo: { ...before.userLearningInfo, ...updates },
      });
    }
    // Keep the original confidence used by the subsequent sorting regression checks.
    assert.equal((await send(a, "patch", `/api/problems/${primary._id}`)
      .send({ userLearningInfo: { confidence: 4 } })).status, 200);
  });

  await t.test("invalid PATCH bodies are rejected before the update query and cause no database writes", async (patchTest) => {
    const update = patchTest.mock.method(Problem, "findOneAndUpdate", () => {
      throw new Error("Invalid requests must not reach the update operation");
    });
    const before = await collection.find({}).sort({ _id: 1 }).toArray();
    const invalidBodies = [
      {}, [], { userLearningInfo: {} }, { userLearningInfo: null },
      { userLearningInfo: [] }, { userLearningInfo: "invalid" },
      { userId: b.id },
      ...["userId", "ownerId", "user", "_id", "problemInfo", "notes", "$set", "userLearningInfo.confidence"]
        .map((field) => ({ userLearningInfo: { confidence: 2 }, [field]: field === "$set" ? { userId: b.id } : b.id })),
      ...["notes", "firstSolvedAt", "lastSolvedAt", "userId", "$set"]
        .map((field) => ({ userLearningInfo: { confidence: 2, [field]: "unsupported" } })),
      ...[-1, 6, "4", null, true, [], {}].map((confidence) => ({ userLearningInfo: { confidence } })),
      ...["whatILearned", "whatIStruggledWith", "mistake"].flatMap((field) =>
        [null, 123, false, [], {}, "x".repeat(1001)].map((value) => ({
          userLearningInfo: { confidence: 2, [field]: value },
        }))),
    ];
    for (const body of invalidBodies) {
      const response = await send(a, "patch", `/api/problems/${primary._id}`).send(body);
      assert.equal(response.status, 400, JSON.stringify(body));
      assert.equal(response.body.message, "Validation failed");
      assert.ok(Array.isArray(response.body.errors));
      assert.equal(update.mock.callCount(), 0);
      assert.deepEqual(await collection.find({}).sort({ _id: 1 }).toArray(), before);
    }
  });

  await t.test("another user cannot PATCH any learning field and denied updates change no records", async () => {
    const before = await collection.find({}).sort({ _id: 1 }).toArray();
    const missingId = new mongoose.Types.ObjectId().toString();
    for (const updates of [
      { confidence: 0 }, { whatILearned: "spoofed learning" },
      { whatIStruggledWith: "spoofed struggle" }, { mistake: "spoofed mistake" },
      { confidence: 5, whatILearned: "", whatIStruggledWith: "", mistake: "" },
    ]) {
      const response = await send(b, "patch", `/api/problems/${primary._id}`).send({ userLearningInfo: updates });
      const missing = await send(b, "patch", `/api/problems/${missingId}`).send({ userLearningInfo: updates });
      assert.equal(response.status, 404);
      assert.equal(missing.status, 404);
      assert.deepEqual(response.body, missing.body);
      assert.deepEqual(await collection.find({}).sort({ _id: 1 }).toArray(), before);
    }
    const spoofedOwner = await send(b, "patch", `/api/problems/${primary._id}`)
      .send({ userId: a.id, userLearningInfo: { whatILearned: "spoofed owner" } });
    assert.equal(spoofedOwner.status, 400);
    assert.deepEqual(await collection.find({}).sort({ _id: 1 }).toArray(), before);
  });

  await t.test("search, filters, every sort, pagination, and counts stay user-scoped", async () => {
    const beta = await create(a, {
      ...content("Shared Beta", { platform: "gfg", difficulty: "medium", tags: ["graphs"] }),
      userLearningInfo: { firstSolvedAt: "2026-11-17T00:00:00Z", lastSolvedAt: "2026-11-17T00:00:00Z" },
    });
    const gamma = await create(a, {
      ...content("Shared Gamma", { difficulty: "hard", tags: ["graphs"] }),
      userLearningInfo: { firstSolvedAt: "2026-11-19T00:00:00Z", lastSolvedAt: "2026-11-19T00:00:00Z" },
    });
    for (const [problem, confidence] of [[beta, 1], [gamma, 5]]) {
      assert.equal((await send(a, "patch", `/api/problems/${problem._id}`)
        .send({ userLearningInfo: { confidence } })).status, 200);
    }
    const secret = await create(b, content("OnlyBSecret", { platform: "gfg", difficulty: "medium", tags: ["graphs"] }));
    const checkList = async (user, query, expected, total, ordered = false) => {
      const response = await send(user, "get", "/api/problems").query(query);
      assert.equal(response.status, 200);
      const { problems, pagination } = response.body.data;
      const ids = problems.map((problem) => problem._id);
      assert.deepEqual(ordered ? ids : ids.sort(), ordered ? expected : [...expected].sort());
      assert.ok(problems.every((problem) => problem.userId === user.id));
      const page = query.page ?? 1;
      const limit = query.limit ?? 10;
      const pages = Math.ceil(total / limit);
      assert.deepEqual(pagination, { page, limit, totalProblems: total, totalPages: pages, hasNextPage: page < pages, hasPreviousPage: page > 1 });
    };
    await checkList(a, {}, [primary._id, beta._id, gamma._id], 3);
    await checkList(b, {}, [spoofed._id, secret._id], 2);
    await checkList(a, { search: "OnlyBSecret" }, [], 0);
    await checkList(a, { search: "shared", tags: "graphs", platform: "gfg", difficulty: "medium", limit: 1 }, [beta._id], 1);
    await checkList(b, { search: "shared" }, [spoofed._id], 1);
    await checkList(b, { difficulty: "hard", limit: 1 }, [], 0);
    for (const sortBy of ["difficulty", "confidence", "firstSolvedAt", "lastSolvedAt"]) {
      const ascending = sortBy === "difficulty" ? [primary._id, beta._id, gamma._id] : [beta._id, primary._id, gamma._id];
      const descending = [...ascending].reverse();
      await checkList(a, { sortBy, order: "asc", limit: 2 }, ascending.slice(0, 2), 3, true);
      await checkList(a, { sortBy, order: "desc", page: 1, limit: 2 }, descending.slice(0, 2), 3, true);
      await checkList(a, { sortBy, order: "desc", page: 2, limit: 2 }, descending.slice(2), 3, true);
      await checkList(a, { sortBy, page: 3, limit: 2 }, [], 3, true);
    }
    assert.equal((await send(b, "get", "/api/problems").query({ userId: a.id })).status, 400);
  });

  await t.test("ownerless records are inaccessible to both users and remain unchanged", async () => {
    for (const user of users) {
      const listed = await send(user, "get", "/api/problems").query({ search: "Shared Legacy" });
      assert.equal(listed.status, 200);
      assert.deepEqual(listed.body.data.problems, []);
      assert.equal(listed.body.data.pagination.totalProblems, 0);
      assert.equal((await send(user, "get", `/api/problems/${legacyId}`)).status, 404);
      assert.equal((await send(user, "patch", `/api/problems/${legacyId}`)
        .send({ userLearningInfo: { confidence: 5, whatILearned: "cannot claim", whatIStruggledWith: "", mistake: "" } })).status, 404);
      assert.equal((await send(user, "delete", `/api/problems/${legacyId}`)).status, 404);
    }
    assert.deepEqual(await collection.findOne({ _id: legacyId }), legacyBefore);
  });

  await t.test("User A deletes its problem and User B retains its own problem", async () => {
    const deleted = await send(a, "delete", `/api/problems/${primary._id}`);
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.data._id, primary._id);
    assert.equal(await Problem.findById(primary._id), null);
    assert.equal((await send(a, "get", `/api/problems/${primary._id}`)).status, 404);
    assert.equal((await send(b, "get", `/api/problems/${spoofed._id}`)).status, 200);
    assert.deepEqual(await collection.findOne({ _id: legacyId }), legacyBefore);
  });

  await t.test("CREATE normalizes URLs, tags and dates while preserving the server-assigned fields", async () => {
    const url = "http://example.org/".padEnd(2048, "a");
    const body = content("Normalized", { problemUrl: " " + url + " ", tags: [" DP ", "DP", "dp", "x".repeat(50)] });
    body.userLearningInfo = {
      firstSolvedAt: "2096-02-29", lastSolvedAt: "2096-02-28T20:30-0330", confidence: { ignored: true },
    };
    body.userId = b.id;
    body._id = legacyId.toString();
    const problem = await create(a, body);
    assert.notEqual(problem._id, body._id);
    const stored = await collection.findOne({ _id: new mongoose.Types.ObjectId(problem._id) });
    assert.equal(stored.problemInfo.problemUrl, url);
    assert.deepEqual(stored.problemInfo.tags, ["DP", "dp", "x".repeat(50)]);
    assert.equal(stored.userLearningInfo.confidence, 3);
    for (const field of ["firstSolvedAt", "lastSolvedAt"]) {
      assert.equal(stored.userLearningInfo[field].toISOString(), "2096-02-29T00:00:00.000Z");
      assert.equal(problem.userLearningInfo[field], stored.userLearningInfo[field].toISOString());
    }
    const minimal = content("No tags", { problemUrl: "https://[::1]:8443/problem" });
    delete minimal.problemInfo.tags;
    assert.deepEqual((await create(a, minimal)).problemInfo.tags, []);
    const twenty = Array.from({ length: 20 }, (_, i) => String(i));
    assert.deepEqual((await create(a, content("Twenty tags", { tags: twenty }))).problemInfo.tags, twenty);
  });

  await t.test("invalid CREATE content returns field errors before a Problem write", async (invalidTest) => {
    const write = invalidTest.mock.method(Problem, "create", () => assert.fail("Unexpected insert"));
    const cases = [
      ["problemInfo", "problemUrl", [undefined, null, 42, "", "   ", "/two-sum", "https:example.org",
        "https:///example.org", "https://bad..example", "https://-host", "http://[invalid]", "https://", "https://example.org/%zz",
        "javascript:void(0)", "file:///tmp/problem", "ftp://example.org", "https://x/".padEnd(2049, "x")]],
      ["problemInfo", "tags", [null, "dp", [null], [2], [" "], [""], ["a,b"], ["x".repeat(51)], Array(21).fill("a")]],
      ...["firstSolvedAt", "lastSolvedAt"].map((field) => ["userLearningInfo", field,
        [undefined, null, "", 0, "1730000000000", "11/18/2026", "2025-02-29", "2026-04-31T12:00:00Z",
          "2026-11-18T12:00:00", "2026-11-18T12:00:00+25:00"]]),
    ];
    const checkInvalid = async (body, path) => {
      const response = await send(a, "post", "/api/problems").send(body);
      assert.equal(response.status, 400);
      assert.equal(response.body.success, false);
      assert.equal(response.body.message, "Validation failed");
      assert.ok(response.body.errors.some(({ field }) => field === path || field.startsWith(path + ".")), path);
    };
    await checkInvalid({}, "problemInfo");
    for (const [group, field, values] of cases) {
      for (const value of values) {
        const body = content("Invalid content");
        body[group][field] = value;
        await checkInvalid(body, group + "." + field);
      }
    }
    for (const [firstSolvedAt, lastSolvedAt] of [
      ["2026-11-18T10:00:00-02:00", "2026-11-18T11:00:00Z"],
      ["2026-11-18T12:00:00.0002Z", "2026-11-18T12:00:00.0001Z"],
    ]) {
      await checkInvalid({ ...content("Reversed"), userLearningInfo: { firstSolvedAt, lastSolvedAt } }, "userLearningInfo.lastSolvedAt");
    }
    assert.equal(write.mock.callCount(), 0);
  });

  await t.test("LIST treats search literally and normalizes case-sensitive matches-any tags", async () => {
    const literal = "C++ [x].* (v2)? ^$|{}\\";
    const ours = await create(a, content(literal, { tags: [" Algo "] }));
    await create(b, content(literal, { tags: ["Algo"] }));
    const list = async (query) => {
      const response = await send(a, "get", "/api/problems").query(query);
      assert.equal(response.status, 200);
      return response.body.data;
    };
    for (const query of [{ search: " " + literal.toLowerCase() + " " }, { search: "[" }, { search: ".*" },
      { tags: " unused, Algo ,Algo " }]) {
      const data = await list(query);
      assert.deepEqual(data.problems.map((p) => p._id), [ours._id]);
      assert.equal(data.pagination.totalProblems, 1);
    }
    for (const query of [{ tags: "algo" }, { search: "z".repeat(100) }, { search: "\0" }]) {
      assert.equal((await list(query)).pagination.totalProblems, 0);
    }
    assert.deepEqual(await list({ search: "   " }), await list({}));
  });

  await t.test("LIST rejects invalid parameters before querying and honors the inclusive offset cap", async (listTest) => {
    const boundary = await send(a, "get", "/api/problems").query({ page: 1001, limit: 100 });
    assert.equal(boundary.status, 200);
    assert.deepEqual(boundary.body.data.problems, []);
    const total = await collection.countDocuments({ userId: new mongoose.Types.ObjectId(a.id) });
    assert.deepEqual(boundary.body.data.pagination, {
      page: 1001, limit: 100, totalProblems: total, totalPages: Math.ceil(total / 100),
      hasNextPage: false, hasPreviousPage: true,
    });
    const aggregate = listTest.mock.method(Problem, "aggregate", () => assert.fail("Unexpected aggregation"));
    const count = listTest.mock.method(Problem, "countDocuments", () => assert.fail("Unexpected count"));
    for (const query of [
      { page: 100002, limit: 1 }, { page: Number.MAX_SAFE_INTEGER, limit: 100 },
      ...[0, -1, 1.5, "abc"].flatMap((value) => [{ page: value }, { limit: value }]),
      { limit: 101 }, { sortBy: "createdAt" }, { order: "desc" }, { sortBy: "difficulty", order: "down" },
      { tags: "" }, { tags: "dp, " }, { tags: "z".repeat(51) }, { tags: Array(21).fill("a").join(",") },
      { search: "z".repeat(101) },
    ]) {
      const response = await send(a, "get", "/api/problems").query(query);
      assert.equal(response.status, 400, JSON.stringify(query));
      assert.equal(response.body.success, false);
      assert.equal(response.body.message, "Validation failed");
      assert.ok(response.body.errors.every(({ field, message }) => Object.hasOwn(query, field.split(".")[0]) && message));
    }
    assert.equal(aggregate.mock.callCount(), 0);
    assert.equal(count.mock.callCount(), 0);
  });

  await t.test("default and explicit sorts use deterministic ID ties across page boundaries", async () => {
    const ids = [];
    for (const name of ["Tie one", "Tie two", "Tie three"]) {
      ids.push((await create(a, content(name, { tags: ["tie"] })))._id);
    }
    ids.sort();
    const objectIds = ids.map((id) => new mongoose.Types.ObjectId(id));
    // Give the smallest ID the newest creation date so both default sort keys matter.
    await collection.updateMany({ _id: { $in: objectIds } }, { $set: { createdAt: new Date("2026-01-01") } });
    await collection.updateOne({ _id: objectIds[0] }, { $set: { createdAt: new Date("2026-01-02") } });
    const checkPages = async (sort, expected) => {
      for (const [index, id] of expected.entries()) {
        const response = await send(a, "get", "/api/problems").query({ ...sort, tags: "tie", page: index + 1, limit: 1 });
        assert.equal(response.status, 200);
        assert.deepEqual(response.body.data.problems.map((p) => p._id), [id]);
        assert.equal(response.body.data.pagination.totalProblems, 3);
      }
    };
    await checkPages({}, [ids[0], ids[2], ids[1]]);
    for (const sortBy of ["difficulty", "confidence", "firstSolvedAt", "lastSolvedAt"]) {
      await checkPages({ sortBy }, ids);
      await checkPages({ sortBy, order: "desc" }, [...ids].reverse());
    }
  });

  await t.test("Topic HTTP CRUD is authenticated and user-scoped", async () => {
    const unauthenticated = await request(app).get("/api/topics");
    assert.equal(unauthenticated.status, 401);

    const createdA = await send(a, "post", "/api/topics")
      .send({ name: "HTTP Arrays" });

    assert.equal(createdA.status, 201);

    const createdB = await send(b, "post", "/api/topics")
      .send({ name: "Private HTTP Topic" });

    assert.equal(createdB.status, 201);

    const topicA = createdA.body.data;
    const topicB = createdB.body.data;

    const listed = await send(a, "get", "/api/topics");

    assert.equal(listed.status, 200);
    assert.ok(
      listed.body.data.every((topic) => topic.userId === a.id)
    );

    const foreignRead = await send(
      a,
      "get",
      `/api/topics/${topicB._id}`
    );

    assert.equal(foreignRead.status, 404);
    assert.equal(foreignRead.body.message, "Topic not found");

    const updated = await send(
      a,
      "patch",
      `/api/topics/${topicA._id}`
    ).send({ name: "HTTP Arrays Updated" });

    assert.equal(updated.status, 200);
    assert.equal(updated.body.data.name, "HTTP Arrays Updated");
  });

  await t.test("opposing Topic reparent requests cannot commit a cycle", async (race) => {
    const first = await send(a, "post", "/api/topics").send({ name: "HTTP Concurrent A" });
    const second = await send(a, "post", "/api/topics").send({ name: "HTTP Concurrent B" });
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    const update = User.collection.updateOne.bind(User.collection);
    let attempts = 0;
    let signalWrite;
    let release;
    const firstWrite = new Promise((resolve) => { signalWrite = resolve; });
    const barrier = new Promise((resolve) => { release = resolve; });
    const mock = race.mock.method(User.collection, "updateOne", async (...args) => {
      const attempt = ++attempts;
      if (attempt === 1) {
        const result = await update(...args);
        signalWrite();
        await barrier;
        return result;
      }
      if (attempt === 2) {
        await firstWrite;
        try { return await update(...args); } finally { release(); }
      }
      return update(...args);
    });
    const responses = await Promise.all([
      send(a, "patch", `/api/topics/${first.body.data._id}`).send({ parentTopicId: second.body.data._id }),
      send(a, "patch", `/api/topics/${second.body.data._id}`).send({ parentTopicId: first.body.data._id }),
    ]);
    mock.mock.restore();
    assert.ok(attempts >= 3);
    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 400]);
    assert.equal(responses.find((response) => response.status === 400).body.message, "Topic hierarchy cannot contain cycles");
    const topics = await Topic.find({ _id: { $in: [first.body.data._id, second.body.data._id] } }).lean();
    assert.equal(topics.filter((topic) => topic.parentTopicId).length, 1);
  });

  await t.test("Problem APIs enforce Topic ownership on create and update", async () => {
    const ownedTopic1Response = await send(a, "post", "/api/topics")
      .send({ name: "Association Topic One" });

    const ownedTopic2Response = await send(a, "post", "/api/topics")
      .send({ name: "Association Topic Two" });

    const foreignTopicResponse = await send(b, "post", "/api/topics")
      .send({ name: "Foreign Association Topic" });

    assert.equal(ownedTopic1Response.status, 201);
    assert.equal(ownedTopic2Response.status, 201);
    assert.equal(foreignTopicResponse.status, 201);

    const ownedTopic1 = ownedTopic1Response.body.data._id;
    const ownedTopic2 = ownedTopic2Response.body.data._id;
    const foreignTopic = foreignTopicResponse.body.data._id;
    const missingTopic = new mongoose.Types.ObjectId().toString();

    // A user can assign multiple Topics they own.
    const problem = await create(
      a,
      content("Problem with multiple Topics", {
        topicIds: [ownedTopic1, ownedTopic2],
      })
    );

    assert.deepEqual(
      problem.problemInfo.topicIds,
      [ownedTopic1, ownedTopic2]
    );

    // A foreign Topic cannot be assigned during creation.
    const beforeInvalidCreates = await collection.countDocuments({
      userId: new mongoose.Types.ObjectId(a.id),
    });

    for (const topicIds of [[foreignTopic], [missingTopic]]) {
      const response = await send(a, "post", "/api/problems")
        .send(content("Rejected Topic assignment", { topicIds }));

      assert.equal(response.status, 404);
      assert.equal(response.body.message, "Topic not found");
    }

    assert.equal(
      await collection.countDocuments({
        userId: new mongoose.Types.ObjectId(a.id),
      }),
      beforeInvalidCreates
    );

    // PATCH can replace the association without changing learning information.
    const replaced = await send(
      a,
      "patch",
      `/api/problems/${problem._id}`
    ).send({
      problemInfo: {
        topicIds: [ownedTopic2],
      },
    });

    assert.equal(replaced.status, 200);
    assert.deepEqual(replaced.body.data.problemInfo.topicIds, [ownedTopic2]);

    // A foreign Topic cannot be assigned during PATCH.
    const rejectedPatch = await send(
      a,
      "patch",
      `/api/problems/${problem._id}`
    ).send({
      problemInfo: {
        topicIds: [foreignTopic],
      },
    });

    assert.equal(rejectedPatch.status, 404);
    assert.equal(rejectedPatch.body.message, "Topic not found");

    const unchanged = await collection.findOne({
      _id: new mongoose.Types.ObjectId(problem._id),
    });

    assert.deepEqual(
      unchanged.problemInfo.topicIds.map((id) => id.toString()),
      [ownedTopic2]
    );

    // Empty array explicitly clears all Topic associations.
    const cleared = await send(
      a,
      "patch",
      `/api/problems/${problem._id}`
    ).send({
      problemInfo: {
        topicIds: [],
      },
    });

    assert.equal(cleared.status, 200);
    assert.deepEqual(cleared.body.data.problemInfo.topicIds, []);

    // Invalid and duplicate IDs are rejected before database updates.
    for (const topicIds of [
      ["invalid-topic-id"],
      [ownedTopic1, ownedTopic1],
    ]) {
      const response = await send(
        a,
        "patch",
        `/api/problems/${problem._id}`
      ).send({
        problemInfo: {
          topicIds,
        },
      });

      assert.equal(response.status, 400);
      assert.equal(response.body.message, "Validation failed");
    }

    const finalProblem = await collection.findOne({
      _id: new mongoose.Types.ObjectId(problem._id),
    });

    assert.deepEqual(finalProblem.problemInfo.topicIds, []);
  });

  await t.test("Topic DELETE enforces ownership and reference restrictions", async () => {
    // A parent cannot be deleted while it has children.
    const parentResponse = await send(a, "post", "/api/topics")
      .send({ name: "Delete Guard Parent" });

    assert.equal(parentResponse.status, 201);
    const parentId = parentResponse.body.data._id;

    const childResponse = await send(a, "post", "/api/topics")
      .send({ name: "Delete Guard Child", parentTopicId: parentId });

    assert.equal(childResponse.status, 201);

    const blockedParent = await send(a, "delete", `/api/topics/${parentId}`);
    assert.equal(blockedParent.status, 409);
    assert.equal(blockedParent.body.message, "Topic has child Topics");

    // Once the child is removed, the parent can be deleted.
    const deletedChild = await send(
      a,
      "delete",
      `/api/topics/${childResponse.body.data._id}`
    );

    assert.equal(deletedChild.status, 200);

    const deletedParent = await send(a, "delete", `/api/topics/${parentId}`);
    assert.equal(deletedParent.status, 200);

    // A Topic referenced by a Problem cannot be deleted.
    const referencedResponse = await send(a, "post", "/api/topics")
      .send({ name: "Delete Guard Referenced" });

    assert.equal(referencedResponse.status, 201);

    await create(
      a,
      content("Problem prevents Topic deletion", {
        topicIds: [referencedResponse.body.data._id],
      })
    );

    const blockedReference = await send(
      a,
      "delete",
      `/api/topics/${referencedResponse.body.data._id}`
    );

    assert.equal(blockedReference.status, 409);
    assert.equal(blockedReference.body.message, "Topic is assigned to Problems");

    // Another user cannot delete this Topic.
    const foreignResponse = await send(b, "post", "/api/topics")
      .send({ name: "Foreign Delete Guard" });

    assert.equal(foreignResponse.status, 201);

    const foreignId = foreignResponse.body.data._id;

    const denied = await send(a, "delete", `/api/topics/${foreignId}`);
    assert.equal(denied.status, 404);

    const stillExists = await send(b, "get", `/api/topics/${foreignId}`);
    assert.equal(stillExists.status, 200);

    const ownerDelete = await send(b, "delete", `/api/topics/${foreignId}`);
    assert.equal(ownerDelete.status, 200);
  });
});
