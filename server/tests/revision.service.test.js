import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import mongoose from "mongoose";

import { completeRevisionService, skipRevisionService, rescheduleRevisionService } from "../src/services/revision.service.js";
import Problem from "../src/models/problem.model.js";
import Revision from "../src/models/revision.model.js";
import { errorMiddleware } from "../src/middleware/error.middleware.js";

// Never load .env or use MONGO_URI: every write goes to this disposable database.
test("Revision lifecycle services in isolated MongoDB", {
  skip: !process.env.MONGOD_BINARY && "Set MONGOD_BINARY to enable isolated revision verification",
  timeout: 60000,
}, async (t) => {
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


  const owner = new mongoose.Types.ObjectId();
  const other = new mongoose.Types.ObjectId();
  const day = new Date("2026-12-01T00:00:00Z");
  const actions = [
    [completeRevisionService, { confidence: 2.5 }, "completed"],
    [skipRevisionService, {}, "skipped"],
    [rescheduleRevisionService, { scheduledFor: day }, "pending"],
  ];
  const fixture = async () => {
    const parent = await Problem.create({
      userId: owner,
      problemInfo: { problemName: "Lifecycle fixture", problemUrl: "https://example.org/problem", platform: "other", difficulty: "easy" },
      userLearningInfo: { confidence: 4, mistake: "preserve", firstSolvedAt: "2026-01-01", lastSolvedAt: "2026-01-02" },
    });
    const revision = await Revision.create({ userId: owner, problemId: parent._id, revisionNumber: 7, scheduledFor: "2026-01-03" });
    return { parent, revision };
  };
  const snapshot = (id) => Revision.findById(id).lean();
  const expectError = (promise, statusCode, message) => assert.rejects(promise, (error) => {
    assert.equal(error.statusCode, statusCode);
    assert.equal(error.message, message);
    assert.deepEqual(Object.keys(error), ["statusCode"]);
    return true;
  });

  await t.test("all operations return updated records, increment once and preserve Problem data", async () => {
    for (const [operation, data, status] of actions) {
      const { parent, revision } = await fixture();
      const before = await Problem.findById(parent._id).lean();
      const start = Date.now();
      const result = await operation(revision.id, { ...data, expectedVersion: 0 }, owner);
      assert.equal(result.status, status);
      assert.equal(result.__v, 1);
      assert.equal(result.revisionNumber, 7);
      assert.equal(result.id, revision.id);
      assert.deepEqual(result.createdAt, revision.createdAt);
      assert.equal(result.userId.toString(), owner.toString());
      assert.equal(result.problemId.toString(), parent.id);
      if (status === "completed") {
        assert.equal(result.confidence, 2.5);
        assert.ok(result.completedAt.getTime() >= start && result.completedAt.getTime() <= Date.now());
      } else {
        assert.equal(result.completedAt, null);
        assert.equal(result.confidence, null);
      }
      assert.deepEqual(result.scheduledFor, operation === rescheduleRevisionService ? day : revision.scheduledFor);
      assert.equal(await Revision.countDocuments({ problemId: parent._id }), 1);
      assert.deepEqual(await Problem.findById(parent._id).lean(), before);
      assert.equal((await snapshot(revision.id)).__v, 1);
    }
  });

  await t.test("completion accepts confidence zero", async () => {
    const { revision } = await fixture();
    const result = await completeRevisionService(revision.id, { confidence: 0, expectedVersion: 0 }, owner);
    assert.equal(result.confidence, 0);
    assert.equal(result.__v, 1);
  });

  await t.test("stale versions and terminal states reject every operation without writes", async () => {
    for (const state of ["pending", "completed", "skipped"]) {
      const { revision } = await fixture();
      if (state !== "pending") {
        revision.status = state;
        if (state === "completed") { revision.confidence = 3; revision.completedAt = day; }
        await revision.save();
      }
      const before = await snapshot(revision.id);
      for (const [operation, data] of actions) {
        await expectError(operation(revision.id, { ...data, expectedVersion: state === "pending" ? 9 : before.__v }, owner), 409, "Revision state conflict");
        assert.deepEqual(await snapshot(revision.id), before);
      }
    }
  });

  await t.test("missing and foreign revisions have identical safe errors", async () => {
    const { revision } = await fixture();
    const before = await snapshot(revision.id);
    for (const [operation, data] of actions) {
      for (const [id, userId] of [[new mongoose.Types.ObjectId(), owner], [revision.id, other]]) {
        await expectError(operation(id, { ...data, expectedVersion: 0 }, userId), 404, "Revision not found");
      }
    }
    assert.deepEqual(await snapshot(revision.id), before);
  });

  await t.test("deleted, foreign and ownerless parents block all writes", async () => {
    for (const state of ["deleted", "foreign", "ownerless"]) {
      const { parent, revision } = await fixture();
      if (state === "deleted") await Problem.deleteOne({ _id: parent._id });
      else await Problem.collection.updateOne({ _id: parent._id }, state === "foreign" ? { $set: { userId: other } } : { $unset: { userId: "" } });
      const before = await snapshot(revision.id);
      for (const [operation, data] of actions) {
        await expectError(operation(revision.id, { ...data, expectedVersion: 0 }, owner), 404, "Problem not found");
      }
      assert.deepEqual(await snapshot(revision.id), before);
    }
  });

  await t.test("every pair of simultaneous operations has exactly one winner", async (race) => {
    for (let i = 0; i < actions.length; i++) {
      for (let j = i; j < actions.length; j++) {
        const { revision } = await fixture();
        const update = Revision.findOneAndUpdate.bind(Revision);
        let arrivals = 0;
        let release;
        const barrier = new Promise((resolve) => { release = resolve; });
        const mocked = race.mock.method(Revision, "findOneAndUpdate", async (filter, changes, options) => {
          assert.deepEqual(filter, { _id: revision.id, userId: owner, problemId: revision.problemId, status: "pending", __v: 0 });
          assert.deepEqual(changes.$inc, { __v: 1 });
          assert.deepEqual(options, { returnDocument: "after", runValidators: true, upsert: false });
          if (++arrivals === 2) release();
          await barrier;
          return update(filter, changes, options);
        });
        const results = await Promise.allSettled([actions[i], actions[j]].map(([operation, data]) => operation(revision.id, { ...data, expectedVersion: 0 }, owner)));
        mocked.mock.restore();
        assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
        const loser = results.find((r) => r.status === "rejected").reason;
        assert.equal(loser.statusCode, 409);
        assert.equal(loser.message, "Revision state conflict");
        const winner = results.find((r) => r.status === "fulfilled").value;
        assert.deepEqual(await snapshot(revision.id), winner.toObject());
        assert.equal(winner.__v, 1);
      }
    }
  });

  await t.test("a parent deleted after the update hides the retained revision", async (race) => {
    const { parent, revision } = await fixture();
    const update = Revision.findOneAndUpdate.bind(Revision);
    race.mock.method(Revision, "findOneAndUpdate", async (...args) => {
      const result = await update(...args);
      await Problem.deleteOne({ _id: parent._id });
      return result;
    });
    await expectError(skipRevisionService(revision.id, { expectedVersion: 0 }, owner), 404, "Problem not found");
    const saved = await snapshot(revision.id);
    assert.equal(saved.status, "skipped");
    assert.equal(saved.__v, 1);
  });

  await t.test("a revision deleted before the conditional update returns 404", async (race) => {
    const { revision } = await fixture();
    const update = Revision.findOneAndUpdate.bind(Revision);
    race.mock.method(Revision, "findOneAndUpdate", async (...args) => {
      await Revision.deleteOne({ _id: revision._id });
      return update(...args);
    });
    await expectError(skipRevisionService(revision.id, { expectedVersion: 0 }, owner), 404, "Revision not found");
    assert.equal(await snapshot(revision.id), null);
  });

  await t.test("unexpected database failures remain sanitized by the existing error handler", async (failure) => {
    const { revision } = await fixture();
    const before = await snapshot(revision.id);
    failure.mock.method(Revision, "findOneAndUpdate", async () => {
      throw new Error("private database details and rejected values");
    });
    let caught;
    try { await skipRevisionService(revision.id, { expectedVersion: 0 }, owner); }
    catch (error) { caught = error; }
    assert.ok(caught);
    const response = {
      status(code) { this.code = code; return this; },
      json(body) { this.body = body; return this; },
    };
    errorMiddleware(caught, {}, response, () => assert.fail("unexpected next"));
    assert.equal(response.code, 500);
    assert.deepEqual(response.body, { success: false, message: "Internal Server Error", errors: null });
    assert.deepEqual(await snapshot(revision.id), before);
  });
});
