import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import crypto from "node:crypto";
import { test } from "node:test";
import mongoose from "mongoose";
import { ipKeyGenerator } from "express-rate-limit";
import request from "supertest";
import app from "../src/app.js";
import { getEmailRateLimitKey } from "../src/middleware/otp-rate-limit.middleware.js";
import { MongoRateLimitStore } from "../src/middleware/mongo-rate-limit.store.js";
import OtpChallenge from "../src/models/otp-challenge.model.js";
import { hashOtp, hashRegistrationProof } from "../src/services/otp-crypto.js";
import { sendRegistrationVerification } from "../src/services/otp-send.service.js";
import { startTestMongoDB } from "./helpers/mongodb.js";

test("OTP verification enforces expiry, attempts, and generation races", {
  skip: !process.env.MONGOD_BINARY && "Set MONGOD_BINARY to enable isolated MongoDB tests",
  timeout: 60000,
}, async (t) => {
  const settings = {
    OTP_HMAC_SECRET: randomBytes(32).toString("hex"),
    EMAIL_RATE_LIMIT_HMAC_SECRET: randomBytes(32).toString("hex"),
    EMAIL_PROVIDER_API_KEY: "re_test_private_key",
    EMAIL_FROM: "Recall <verify@example.com>",
  };
  for (const [key, value] of Object.entries(settings)) {
    const previous = process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    process.env[key] = value;
  }
  await startTestMongoDB(t, "recall_otp_verify_test");
  await OtpChallenge.init();
  const challenges = mongoose.connection.db.collection("otpchallenges");
  const limits = mongoose.connection.db.collection("auth_rate_limits");
  const email = "user@example.com";
  const code = "004812";
  const wrong = "123456";
  const invalid = { success: false, message: "Invalid or expired verification code", errors: null };
  const verify = (body) => request(app).post("/api/auth/verification/verify").send(body);
  const reset = async (changes = {}) => {
    await challenges.deleteMany({});
    await limits.deleteMany({});
    const challengeId = randomBytes(32).toString("hex");
    await OtpChallenge.create({
      email, challengeId,
      otpDigest: hashOtp({ otp: code, email, challengeId, secret: Buffer.from(settings.OTP_HMAC_SECRET, "hex") }),
      expiresAt: new Date(Date.now() + 600000), lastSentAt: new Date(Date.now() - 61000),
      cleanupAt: new Date(Date.now() + 600000), ...changes,
    });
  };

  await t.test("correct code yields one proof and stores only its hash", async (subtest) => {
    await reset();
    const log = subtest.mock.method(console, "log", () => {});
    const res = await verify({ email: " USER@Example.com ", code }).expect(200);
    assert.equal(res.headers["cache-control"], "no-store");
    assert.equal(res.body.success, true);
    assert.equal(res.body.message, "Email verified");
    assert.equal(res.body.data.expiresIn, 600);
    const proof = res.body.data.registrationProof;
    assert.match(proof, /^[A-Za-z0-9_-]{43}$/);
    const stored = await challenges.findOne({ email });
    assert.equal(stored.status, "verified");
    assert.equal(stored.proofHash, hashRegistrationProof(proof));
    assert.equal(stored.proofExpiresAt - stored.updatedAt, 600000);
    assert.ok(stored.cleanupAt >= stored.proofExpiresAt);
    assert.ok(!Object.values(stored).includes(proof));
    for (const secret of [code, proof, stored.otpDigest, stored.challengeId, settings.EMAIL_PROVIDER_API_KEY]) {
      assert.ok(!JSON.stringify(log.mock.calls.map((call) => call.arguments)).includes(secret));
    }
    for (const secret of [code, stored.otpDigest, stored.challengeId, settings.EMAIL_PROVIDER_API_KEY]) {
      assert.ok(!JSON.stringify(res.body).includes(secret));
    }
    const rejected = await verify({ email, code }).expect(400);
    assert.equal(rejected.headers["cache-control"], "no-store");
    assert.deepEqual(rejected.body, invalid);
  });

  await t.test("wrong attempts exhaust exactly at five and block a correct code", async () => {
    await reset();
    for (let i = 1; i <= 5; i++) {
      assert.deepEqual((await verify({ email, code: wrong }).expect(400)).body, invalid);
      const stored = await challenges.findOne({ email });
      assert.equal(stored.incorrectAttempts, i);
      assert.equal(stored.status, i === 5 ? "exhausted" : "active");
    }
    assert.deepEqual((await verify({ email, code }).expect(400)).body, invalid);
    assert.equal((await challenges.findOne({ email })).incorrectAttempts, 5);
  });

  await t.test("missing and expired challenges share a generic response", async () => {
    await reset({ expiresAt: new Date(Date.now() - 1000) });
    assert.deepEqual((await verify({ email, code }).expect(400)).body, invalid);
    assert.ok(await challenges.findOne({ email }));
    assert.deepEqual((await verify({ email: "missing@example.com", code }).expect(400)).body, invalid);
    assert.equal((await challenges.findOne({ email })).incorrectAttempts, 0);
  });

  await t.test("validation rejects incorrect code formats and unexpected fields", async () => {
    await reset();
    for (const input of [
      { email, code: 4812 }, { email, code: "4812" }, { email, code: "00481x" },
      { email, code: "004812\n" }, { email: "invalid", code }, { email, code, extra: true },
    ]) await verify(input).expect(400);
    assert.equal((await challenges.findOne({ email })).incorrectAttempts, 0);
  });

  await t.test("concurrent correct submissions produce at most one proof", async () => {
    await reset();
    const responses = await Promise.all(Array.from({ length: 6 }, () => verify({ email, code })));
    assert.equal(responses.filter((res) => res.status === 200).length, 1);
    assert.equal(responses.filter((res) => res.status === 400).length, 5);
    const success = responses.find((res) => res.status === 200);
    assert.equal((await challenges.findOne({ email })).proofHash, hashRegistrationProof(success.body.data.registrationProof));
  });

  await t.test("concurrent incorrect submissions cannot exceed five", async () => {
    await reset();
    const responses = await Promise.all(Array.from({ length: 8 }, () => verify({ email, code: wrong })));
    assert.ok(responses.every((res) => res.status === 400));
    const stored = await challenges.findOne({ email });
    assert.equal(stored.incorrectAttempts, 5);
    assert.equal(stored.status, "exhausted");
  });

  await t.test("a correct submission racing with wrong attempts respects exhaustion", async () => {
    await reset();
    const responses = await Promise.all([
      ...Array.from({ length: 5 }, () => verify({ email, code: wrong })), verify({ email, code }),
    ]);
    const stored = await challenges.findOne({ email });
    const success = responses.filter((res) => res.status === 200);
    assert.ok(success.length <= 1);
    if (success.length) {
      assert.equal(stored.status, "verified");
      assert.ok(stored.incorrectAttempts < 5);
    } else {
      assert.equal(stored.status, "exhausted");
      assert.equal(stored.incorrectAttempts, 5);
    }
  });

  await t.test("resend invalidates the previous OTP", async (subtest) => {
    await reset();
    subtest.mock.method(crypto, "randomInt", () => 123456);
    const old = await challenges.findOne({ email });
    await sendRegistrationVerification(email, { sendEmail: async () => ({ messageId: "safe" }) });
    const current = await challenges.findOne({ email });
    assert.notEqual(old.challengeId, current.challengeId);
    assert.deepEqual((await verify({ email, code }).expect(400)).body, invalid);
  });

  await t.test("a resend racing after the verification read rejects the old generation", async (subtest) => {
    await reset();
    const original = OtpChallenge.collection.findOne.bind(OtpChallenge.collection);
    let unblock;
    let notify;
    const read = new Promise((resolve) => { notify = resolve; });
    const release = new Promise((resolve) => { unblock = resolve; });
    subtest.mock.method(OtpChallenge.collection, "findOne", async (...args) => {
      const result = await original(...args);
      notify();
      await release;
      return result;
    });
    const pending = verify({ email, code }).then((response) => response);
    await read;
    try {
      await sendRegistrationVerification(email, { sendEmail: async () => ({ messageId: "safe" }) });
    } finally {
      unblock();
    }
    const res = await pending;
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, invalid);
    assert.equal((await challenges.findOne({ email })).status, "active");
  });

  await t.test("email suppression and IP limits use existing public responses", async () => {
    await reset();
    const resetTime = new Date(Date.now() + 600000);
    await limits.insertOne({ _id: `auth:otp-verify-email-hour:${getEmailRateLimitKey(email)}`, totalHits: 10, resetTime });
    assert.deepEqual((await verify({ email, code }).expect(400)).body, invalid);
    assert.equal((await challenges.findOne({ email })).status, "active");
    await limits.deleteMany({});
    const ipKey = ipKeyGenerator("::ffff:127.0.0.1");
    await limits.insertOne({ _id: `auth:otp-verify-ip-hour:${ipKey}`, totalHits: 30, resetTime });
    const res = await verify({ email, code }).expect(429);
    assert.deepEqual(res.body, { success: false, message: "Too many requests", errors: null });
  });

  await t.test("rate-limit store errors fail closed", async (subtest) => {
    await reset();
    subtest.mock.method(MongoRateLimitStore.prototype, "collection", async () => {
      throw new Error("private database error");
    });
    const res = await verify({ email, code }).expect(500);
    assert.deepEqual(res.body, { success: false, message: "Internal Server Error", errors: null });
    assert.equal((await challenges.findOne({ email })).status, "active");
  });
});
