import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose from "mongoose";
import app from "../src/app.js";
import request from "supertest";
import { databaseSchema, provisionDatabaseSchema, verifyDatabaseSchema } from "../src/services/database-schema.js";
import { invalidateDatabaseReadiness, verifyDatabaseReadiness } from "../src/services/database-readiness.js";
import { startTestMongoDB } from "./helpers/mongodb.js";
import User from "../src/models/user.model.js";
import { createTopicService } from "../src/services/topic.service.js";
import { createProblemService } from "../src/services/problem.service.js";
import { MongoRateLimitStore } from "../src/middleware/mongo-rate-limit.store.js";

test("database provisioning and readiness use an isolated replica set", {
  skip: !process.env.MONGOD_BINARY && "Set MONGOD_BINARY to enable isolated MongoDB tests",
  timeout: 90000,
}, async (t) => {
  const uri = await startTestMongoDB(t, "recall_schema_runtime");
  const db = mongoose.connection.getClient().db("recall_schema_fresh");
  await t.test("fresh provisioning creates every collection, index, and validator and is repeatable", async () => {
    await assert.rejects(verifyDatabaseSchema(db), /Missing collection/);
    await provisionDatabaseSchema(db);
    await verifyDatabaseSchema(db);
    await provisionDatabaseSchema(db);
    assert.equal(databaseSchema.length, 6);
  });
  await t.test("missing indexes are added without changing existing documents", async () => {
    const collection = db.collection("users");
    const record = { email: "schema-test@example.com", name: "Preserved" };
    await collection.insertOne(record);
    await collection.dropIndex("email_1");
    await assert.rejects(verifyDatabaseSchema(db), /Missing index: users/);
    await provisionDatabaseSchema(db);
    assert.deepEqual(await collection.findOne({ _id: record._id }), record);
  });
  await t.test("a missing validator is installed on an existing collection", async () => {
    await db.command({ collMod: "otpchallenges", validator: {} });
    await assert.rejects(verifyDatabaseSchema(db), /Missing validator: otpchallenges/);
    await provisionDatabaseSchema(db);
    await verifyDatabaseSchema(db);
  });
  await t.test("invalid existing documents prevent validator installation without data loss", async () => {
    const invalidDb = mongoose.connection.getClient().db("recall_schema_invalid_data");
    await invalidDb.createCollection("otpchallenges");
    const document = { email: "legacy@example.com" };
    await invalidDb.collection("otpchallenges").insertOne(document);
    await assert.rejects(provisionDatabaseSchema(invalidDb), /Existing documents violate validator: otpchallenges/);
    assert.deepEqual(await invalidDb.collection("otpchallenges").findOne({ _id: document._id }), document);
    const info = await invalidDb.listCollections({ name: "otpchallenges" }).next();
    assert.equal(info.options.validator, undefined);
  });
  await t.test("incompatible validators and indexes are rejected without replacement", async () => {
    await db.command({ collMod: "otpchallenges", validator: { $jsonSchema: { bsonType: "object" } } });
    await assert.rejects(provisionDatabaseSchema(db), /Incompatible validator: otpchallenges/);
    const info = await db.listCollections({ name: "otpchallenges" }).next();
    assert.deepEqual(info.options.validator, { $jsonSchema: { bsonType: "object" } });
    const expected = databaseSchema.find((spec) => spec.name === "otpchallenges").validator;
    await db.command({ collMod: "otpchallenges", validator: expected });
    await db.collection("users").dropIndex("email_1");
    await db.collection("users").createIndex({ email: 1 });
    await assert.rejects(provisionDatabaseSchema(db), /Incompatible index: users/);
    assert.equal((await db.collection("users").indexes()).find((index) => index.name === "email_1").unique, undefined);
  });
  await t.test("readiness blocks requests after invalidation and recovers after reconnect", async () => {
    app.locals.requireDatabaseReadiness = true;
    t.after(() => { delete app.locals.requireDatabaseReadiness; });
    invalidateDatabaseReadiness();
    await request(app).get("/api/topics").expect(503);
    await request(app).get("/api/health").expect(200);
    await verifyDatabaseReadiness();
    await request(app).get("/api/topics").expect(401);
    await mongoose.disconnect();
    await mongoose.connect(uri);
    await verifyDatabaseReadiness();
    await request(app).get("/api/topics").expect(401);
  });
  await t.test("an older in-flight readiness check cannot restore invalidated readiness", async (subtest) => {
    const currentDb = mongoose.connection.db;
    const original = currentDb.listCollections.bind(currentDb);
    let release;
    let started;
    const barrier = new Promise((resolve) => { release = resolve; });
    const waiting = new Promise((resolve) => { started = resolve; });
    let first = true;
    subtest.mock.method(currentDb, "listCollections", (...args) => {
      const cursor = original(...args);
      if (!first) return cursor;
      first = false;
      return { next: async () => { started(); await barrier; return cursor.next(); } };
    });
    const pending = verifyDatabaseReadiness();
    await waiting;
    invalidateDatabaseReadiness();
    release();
    await assert.rejects(pending, /readiness invalidated/);
    await request(app).get("/api/topics").expect(503);
    await verifyDatabaseReadiness();
    await request(app).get("/api/topics").expect(401);
  });
  await t.test("runtime verification and requests do not use DDL", async (subtest) => {
    const currentDb = mongoose.connection.db;
    const createCollection = subtest.mock.method(currentDb, "createCollection", () => { throw new Error("DDL forbidden"); });
    const command = subtest.mock.method(currentDb, "command", () => { throw new Error("DDL forbidden"); });
    const createIndex = subtest.mock.method(mongoose.mongo.Collection.prototype, "createIndex", () => { throw new Error("DDL forbidden"); });
    await verifyDatabaseReadiness();
    await request(app).get("/api/topics").expect(401);
    const user = await User.create({ name: "Runtime User", email: "runtime@example.com", passwordHash: "test-only" });
    const topic = await createTopicService({ name: "Runtime Topic" }, user.id);
    const problem = await createProblemService({
      problemInfo: { problemName: "Runtime Problem", problemUrl: "https://example.com/problem", platform: "other", difficulty: "easy", topicIds: [topic.id] },
      userLearningInfo: { firstSolvedAt: new Date("2026-01-01T00:00:00Z"), lastSolvedAt: new Date("2026-01-01T00:00:00Z") },
    }, user.id);
    assert.equal(problem.problemInfo.topicIds[0].toString(), topic.id);
    const limiter = new MongoRateLimitStore("schema-runtime-test");
    limiter.init({ windowMs: 60000 });
    assert.equal((await limiter.increment("test")).totalHits, 1);
    assert.equal(createCollection.mock.callCount(), 0);
    assert.equal(command.mock.callCount(), 0);
    assert.equal(createIndex.mock.callCount(), 0);
  });
});
