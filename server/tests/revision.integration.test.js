import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import mongoose from "mongoose";
import request from "supertest";
import app from "../src/app.js";
import Problem from "../src/models/problem.model.js";
import Revision from "../src/models/revision.model.js";

// Never load .env or use MONGO_URI: every write goes to this disposable database.
test("Revision scheduling and history in isolated MongoDB", {
  skip: !process.env.MONGOD_BINARY && "Set MONGOD_BINARY to enable isolated revision verification",
  timeout: 60000,
}, async (t) => {
  process.env.JWT_SECRET = randomBytes(32).toString("hex");
  process.env.JWT_ISSUER = "recall-revisions-test";
  process.env.JWT_AUDIENCE = "recall-test-client";
  const temporaryRoot = path.resolve(os.tmpdir());
  const dataDirectory = await mkdtemp(path.join(temporaryRoot, "recall-revisions-"));
  let mongod;
  t.after(async () => {
    await mongoose.disconnect();
    if (mongod && mongod.exitCode === null && mongod.signalCode === null) {
      const stopped = once(mongod, "exit");
      mongod.kill();
      await stopped;
    }
    const resolved = path.resolve(dataDirectory);
    if (path.dirname(resolved) !== temporaryRoot || !path.basename(resolved).startsWith("recall-revisions-")) {
      throw new Error("Refusing cleanup outside the test temporary directory");
    }
    await rm(resolved, { recursive: true, force: true });
  });

  const portProbe = net.createServer();
  portProbe.listen(0, "127.0.0.1");
  await once(portProbe, "listening");
  const port = portProbe.address().port;
  await new Promise((resolve, reject) => portProbe.close((error) => error ? reject(error) : resolve()));
  mongod = spawn(process.env.MONGOD_BINARY, [
    "--dbpath", dataDirectory, "--port", String(port), "--bind_ip", "127.0.0.1",
    "--setParameter", "diagnosticDataCollectionEnabled=false", "--quiet",
  ], { windowsHide: true, stdio: "ignore" });
  let startupError;
  mongod.on("error", (error) => { startupError = error; });
  let connected = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    if (startupError || mongod.exitCode !== null) throw new Error("Isolated MongoDB process could not start");
    try {
      await mongoose.connect(`mongodb://127.0.0.1:${port}/recall_revision_test`, { serverSelectionTimeoutMS: 500 });
      connected = true;
      break;
    } catch {
      await delay(100);
    }
  }
  assert.ok(connected, "Isolated MongoDB must start before testing");
  await Promise.all([Problem.init(), Revision.init()]);

  const users = [];
  for (const name of ["User A", "User B"]) {
    const credentials = { email: `${name.replaceAll(" ", "").toLowerCase()}@example.com`, password: "example-only-ownership-password" };
    const registered = await request(app).post("/api/auth/register").send({ name, ...credentials });
    assert.equal(registered.status, 201);
    const login = await request(app).post("/api/auth/login").send(credentials);
    assert.equal(login.status, 200);
    users.push({ id: login.body.data.user.id, token: login.body.data.accessToken });
  }
  const [a, b] = users;
  const send = (user, method, url) => request(app)[method](url).set("Authorization", `Bearer ${user.token}`);

  const schedule = (user, problemId, extra = {}) => send(user, "post", "/api/revisions")
    .send({ problemId, scheduledFor: "2028-02-29", ...extra });
  const history = (user, problemId) => send(user, "get", "/api/revisions").query({ problemId });
  const problem = async (user, name) => Problem.create({
    userId: user.id,
    problemInfo: { problemName: name, problemUrl: "https://example.org/one", difficulty: "easy", platform: "other" },
    userLearningInfo: { confidence: 4, mistake: "boundary", firstSolvedAt: "2026-01-01", lastSolvedAt: "2026-01-02" },
  });
  const own = await problem(a, "Owned problem");
  const foreign = await problem(b, "Other problem");
  const originalProblem = await Problem.findById(own._id).lean();
  const notFound = { success: false, message: "Problem not found", errors: null };
  const conflict = { success: false, message: "Revision scheduling conflict", errors: null };
  const storedDay = new Date("2028-02-29T00:00:00.000Z");
  let first;

  await t.test("all three indexes exist and both unique constraints independently reject inserts", async () => {
    const indexes = await Revision.collection.indexes();
    const byName = Object.fromEntries(indexes.map((index) => [index.name, index]));
    assert.deepEqual(byName.revision_number_per_problem.key, { problemId: 1, revisionNumber: 1 });
    assert.equal(byName.revision_number_per_problem.unique, true);
    assert.deepEqual(byName.one_pending_revision_per_problem.key, { problemId: 1 });
    assert.deepEqual(byName.one_pending_revision_per_problem.partialFilterExpression, { status: "pending" });
    assert.equal(byName.one_pending_revision_per_problem.unique, true);
    assert.deepEqual(byName.user_revision_queue.key, { userId: 1, status: 1, scheduledFor: 1, _id: 1 });
    const base = { problemId: foreign._id, userId: b.id, scheduledFor: storedDay };
    await Revision.create({ ...base, revisionNumber: 1, status: "skipped" });
    await assert.rejects(Revision.create({ ...base, revisionNumber: 1 }), (err) =>
      err.code === 11000 && err.keyPattern.revisionNumber === 1);
    await Revision.create({ ...base, revisionNumber: 2 });
    await assert.rejects(Revision.create({ ...base, revisionNumber: 3 }), (err) =>
      err.code === 11000 && Object.keys(err.keyPattern).length === 1 && err.keyPattern.problemId === 1);
  });

  await t.test("both routes authenticate before request validation", async () => {
    for (const method of ["get", "post"]) {
      for (const token of ["", "Bearer invalid"]) {
        const response = await request(app)[method]("/api/revisions").set("Authorization", token);
        assert.equal(response.status, 401);
        assert.deepEqual(response.body, { success: false, message: "Authentication required", errors: null });
      }
    }
  });

  await t.test("invalid dates, ids and client-controlled fields return validation errors without writes", async () => {
    const before = await Revision.countDocuments();
    const assertInvalid = (response) => {
      assert.equal(response.status, 400);
      assert.equal(response.body.success, false);
      assert.equal(response.body.message, "Validation failed");
      assert.ok(response.body.errors.length > 0);
      for (const error of response.body.errors) assert.deepEqual(Object.keys(error).sort(), ["field", "message"]);
    };
    for (const scheduledFor of [undefined, null, 0, [], {}, "", "2025-02-29", "2028-04-31", "2028-13-01",
      "2028-2-29", "02/29/2028", " 2028-02-29", "2028-02-29T00:00:00Z", "2028-02-29T05:30:00+05:30"]) {
      assertInvalid(await schedule(a, own.id, { scheduledFor }));
    }
    for (const field of ["userId", "revisionNumber", "completedAt", "status", "confidence", "_id", "unknown"]) {
      assertInvalid(await schedule(a, own.id, { [field]: b.id }));
    }
    for (const id of [undefined, null, 123, "bad", { $ne: null }]) assertInvalid(await schedule(a, id));
    for (const query of [{}, { problemId: "bad" }, { problemId: own.id, userId: b.id },
      { problemId: own.id, page: 1 }, { problemId: [own.id, foreign.id] }]) {
      assertInvalid(await send(a, "get", "/api/revisions").query(query));
    }
    assert.equal(await Revision.countDocuments(), before);
  });

  await t.test("history is empty before scheduling and the first revision stores the JWT owner and UTC day", async () => {
    const empty = await history(a, own.id);
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body, { success: true, message: "Revision history fetched", data: [] });
    const response = await schedule(a, own.id);
    assert.equal(response.status, 201);
    assert.equal(response.body.success, true);
    assert.equal(response.body.message, "Revision scheduled");
    first = response.body.data;
    assert.equal(first.userId, a.id);
    assert.equal(first.problemId, own.id);
    assert.equal(first.revisionNumber, 1);
    assert.equal(first.__v, 0);
    assert.ok(first.createdAt && first.updatedAt);
    assert.equal(first.status, "pending");
    assert.equal(first.completedAt, null);
    assert.equal(first.confidence, null);
    assert.equal(first.scheduledFor, storedDay.toISOString());
    const saved = await Revision.findById(first._id).lean();
    assert.deepEqual(saved.scheduledFor, storedDay);
    assert.deepEqual((await history(a, own.id)).body.data, [first]);
    const duplicate = await schedule(a, own.id);
    assert.equal(duplicate.status, 409);
    assert.deepEqual(duplicate.body, conflict);
  });

  await t.test("missing, foreign, and ownerless parents give identical 404 responses", async () => {
    const legacy = await Problem.collection.insertOne({ problemInfo: { problemName: "Legacy" } });
    const before = await Revision.countDocuments();
    for (const id of [new mongoose.Types.ObjectId().toString(), legacy.insertedId.toString(), foreign.id]) {
      for (const response of [await history(a, id), await schedule(a, id)]) {
        assert.equal(response.status, 404);
        assert.deepEqual(response.body, notFound);
      }
    }
    assert.deepEqual((await history(b, own.id)).body, notFound);
    assert.equal(await Revision.countDocuments(), before);
  });

  await t.test("terminal fixtures free the pending slot and history is owner-scoped and ordered across gaps", async () => {
    const row = await Revision.findById(first._id);
    row.status = "completed";
    row.completedAt = storedDay;
    row.confidence = 0;
    await row.save();
    assert.equal((await schedule(a, own.id)).body.data.revisionNumber, 2);
    // Model fixtures only. No lifecycle endpoint is needed to represent older history.
    for (const revisionNumber of [9, 5]) {
      await Revision.create({ userId: a.id, problemId: own.id, revisionNumber, scheduledFor: storedDay, status: "skipped" });
    }
    await Revision.create({ userId: b.id, problemId: own.id, revisionNumber: 7, scheduledFor: storedDay, status: "skipped" });
    await Revision.updateOne({ problemId: own._id, revisionNumber: 2 }, { $set: { status: "skipped" } });
    assert.equal((await schedule(a, own.id)).body.data.revisionNumber, 10);
    const response = await history(a, own.id);
    assert.equal(response.status, 200);
    assert.deepEqual(response.body.data.map((r) => r.revisionNumber), [1, 2, 5, 9, 10]);
    assert.ok(response.body.data.every((r) => r.userId === a.id && r.problemId === own.id));
    assert.deepEqual(await Problem.findById(own._id).lean(), originalProblem);
  });

  await t.test("direct document and query writes cannot save inconsistent states", async () => {
    const pending = await Revision.findOne({ problemId: own._id, status: "pending" });
    pending.confidence = 4;
    await assert.rejects(pending.save());
    // Query updates normally bypass Mongoose document validators.
    await assert.rejects(Revision.updateOne({ _id: pending._id }, { $set: { status: "completed" } }), { code: 121 });
    await assert.rejects(Revision.updateOne({ _id: pending._id }, { $set: { completedAt: storedDay } }), { code: 121 });
    assert.equal((await Revision.findById(pending._id)).confidence, null);
  });

  await t.test("concurrent creates yield one pending revision and safe conflicts", async () => {
    const parent = await problem(a, "Race example");
    const responses = await Promise.all(Array.from({ length: 8 }, () => schedule(a, parent.id)));
    assert.equal(responses.filter((r) => r.status === 201).length, 1);
    const losers = responses.filter((r) => r.status === 409);
    assert.equal(losers.length, 7);
    losers.forEach((r) => assert.deepEqual(r.body, conflict));
    const saved = await Revision.find({ problemId: parent._id });
    assert.equal(saved.length, 1);
    assert.equal(saved[0].revisionNumber, 1);
    assert.equal(saved[0].status, "pending");
  });

  await t.test("a revision-number collision alone maps to the safe 409 envelope", async (race) => {
    const parent = await problem(a, "Number conflict");
    const insert = Revision.create.bind(Revision);
    race.mock.method(Revision, "create", async (data) => {
      // Simulate a competing insert after number selection. A terminal row
      // collides only with the number index, even though the pending slot is free.
      await insert({ ...data, status: "skipped" });
      return insert(data);
    });
    const response = await schedule(a, parent.id);
    assert.equal(response.status, 409);
    assert.deepEqual(response.body, conflict);
    assert.equal(await Revision.countDocuments({ problemId: parent._id }), 1);
  });

  await t.test("a parent deleted during scheduling hides the retained insert", async (race) => {
    const parent = await problem(a, "Concurrent deletion");
    const insert = Revision.create.bind(Revision);
    race.mock.method(Revision, "create", async (data) => {
      await Problem.deleteOne({ _id: parent._id, userId: a.id });
      return insert(data);
    });
    const response = await schedule(a, parent.id);
    assert.equal(response.status, 404);
    assert.deepEqual(response.body, notFound);
    assert.equal(await Revision.countDocuments({ problemId: parent._id }), 1);
    assert.equal((await history(a, parent.id)).status, 404);
  });

  await t.test("deleting the parent keeps its rows and hides them from both users", async () => {
    const rows = await Revision.find({ problemId: own._id }).sort({ revisionNumber: 1 }).lean();
    assert.ok(rows.length > 0);
    assert.equal((await send(a, "delete", `/api/problems/${own.id}`)).status, 200);
    for (const user of [a, b]) {
      for (const response of [await history(user, own.id), await schedule(user, own.id)]) {
        assert.equal(response.status, 404);
        assert.deepEqual(response.body, notFound);
      }
    }
    assert.deepEqual(await Revision.find({ problemId: own._id }).sort({ revisionNumber: 1 }).lean(), rows);
  });
});
