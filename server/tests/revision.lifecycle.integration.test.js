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
test("Revision lifecycle HTTP in isolated MongoDB", {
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


  const actions = [
    ["complete", { confidence: 0, expectedVersion: 0 }, "Revision completed"],
    ["skip", { expectedVersion: 0 }, "Revision skipped"],
    ["reschedule", { scheduledFor: "2000-01-02", expectedVersion: 0 }, "Revision rescheduled"],
  ];
  const patch = (action, id, body, user = a) => send(user, "patch", `/api/revisions/${id}/${action}`).send(body);
  const snapshot = (id) => Revision.findById(id).lean();
  const errorIs = (response, status, message) => {
    assert.equal(response.status, status);
    assert.deepEqual(response.body, { success: false, message, errors: null });
  };
  const fixture = async () => {
    const parent = await Problem.create({ userId: a.id,
      problemInfo: { problemName: "Lifecycle HTTP", problemUrl: "https://example.org/problem", platform: "other", difficulty: "easy" },
      userLearningInfo: { confidence: 4, mistake: "preserve", firstSolvedAt: "2000-01-01", lastSolvedAt: "2000-01-01" },
    });
    const response = await send(a, "post", "/api/revisions").send({ problemId: parent.id, scheduledFor: "2000-01-01" });
    assert.equal(response.status, 201);
    return { parent, revision: response.body.data };
  };

  await t.test("all actions persist their state with exactly one version increment", async () => {
    for (const [action, body, message] of actions) {
      const { parent, revision } = await fixture();
      const original = await Problem.findById(parent.id).lean();
      const before = Date.now();
      const response = await patch(action, revision._id, body);
      assert.equal(response.status, 200);
      assert.equal(response.body.success, true);
      assert.equal(response.body.message, message);
      const result = response.body.data;
      assert.equal(result._id, revision._id);
      assert.equal(result.revisionNumber, revision.revisionNumber);
      assert.equal(result.__v, 1);
      assert.equal(result.userId, a.id);
      assert.equal(result.problemId, parent.id);
      assert.equal(result.createdAt, revision.createdAt);
      assert.equal(result.status, action === "complete" ? "completed" : action === "skip" ? "skipped" : "pending");
      assert.equal(result.confidence, action === "complete" ? 0 : null);
      if (action === "complete") assert.ok(Date.parse(result.completedAt) >= before && Date.parse(result.completedAt) <= Date.now());
      else assert.equal(result.completedAt, null);
      assert.equal(result.scheduledFor, action === "reschedule" ? "2000-01-02T00:00:00.000Z" : revision.scheduledFor);
      assert.deepEqual(JSON.parse(JSON.stringify(await snapshot(revision._id))), result);
      assert.equal(await Revision.countDocuments({ problemId: parent.id }), 1);
      assert.deepEqual(await Problem.findById(parent.id).lean(), original);
    }
  });

  await t.test("authentication precedes ID and body validation", async () => {
    for (const [action] of actions) {
      for (const token of ["", "Bearer invalid"]) {
        const response = await request(app).patch(`/api/revisions/bad/${action}`)
          .set("Authorization", token).send({ status: "completed" });
        errorIs(response, 401, "Authentication required");
      }
    }
  });

  await t.test("invalid IDs and bodies never reach the update or mutate records", async (invalid) => {
    const { revision } = await fixture();
    const before = await snapshot(revision._id);
    const write = invalid.mock.method(Revision, "findOneAndUpdate", () => assert.fail("Invalid request reached update"));
    const bad = (response) => {
      assert.equal(response.status, 400);
      assert.equal(response.body.message, "Validation failed");
      assert.ok(response.body.errors.length);
    };
    for (const [action, body] of actions) {
      bad(await patch(action, "bad", body));
      for (const input of [undefined, {}, [], { ...body, expectedVersion: null }, { ...body, expectedVersion: -1 },
        { ...body, expectedVersion: 0.5 }, { ...body, expectedVersion: "0" }, { ...body, expectedVersion: Number.MAX_SAFE_INTEGER }]) {
        bad(await patch(action, revision._id, input));
      }
      for (const field of ["userId", "problemId", "revisionNumber", "status", "completedAt", "__v", "_id", "unknown"]) {
        bad(await patch(action, revision._id, { ...body, [field]: "client-controlled" }));
      }
      if (action !== "complete") bad(await patch(action, revision._id, { ...body, confidence: 1 }));
    }
    for (const confidence of [null, -1, 6, "0", true]) bad(await patch("complete", revision._id, { confidence, expectedVersion: 0 }));
    bad(await patch("complete", revision._id, { expectedVersion: 0 }));
    for (const scheduledFor of [null, 0, "2026-02-29", "2026-12-01T00:00:00Z"]) {
      bad(await patch("reschedule", revision._id, { scheduledFor, expectedVersion: 0 }));
    }
    assert.equal(write.mock.callCount(), 0);
    assert.deepEqual(await snapshot(revision._id), before);
  });

  await t.test("missing and foreign revisions return public Revision not found", async () => {
    const { revision } = await fixture();
    const before = await snapshot(revision._id);
    for (const [action, body] of actions) {
      errorIs(await patch(action, new mongoose.Types.ObjectId(), body), 404, "Revision not found");
      errorIs(await patch(action, revision._id, body, b), 404, "Revision not found");
    }
    assert.deepEqual(await snapshot(revision._id), before);
  });

  await t.test("missing, deleted, ownerless and foreign parents return Problem not found without writes", async () => {
    for (const state of ["missing", "deleted", "ownerless", "foreign"]) {
      const { parent, revision } = await fixture();
      if (state === "missing") await Revision.collection.updateOne({ _id: new mongoose.Types.ObjectId(revision._id) }, { $set: { problemId: new mongoose.Types.ObjectId() } });
      if (state === "deleted") assert.equal((await send(a, "delete", `/api/problems/${parent.id}`)).status, 200);
      if (state === "ownerless") await Problem.collection.updateOne({ _id: parent._id }, { $unset: { userId: "" } });
      if (state === "foreign") await Problem.updateOne({ _id: parent._id }, { $set: { userId: b.id } });
      const before = await snapshot(revision._id);
      for (const [action, body] of actions) errorIs(await patch(action, revision._id, body), 404, "Problem not found");
      assert.deepEqual(await snapshot(revision._id), before);
    }
  });

  await t.test("stale and terminal revisions return public conflicts without writes", async () => {
    for (const state of ["pending", "complete", "skip"]) {
      const { revision } = await fixture();
      if (state !== "pending") assert.equal((await patch(state, revision._id, { expectedVersion: 0, ...(state === "complete" ? { confidence: 2.5 } : {}) })).status, 200);
      const before = await snapshot(revision._id);
      for (const [action, body] of actions) {
        errorIs(await patch(action, revision._id, { ...body, expectedVersion: state === "pending" ? 1 : before.__v }), 409, "Revision state conflict");
        assert.deepEqual(await snapshot(revision._id), before);
      }
    }
  });

  await t.test("HTTP schedule, reschedule, complete, history and queue workflow", async () => {
    const { parent, revision } = await fixture();
    const contains = async (kind, id) => {
      const response = await send(a, "get", `/api/revisions/${kind}`).query({ limit: 100 });
      assert.equal(response.status, 200);
      return response.body.data.revisions.some((row) => row._id === id);
    };
    for (const kind of ["due", "overdue"]) assert.equal(await contains(kind, revision._id), true);
    assert.equal((await patch("reschedule", revision._id, { scheduledFor: "2000-01-02", expectedVersion: 0 })).status, 200);
    const completed = await patch("complete", revision._id, { confidence: 0, expectedVersion: 1 });
    assert.equal(completed.status, 200);
    assert.equal(completed.body.data.__v, 2);
    const history = await send(a, "get", "/api/revisions").query({ problemId: parent.id });
    assert.equal(history.status, 200);
    assert.deepEqual(history.body.data, [completed.body.data]);
    for (const kind of ["due", "overdue"]) assert.equal(await contains(kind, revision._id), false);
    assert.equal(await Revision.countDocuments({ problemId: parent.id }), 1);
    const separate = await fixture();
    assert.equal((await patch("skip", separate.revision._id, { expectedVersion: 0 })).status, 200);
    for (const kind of ["due", "overdue"]) assert.equal(await contains(kind, separate.revision._id), false);
  });

  await t.test("unknown routes and unexpected failures retain sanitized envelopes", async (failure) => {
    const { revision } = await fixture();
    errorIs(await patch("unknown", revision._id, {}), 404, "Route not found");
    const before = await snapshot(revision._id);
    failure.mock.method(Revision, "findOneAndUpdate", async () => { throw new Error("private database metadata"); });
    for (const [action, body] of actions) errorIs(await patch(action, revision._id, body), 500, "Internal Server Error");
    assert.deepEqual(await snapshot(revision._id), before);
  });
});
