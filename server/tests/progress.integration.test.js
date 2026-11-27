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
import User from "../src/models/user.model.js";


// Never load .env or use MONGO_URI: every write goes to this disposable database.
test(
  "Progress summary in isolated MongoDB",
  {
    skip:
      !process.env.MONGOD_BINARY &&
      "Set MONGOD_BINARY to enable isolated revision verification",
    timeout: 60000,
  },
  async (t) => {
    process.env.JWT_SECRET = randomBytes(32).toString("hex");
    process.env.JWT_ISSUER = "recall-progress-test";
    process.env.JWT_AUDIENCE = "recall-test-client";
    const temporaryRoot = path.resolve(os.tmpdir());
    const dataDirectory = await mkdtemp(
      path.join(temporaryRoot, "recall-progress-")
    );
    let mongod;
    t.after(async () => {
      await mongoose.disconnect();
      if (mongod && mongod.exitCode === null && mongod.signalCode === null) {
        const stopped = once(mongod, "exit");
        mongod.kill();
        await stopped;
      }
      const resolved = path.resolve(dataDirectory);
      if (
        path.dirname(resolved) !== temporaryRoot ||
        !path.basename(resolved).startsWith("recall-progress-")
      ) {
        throw new Error(
          "Refusing cleanup outside the test temporary directory"
        );
      }
      await rm(resolved, { recursive: true, force: true });
    });

    const portProbe = net.createServer();
    portProbe.listen(0, "127.0.0.1");
    await once(portProbe, "listening");
    const port = portProbe.address().port;
    await new Promise((resolve, reject) =>
      portProbe.close((error) => (error ? reject(error) : resolve()))
    );
    mongod = spawn(
      process.env.MONGOD_BINARY,
      [
        "--dbpath",
        dataDirectory,
        "--port",
        String(port),
        "--bind_ip",
        "127.0.0.1",
        "--setParameter",
        "diagnosticDataCollectionEnabled=false",
        "--quiet",
      ],
      { windowsHide: true, stdio: "ignore" }
    );
    let startupError;
    mongod.on("error", (error) => {
      startupError = error;
    });
    let connected = false;
    for (let attempt = 0; attempt < 40; attempt++) {
      if (startupError || mongod.exitCode !== null)
        throw new Error("Isolated MongoDB process could not start");
      try {
        await mongoose.connect(
          `mongodb://127.0.0.1:${port}/recall_revision_test`,
          { serverSelectionTimeoutMS: 500 }
        );
        connected = true;
        break;
      } catch {
        await delay(100);
      }
    }
    assert.ok(connected, "Isolated MongoDB must start before testing");
    await Promise.all([Problem.init(), Revision.init()]);

    // Freeze only Date, leaving MongoDB/network timers real. This instant is already
    // November 26 in India, but still November 25 UTC.
    t.mock.timers.enable({
      apis: ["Date"],
      now: new Date("2026-11-25T23:30:00Z"),
    });
    const users = [];
    for (const name of ["Summary A", "Summary B"]) {
      const credentials = {
        email: `${name.replaceAll(" ", "")}@example.com`,
        password: "example-only-queue-password",
      };
      assert.equal(
        (
          await request(app)
            .post("/api/auth/register")
            .send({ name, ...credentials })
        ).status,
        201
      );
      const login = await request(app)
        .post("/api/auth/login")
        .send(credentials);
      assert.equal(login.status, 200);
      users.push({
        id: login.body.data.user.id,
        token: login.body.data.accessToken,
      });
    }
    const [a, b] = users;
    const summary = (user = a, query = {}) => request(app).get("/api/progress/summary")
      .set("Authorization", `Bearer ${user.token}`).query(query);
    const clear = async () => { await Revision.deleteMany({}); await Problem.deleteMany({}); };
    const parent = (user = a) => Problem.create({
      userId: user.id,
      problemInfo: { problemName: "Summary problem", problemUrl: "https://example.org/problem", platform: "other", difficulty: "easy" },
      userLearningInfo: { confidence: 3, firstSolvedAt: "2026-01-01", lastSolvedAt: "2026-01-01" },
    });
    const revision = (problem, status = "pending", day = "2026-11-24", number = 1, user = a) => Revision.create({
      userId: user.id, problemId: problem._id, revisionNumber: number, scheduledFor: day, status,
      ...(status === "completed" ? { confidence: 0, completedAt: new Date("2026-01-02T12:00:00Z") } : {}),
    });
    const zero = { totalProblems: 0, dueRevisions: 0, overdueRevisions: 0, completedRevisions: 0, todayStartUTC: "2026-11-25T00:00:00.000Z" };

    await t.test("authentication precedes query validation and all query parameters are rejected", async (validation) => {
      const aggregate = validation.mock.method(Revision, "aggregate", () => { throw new Error("Must not query counts"); });
      for (const token of ["", "Bearer invalid"]) {
        const response = await request(app).get("/api/progress/summary?userId=spoofed").set("Authorization", token);
        assert.equal(response.status, 401);
        assert.deepEqual(response.body, { success: false, message: "Authentication required", errors: null });
      }
      for (const query of [{ userId: b.id }, { page: 1 }, { date: "2020-01-01" }, { userId: [a.id, b.id] }]) {
        const response = await summary(a, query);
        assert.equal(response.status, 400);
        assert.deepEqual(response.body, { success: false, message: "Validation failed", errors: [{ field: "", message: "Query parameters are not supported" }] });
      }
      assert.equal(aggregate.mock.callCount(), 0);
    });

    await t.test("new account returns the exact zero-count success envelope", async () => {
      const response = await summary();
      assert.equal(response.status, 200);
      assert.deepEqual(response.body, { success: true, message: "Progress summary fetched", data: zero });
    });

    await t.test("two historical completions count separately for one Problem", async () => {
      await clear();
      const problem = await parent();
      await revision(problem, "completed", "2026-01-01", 1);
      await revision(problem, "completed", "2026-01-02", 2);
      const response = await summary();
      assert.equal(response.status, 200);
      assert.deepEqual(response.body.data, { ...zero, totalProblems: 1, completedRevisions: 2 });
    });

    await t.test("UTC boundaries match queue totals on an unchanged fixture and ignore skipped/future rows", async () => {
      await clear();
      for (const day of ["2026-11-24", "2026-11-25", "2026-11-26"]) await revision(await parent(), "pending", day);
      await revision(await parent(), "skipped");
      const response = await summary();
      assert.equal(response.status, 200);
      assert.deepEqual(response.body.data, { ...zero, totalProblems: 4, dueRevisions: 2, overdueRevisions: 1 });
      for (const kind of ["due", "overdue"]) {
        const queue = await request(app).get(`/api/revisions/${kind}`).set("Authorization", `Bearer ${a.token}`);
        assert.equal(queue.status, 200);
        assert.equal(response.body.data[`${kind}Revisions`], queue.body.data.pagination.totalRevisions);
      }
      assert.deepEqual((await summary(b)).body.data, zero);
    });

    await t.test("missing, deleted, ownerless and foreign parents and foreign revisions are excluded", async () => {
      await clear();
      for (const state of ["missing", "deleted", "ownerless", "foreign", "foreignRevision"]) {
        const problem = state === "missing" ? { _id: new mongoose.Types.ObjectId() } : await parent(state === "foreign" ? b : a);
        const user = state === "foreignRevision" ? b : a;
        await revision(problem, "pending", "2026-11-24", 1, user);
        await revision(problem, "completed", "2026-01-01", 2, user);
        if (state === "deleted") await Problem.deleteOne({ _id: problem._id });
        if (state === "ownerless") await Problem.collection.updateOne({ _id: problem._id }, { $unset: { userId: "" } });
      }
      const response = await summary();
      assert.equal(response.status, 200);
      assert.deepEqual(response.body.data, { ...zero, totalProblems: 1 });
    });

    await t.test("HTTP reschedule and completion change counts without creating another revision or changing Problem data", async () => {
      await clear();
      const problem = await parent();
      const before = await Problem.findById(problem._id).lean();
      const scheduled = await request(app).post("/api/revisions").set("Authorization", `Bearer ${a.token}`)
        .send({ problemId: problem.id, scheduledFor: "2026-11-24" });
      assert.equal(scheduled.status, 201);
      const id = scheduled.body.data._id;
      assert.deepEqual((await summary()).body.data, { ...zero, totalProblems: 1, dueRevisions: 1, overdueRevisions: 1 });
      const rescheduled = await request(app).patch(`/api/revisions/${id}/reschedule`).set("Authorization", `Bearer ${a.token}`)
        .send({ scheduledFor: "2026-11-25", expectedVersion: 0 });
      assert.equal(rescheduled.status, 200);
      assert.deepEqual((await summary()).body.data, { ...zero, totalProblems: 1, dueRevisions: 1 });
      const completed = await request(app).patch(`/api/revisions/${id}/complete`).set("Authorization", `Bearer ${a.token}`)
        .send({ confidence: 0, expectedVersion: 1 });
      assert.equal(completed.status, 200);
      assert.deepEqual((await summary()).body.data, { ...zero, totalProblems: 1, completedRevisions: 1 });
      assert.equal(await Revision.countDocuments({ problemId: problem._id }), 1);
      assert.deepEqual(await Problem.findById(problem._id).lean(), before);
    });

    await t.test("database failures are sanitized and deleted users cannot read counts", async (failure) => {
      const aggregate = failure.mock.method(Revision, "aggregate", async () => { throw new Error("private database metadata"); });
      const response = await summary();
      assert.equal(response.status, 500);
      assert.deepEqual(response.body, { success: false, message: "Internal Server Error", errors: null });
      aggregate.mock.restore();
      await User.deleteOne({ _id: b.id });
      assert.equal((await summary(b)).status, 401);
    });
  }
);
