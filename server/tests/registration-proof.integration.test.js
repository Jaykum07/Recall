import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import bcrypt from "bcrypt";
import mongoose from "mongoose";
import request from "supertest";
import app from "../src/app.js";
import User from "../src/models/user.model.js";
import OtpChallenge from "../src/models/otp-challenge.model.js";
import { hashRegistrationProof, generateRegistrationProof } from "../src/services/otp-crypto.js";
import { createVerifiedChallenge } from "./helpers/verified-challenge.js";
import { startTestMongoDB } from "./helpers/mongodb.js";

test("registration consumes verified proofs transactionally", {
  skip: !process.env.MONGOD_BINARY && "Set MONGOD_BINARY to enable isolated MongoDB tests",
  timeout: 60000,
}, async (t) => {
  for (const [key, value] of Object.entries({
    JWT_SECRET: randomBytes(32).toString("hex"), JWT_ISSUER: "recall-test", JWT_AUDIENCE: "recall-client",
    OTP_HMAC_SECRET: randomBytes(32).toString("hex"), EMAIL_RATE_LIMIT_HMAC_SECRET: randomBytes(32).toString("hex"),
    EMAIL_PROVIDER_API_KEY: "re_test_private_key", EMAIL_FROM: "Recall <verify@example.com>",
  })) {
    const previous = process.env[key];
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
    process.env[key] = value;
  }
  await startTestMongoDB(t, "recall_registration_proof_test");
  await Promise.all([User.init(), OtpChallenge.init()]);
  const challenges = mongoose.connection.db.collection("otpchallenges");
  const limits = mongoose.connection.db.collection("auth_rate_limits");
  const email = "user@example.com";
  const password = "example-only-registration-password";
  const fail = { success: false, message: "Registration could not be completed", errors: null };
  const register = (proof, extra = {}) => request(app).post("/api/auth/register")
    .send({ name: "Jay", email, password, registrationProof: proof, ...extra });
  const reset = async () => {
    await User.deleteMany({});
    await challenges.deleteMany({});
    await limits.deleteMany({});
  };

  await t.test("send, verify, and register completes the real endpoint workflow", async (subtest) => {
    await reset();
    let sentCode;
    subtest.mock.method(globalThis, "fetch", async (url, options) => {
      const payload = JSON.parse(options.body);
      sentCode = /verification code is (\d{6})/.exec(payload.text)[1];
      return { ok: true, json: async () => ({ id: "safe-message-id" }) };
    });
    await request(app).post("/api/auth/verification/send").send({ email }).expect(202);
    const verified = await request(app).post("/api/auth/verification/verify").send({ email, code: sentCode }).expect(200);
    await register(verified.body.data.registrationProof).expect(201);
    assert.equal((await challenges.findOne({ email })).status, "consumed");
  });

  await t.test("successful registration consumes a proof and returns safe user data", async (subtest) => {
    await reset();
    const proof = await createVerifiedChallenge(email);
    const log = subtest.mock.method(console, "log", () => {});
    const res = await register(proof, { email: " USER@EXAMPLE.COM " }).expect(201);
    assert.deepEqual(Object.keys(res.body.data.user).sort(), ["email", "id", "name"]);
    assert.equal(res.body.data.user.email, email);
    const user = await User.findOne({ email }).select("+passwordHash");
    assert.ok(user.emailVerifiedAt instanceof Date);
    assert.ok(await bcrypt.compare(password, user.passwordHash));
    const challenge = await challenges.findOne({ email });
    assert.equal(challenge.status, "consumed");
    assert.equal(challenge.proofHash, null);
    assert.ok(!JSON.stringify(challenge).includes(proof));
    assert.ok(!JSON.stringify(res.body).includes(proof));
    assert.ok(!JSON.stringify(log.mock.calls.map((call) => call.arguments)).includes(proof));
    assert.deepEqual((await register(proof).expect(400)).body, fail);
  });

  await t.test("missing, malformed, wrong, mismatched, expired, consumed and superseded proofs fail", async () => {
    await reset();
    const missing = await request(app).post("/api/auth/register").send({ name: "Jay", email, password }).expect(400);
    assert.equal(missing.body.message, "Validation failed");
    const malformed = await register("invalid").expect(400);
    assert.equal(malformed.body.message, "Validation failed");
    const proof = await createVerifiedChallenge(email);
    assert.deepEqual((await register(generateRegistrationProof()).expect(400)).body, fail);
    assert.deepEqual((await register(proof, { email: "other@example.com" }).expect(400)).body, fail);
    await challenges.updateOne({ email }, { $set: { proofExpiresAt: new Date(0) } });
    assert.deepEqual((await register(proof).expect(400)).body, fail);
    await challenges.updateOne({ email }, { $set: { status: "consumed" } });
    assert.deepEqual((await register(proof).expect(400)).body, fail);
    await createVerifiedChallenge(email);
    assert.deepEqual((await register(proof).expect(400)).body, fail);
    await challenges.deleteMany({});
    assert.deepEqual((await register(proof).expect(400)).body, fail);
    assert.equal(await User.countDocuments(), 0);
  });

  await t.test("duplicate email has the same error as an invalid proof and rolls back consumption", async () => {
    await reset();
    await User.create({ name: "Existing", email, passwordHash: "test-only-placeholder" });
    const proof = await createVerifiedChallenge(email);
    const before = await challenges.findOne({ email });
    const duplicate = await register(proof).expect(400);
    assert.deepEqual(duplicate.body, fail);
    assert.deepEqual((await register(generateRegistrationProof()).expect(400)).body, duplicate.body);
    const after = await challenges.findOne({ email });
    assert.equal(after.status, "verified");
    assert.equal(after.proofHash, before.proofHash);
    assert.equal(await User.countDocuments({ email }), 1);
  });

  await t.test("parallel requests using one proof create at most one user", async () => {
    await reset();
    const proof = await createVerifiedChallenge(email);
    const responses = await Promise.all(Array.from({ length: 4 }, () => register(proof)));
    assert.equal(responses.filter((res) => res.status === 201).length, 1);
    for (const res of responses.filter((res) => res.status !== 201)) {
      assert.equal(res.status, 400);
      assert.deepEqual(res.body, fail);
    }
    assert.equal(await User.countDocuments({ email }), 1);
    const challenge = await challenges.findOne({ email });
    assert.equal(challenge.status, "consumed");
    assert.equal(challenge.proofHash, null);
  });

  await t.test("concurrent duplicate-email attempts preserve the verified proof", async () => {
    await reset();
    await User.create({ name: "Existing", email, passwordHash: "test-only-placeholder" });
    const proof = await createVerifiedChallenge(email);
    const responses = await Promise.all([register(proof), register(proof)]);
    for (const res of responses) {
      assert.equal(res.status, 400);
      assert.deepEqual(res.body, fail);
    }
    const challenge = await challenges.findOne({ email });
    assert.equal(challenge.status, "verified");
    assert.equal(challenge.proofHash, hashRegistrationProof(proof));
    assert.equal(await User.countDocuments({ email }), 1);
  });

  await t.test("user creation failure rolls back proof consumption", async (subtest) => {
    await reset();
    const proof = await createVerifiedChallenge(email);
    const create = User.create.bind(User);
    const mock = subtest.mock.method(User, "create", async (...args) => {
      await create(...args);
      throw new Error("private database details");
    });
    const res = await register(proof).expect(500);
    assert.deepEqual(res.body, { success: false, message: "Internal Server Error", errors: null });
    assert.equal(await User.countDocuments({ email }), 0);
    const challenge = await challenges.findOne({ email });
    assert.equal(challenge.status, "verified");
    assert.equal(challenge.proofHash, hashRegistrationProof(proof));
    mock.mock.restore();
    await register(proof).expect(201);
  });

  await t.test("a transient transaction error is retried safely", async (subtest) => {
    await reset();
    const proof = await createVerifiedChallenge(email);
    const original = OtpChallenge.collection.findOneAndUpdate.bind(OtpChallenge.collection);
    let attempts = 0;
    subtest.mock.method(OtpChallenge.collection, "findOneAndUpdate", async (...args) => {
      attempts++;
      if (attempts === 1) {
        const error = new mongoose.mongo.MongoServerError({ message: "simulated transient conflict" });
        error.addErrorLabel("TransientTransactionError");
        throw error;
      }
      return original(...args);
    });
    await register(proof).expect(201);
    assert.ok(attempts >= 2);
    assert.equal(await User.countDocuments({ email }), 1);
  });

  await t.test("legacy users without verification timestamps can still log in", async () => {
    await reset();
    const passwordHash = await bcrypt.hash(password, 12);
    await User.collection.insertOne({ name: "Legacy", email, passwordHash });
    const res = await request(app).post("/api/auth/login").send({ email, password }).expect(200);
    assert.equal(res.body.data.user.email, email);
    assert.equal(typeof res.body.data.accessToken, "string");
    assert.deepEqual(Object.keys(res.body.data.user).sort(), ["email", "id", "name"]);
  });
});
