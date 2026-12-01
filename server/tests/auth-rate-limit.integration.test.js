import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose from "mongoose";
import express from "express";
import { rateLimit } from "express-rate-limit";
import request from "supertest";
import app from "../src/app.js";
import { MongoRateLimitStore } from "../src/middleware/mongo-rate-limit.store.js";
import { startTestMongoDB } from "./helpers/mongodb.js";
import { provisionRateLimitIndexes } from "../src/services/rate-limit-indexes.js";
import { invalidateRateLimitReadiness, verifyRateLimitReadiness } from "../src/services/rate-limit-readiness.js";

test("MongoDB authentication rate limits are shared and fail closed", {
  skip: !process.env.MONGOD_BINARY && "Set MONGOD_BINARY to enable isolated MongoDB tests",
  timeout: 60000,
}, async (t) => {
  const uri = await startTestMongoDB(t, "recall_rate_limit_test");
  const first = new MongoRateLimitStore("shared-test");
  const second = new MongoRateLimitStore("shared-test");
  const separate = new MongoRateLimitStore("other-test");
  for (const store of [first, second, separate]) store.init({ windowMs: 900000 });

  await t.test("explicit provisioning is repeatable and readiness fails closed without the TTL index", async () => {
    const collection = mongoose.connection.db.collection("auth_rate_limits");
    await collection.dropIndex("resetTime_1");
    invalidateRateLimitReadiness();
    await assert.rejects(verifyRateLimitReadiness());
    await assert.rejects(first.increment("missing-index"));
    await request(app).post("/api/auth/login").send({}).expect(500);
    await provisionRateLimitIndexes(mongoose.connection.db);
    await provisionRateLimitIndexes(mongoose.connection.db);
    await verifyRateLimitReadiness();
    const indexes = await collection.indexes();
    assert.ok(indexes.some((index) => index.name === "_id_"));
    assert.ok(indexes.some((index) => index.key.resetTime === 1 && index.expireAfterSeconds === 0));
  });

  await t.test("runtime requests work when index creation is forbidden", async (runtimeTest) => {
    const db = mongoose.connection.db;
    const collection = db.collection("auth_rate_limits");
    const forbidden = runtimeTest.mock.method(collection, "createIndex", async () => { throw new Error("DDL forbidden"); });
    const getCollection = db.collection.bind(db);
    runtimeTest.mock.method(db, "collection", (name, ...args) => name === "auth_rate_limits" ? collection : getCollection(name, ...args));
    assert.equal((await first.increment("restricted-role")).totalHits, 1);
    const instance = express();
    instance.use(rateLimit({ windowMs: 900000, limit: 20, store: new MongoRateLimitStore("restricted-request") }));
    instance.get("/", (req, res) => res.sendStatus(200));
    await request(instance).get("/").expect(200);
    assert.equal(forbidden.mock.callCount(), 0);
  });

  await t.test("atomic increments are shared, namespaced, and reset on expiry", async () => {
    const increments = await Promise.all(
      Array.from({ length: 40 }, (_, index) => (index % 2 ? first : second).increment("client")),
    );
    assert.deepEqual(increments.map((entry) => entry.totalHits).sort((a, b) => a - b),
      Array.from({ length: 40 }, (_, index) => index + 1));
    assert.ok(increments.every((entry) => entry.resetTime instanceof Date));
    assert.equal((await separate.increment("client")).totalHits, 1);

    const collection = mongoose.connection.db.collection("auth_rate_limits");
    const indexes = await collection.indexes();
    assert.ok(indexes.some((index) => index.key.resetTime === 1 && index.expireAfterSeconds === 0));
    await collection.updateOne({ _id: first.prefix + "client" }, { $set: { resetTime: new Date(0) } });
    const reset = await first.increment("client");
    assert.equal(reset.totalHits, 1);
    assert.ok(reset.resetTime > new Date());
    assert.equal((await second.increment("client")).totalHits, 2);
    await first.decrement("client");
    assert.equal((await second.increment("client")).totalHits, 2);
    await first.resetKey("client");
    assert.equal((await second.increment("client")).totalHits, 1);
  });

  await t.test("two middleware instances enforce the same limit", async () => {
    const instances = [0, 1].map(() => {
      const instance = express();
      instance.use(rateLimit({
        windowMs: 900000,
        limit: 20,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        store: new MongoRateLimitStore("instances-test"),
      }));
      instance.get("/", (req, res) => res.sendStatus(200));
      return instance;
    });
    for (let i = 0; i < 20; i++) {
      await request(instances[i % 2]).get("/").expect(200);
    }
    await request(instances[0]).get("/").expect(429).expect("Retry-After", /\d+/).expect("RateLimit", /r=0/);
  });

  await t.test("login and registration preserve separate limits, messages and headers", async () => {
    for (const endpoint of ["login", "register"]) {
      for (let i = 0; i < 20; i++) {
        await request(app).post(`/api/auth/${endpoint}`).send({}).expect(400);
      }
      const res = await request(app).post(`/api/auth/${endpoint}`).send({}).expect(429);
      assert.deepEqual(res.body, {
        success: false,
        message: `Too many ${endpoint === "login" ? "login" : "registration"} attempts. Please try again later.`,
        errors: null,
      });
      assert.ok(res.headers["retry-after"]);
      assert.match(res.headers.ratelimit, /r=0/);
      assert.match(res.headers["ratelimit-policy"], /q=20/);
    }
  });

  await t.test("forwarded IP headers cannot bypass the limit without a trusted proxy", async (proxyTest) => {
    proxyTest.mock.method(console, "error", () => {});
    await request(app).post("/api/auth/login")
      .set("X-Forwarded-For", "203.0.113.10").send({}).expect(429);
  });

  await t.test("database errors do not reach authentication handlers", async (failureTest) => {
    failureTest.mock.method(MongoRateLimitStore.prototype, "collection", async () => {
      throw new Error("private database details");
    });
    for (const endpoint of ["login", "register"]) {
      const res = await request(app).post(`/api/auth/${endpoint}`).send({}).expect(500);
      assert.deepEqual(res.body, { success: false, message: "Internal Server Error", errors: null });
    }
  });

  await t.test("reconnection requires read-only re-verification and performs no DDL", async (reconnectTest) => {
    await mongoose.disconnect();
    await assert.rejects(first.increment("reconnect"));
    await mongoose.connect(uri);
    const collection = mongoose.connection.db.collection("auth_rate_limits");
    const forbidden = reconnectTest.mock.method(collection, "createIndex", async () => { throw new Error("DDL forbidden"); });
    const db = mongoose.connection.db;
    const getCollection = db.collection.bind(db);
    reconnectTest.mock.method(db, "collection", (name, ...args) => name === "auth_rate_limits" ? collection : getCollection(name, ...args));
    await verifyRateLimitReadiness();
    assert.equal((await first.increment("reconnect")).totalHits, 1);
    assert.equal(forbidden.mock.callCount(), 0);
  });

  await t.test("a disconnected database fails closed", async () => {
    await mongoose.disconnect();
    for (const endpoint of ["login", "register"]) {
      const res = await request(app).post(`/api/auth/${endpoint}`).send({}).expect(500);
      assert.deepEqual(res.body, { success: false, message: "Internal Server Error", errors: null });
    }
  });
});
