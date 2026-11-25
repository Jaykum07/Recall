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
import {
  getDueRevisionsService,
  getOverdueRevisionsService,
  completeRevisionService,
  skipRevisionService,
  rescheduleRevisionService,
} from "../src/services/revision.service.js";

// Never load .env or use MONGO_URI: every write goes to this disposable database.
test(
  "Revision queues in isolated MongoDB",
  {
    skip:
      !process.env.MONGOD_BINARY &&
      "Set MONGOD_BINARY to enable isolated revision verification",
    timeout: 60000,
  },
  async (t) => {
    process.env.JWT_SECRET = randomBytes(32).toString("hex");
    process.env.JWT_ISSUER = "recall-revisions-test";
    process.env.JWT_AUDIENCE = "recall-test-client";
    const temporaryRoot = path.resolve(os.tmpdir());
    const dataDirectory = await mkdtemp(
      path.join(temporaryRoot, "recall-revisions-")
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
        !path.basename(resolved).startsWith("recall-revisions-")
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
    for (const name of ["Queue A", "Queue B"]) {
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
    const fixture = async (scheduledFor, user = a, status = "pending") => {
      const parent = await Problem.create({
        userId: user.id,
        problemInfo: {
          problemName: "Queue problem",
          problemUrl: "https://example.org/problem",
          platform: "other",
          difficulty: "easy",
        },
        userLearningInfo: {
          confidence: 3,
          firstSolvedAt: "2026-01-01",
          lastSolvedAt: "2026-01-01",
        },
      });
      const revision = await Revision.create({
        userId: user.id,
        problemId: parent.id,
        revisionNumber: 1,
        scheduledFor,
        status,
        ...(status === "completed"
          ? { confidence: 0, completedAt: new Date() }
          : {}),
      });
      return { parent, revision };
    };
    const ids = (result) => result.revisions.map((r) => r._id.toString());
    const clear = async () => {
      await Revision.deleteMany({});
      await Problem.deleteMany({});
    };

    await t.test(
      "UTC cutoff includes today only in due and excludes terminal/future records",
      async () => {
        await clear();
        const yesterday = await fixture("2026-11-24");
        const today = await fixture("2026-11-25");
        await fixture("2026-11-26");
        await fixture("2026-11-24", a, "completed");
        await fixture("2026-11-24", a, "skipped");
        await fixture("2026-11-24", b);
        const before = await Revision.find().lean();
        assert.deepEqual(ids(await getDueRevisionsService({}, a.id)), [
          yesterday.revision.id,
          today.revision.id,
        ]);
        assert.deepEqual(ids(await getOverdueRevisionsService({}, a.id)), [
          yesterday.revision.id,
        ]);
        assert.deepEqual(await Revision.find().lean(), before);
      }
    );

    await t.test(
      "inaccessible parents between eligible rows do not shorten pages or inflate counts",
      async () => {
        await clear();
        const first = await fixture("2026-11-20");
        for (const state of ["deleted", "ownerless", "foreign", "missing"]) {
          const { parent, revision } = await fixture("2026-11-21");
          if (state === "deleted") await Problem.deleteOne({ _id: parent._id });
          if (state === "ownerless")
            await Problem.collection.updateOne(
              { _id: parent._id },
              { $unset: { userId: "" } }
            );
          if (state === "foreign")
            await Problem.updateOne(
              { _id: parent._id },
              { $set: { userId: b.id } }
            );
          if (state === "missing")
            await Revision.collection.updateOne(
              { _id: revision._id },
              { $set: { problemId: new mongoose.Types.ObjectId() } }
            );
        }
        const second = await fixture("2026-11-22");
        const third = await fixture("2026-11-22");
        // Equal scheduled dates use the ObjectId as the deterministic tie-breaker.
        const expected = [second.revision.id, third.revision.id].sort();
        for (const queue of [
          getDueRevisionsService,
          getOverdueRevisionsService,
        ]) {
          const result = await queue({ page: 1, limit: 2 }, a.id);
          assert.deepEqual(ids(result), [first.revision.id, expected[0]]);
          assert.deepEqual(result.pagination, {
            page: 1,
            limit: 2,
            totalRevisions: 3,
            totalPages: 2,
            hasNextPage: true,
            hasPreviousPage: false,
          });
          assert.ok(
            result.revisions.every((r) => !Object.hasOwn(r, "ownedParent"))
          );
          assert.deepEqual(ids(await queue({ page: 2, limit: 2 }, a.id)), [
            expected[1],
          ]);
          const beyond = await queue({ page: 3, limit: 2 }, a.id);
          assert.deepEqual(ids(beyond), []);
          assert.equal(beyond.pagination.totalRevisions, 3);
        }
      }
    );

    await t.test(
      "completion, skipping and rescheduling services change queue membership",
      async () => {
        await clear();
        for (const operation of [
          completeRevisionService,
          skipRevisionService,
        ]) {
          const { revision } = await fixture("2026-11-24");
          await operation(
            revision.id,
            { expectedVersion: 0, confidence: 0 },
            a.id
          );
          assert.deepEqual(ids(await getDueRevisionsService({}, a.id)), []);
          assert.deepEqual(ids(await getOverdueRevisionsService({}, a.id)), []);
        }
        const { revision } = await fixture("2026-11-24");
        await rescheduleRevisionService(
          revision.id,
          {
            expectedVersion: 0,
            scheduledFor: new Date("2026-11-25T00:00:00Z"),
          },
          a.id
        );
        assert.deepEqual(ids(await getDueRevisionsService({}, a.id)), [
          revision.id,
        ]);
        assert.deepEqual(ids(await getOverdueRevisionsService({}, a.id)), []);
        await rescheduleRevisionService(
          revision.id,
          {
            expectedVersion: 1,
            scheduledFor: new Date("2026-11-26T00:00:00Z"),
          },
          a.id
        );
        assert.deepEqual(ids(await getDueRevisionsService({}, a.id)), []);
        t.mock.timers.setTime(Date.parse("2026-11-26T00:00:00Z"));
        assert.deepEqual(ids(await getDueRevisionsService({}, a.id)), [
          revision.id,
        ]);
        assert.deepEqual(ids(await getOverdueRevisionsService({}, a.id)), []);
        t.mock.timers.setTime(Date.parse("2026-11-25T23:30:00Z"));
      }
    );

    const get = (kind, query = {}, user = a) =>
      request(app)
        .get(`/api/revisions/${kind}`)
        .set("Authorization", `Bearer ${user.token}`)
        .query(query);

    await t.test(
      "HTTP queues expose the approved envelope and pagination",
      async () => {
        await clear();
        const { revision } = await fixture("2026-11-24");
        const before = await Problem.find().lean();
        for (const kind of ["due", "overdue"]) {
          const response = await get(kind);
          assert.equal(response.status, 200);
          assert.equal(response.body.success, true);
          assert.equal(
            response.body.message,
            kind === "due"
              ? "Due revisions fetched"
              : "Overdue revisions fetched"
          );
          assert.deepEqual(ids(response.body.data), [revision.id]);
          assert.equal(response.body.data.revisions[0].__v, 0);
          assert.equal(
            response.body.data.revisions[0].scheduledFor,
            "2026-11-24T00:00:00.000Z"
          );
          assert.deepEqual(response.body.data.pagination, {
            page: 1,
            limit: 10,
            totalRevisions: 1,
            totalPages: 1,
            hasNextPage: false,
            hasPreviousPage: false,
          });
          const empty = await get(kind, {}, b);
          assert.deepEqual(empty.body.data, {
            revisions: [],
            pagination: {
              page: 1,
              limit: 10,
              totalRevisions: 0,
              totalPages: 0,
              hasNextPage: false,
              hasPreviousPage: false,
            },
          });
          const beyond = await get(kind, { page: 100001, limit: 1 });
          assert.equal(beyond.status, 200);
          assert.deepEqual(beyond.body.data.revisions, []);
          assert.equal(beyond.body.data.pagination.totalRevisions, 1);
          assert.equal(beyond.body.data.pagination.hasPreviousPage, true);
          assert.equal((await get(kind, { limit: 100 })).status, 200);
        }
        assert.deepEqual(await Problem.find().lean(), before);
      }
    );

    await t.test(
      "HTTP validation rejects malformed queries and authenticates first",
      async () => {
        for (const kind of ["due", "overdue"]) {
          for (const query of [
            { page: 0 },
            { limit: 101 },
            { page: 1.5 },
            { page: -1 },
            { page: "bad" },
            { page: [1, 2] },
            { limit: [1, 2] },
            { page: 100002, limit: 1 },
            { userId: b.id },
            { problemId: "bad" },
          ]) {
            const response = await get(kind, query);
            assert.equal(response.status, 400);
            assert.equal(response.body.message, "Validation failed");
            assert.ok(
              response.body.errors.every(
                (e) =>
                  typeof e.field === "string" && typeof e.message === "string"
              )
            );
          }
          for (const token of ["", "Bearer invalid"]) {
            const response = await request(app)
              .get(`/api/revisions/${kind}?page=bad`)
              .set("Authorization", token);
            assert.equal(response.status, 401);
            assert.deepEqual(response.body, {
              success: false,
              message: "Authentication required",
              errors: null,
            });
          }
        }
      }
    );

    await t.test("queue failures are sanitized", async (failure) => {
      failure.mock.method(Revision, "aggregate", async () => {
        throw new Error("private database details");
      });
      for (const kind of ["due", "overdue"]) {
        const response = await get(kind);
        assert.equal(response.status, 500);
        assert.deepEqual(response.body, {
          success: false,
          message: "Internal Server Error",
          errors: null,
        });
      }
    });

    await t.test("deleted users cannot read either queue", async () => {
      await User.deleteOne({ _id: b.id });
      for (const kind of ["due", "overdue"])
        assert.equal((await get(kind, {}, b)).status, 401);
    });
  }
);
