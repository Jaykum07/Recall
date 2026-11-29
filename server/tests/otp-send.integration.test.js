import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import express from "express";
import mongoose from "mongoose";
import request from "supertest";
import emailjs from "@emailjs/nodejs";
import app from "../src/app.js";
import { sendVerificationController } from "../src/controllers/auth.controller.js";
import { errorMiddleware } from "../src/middleware/error.middleware.js";
import { createOtpRateLimiter } from "../src/middleware/otp-rate-limit.middleware.js";
import OtpChallenge from "../src/models/otp-challenge.model.js";
import User from "../src/models/user.model.js";
import { hashOtp } from "../src/services/otp-crypto.js";
import { sendRegistrationVerification } from "../src/services/otp-send.service.js";
import { sendRegistrationOtpEmail } from "../src/services/registration-email.service.js";
import { validateVerificationSend } from "../src/validators/auth.validator.js";
import { startTestMongoDB } from "./helpers/mongodb.js";

test("OTP send endpoint creates and replaces challenges safely", {
  skip: !process.env.MONGOD_BINARY && "Set MONGOD_BINARY to enable isolated MongoDB tests",
  timeout: 60000,
}, async (t) => {
  const values = {
    EMAIL_PROVIDER: "resend",
    OTP_HMAC_SECRET: randomBytes(32).toString("hex"),
    EMAIL_RATE_LIMIT_HMAC_SECRET: randomBytes(32).toString("hex"),
    EMAIL_PROVIDER_API_KEY: "re_test_private_key",
    EMAIL_FROM: "Recall <verify@example.com>",
  };
  for (const [key, value] of Object.entries(values)) {
    const previous = process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    process.env[key] = value;
  }
  await startTestMongoDB(t, "recall_otp_send_test");
  await Promise.all([OtpChallenge.init(), User.init()]);
  const challenges = mongoose.connection.db.collection("otpchallenges");
  const limits = mongoose.connection.db.collection("auth_rate_limits");
  const accepted = { success: true, message: "If eligible, a verification code will be sent.", data: null };
  const deliveries = [];
  let fetchResponse = { ok: true, json: async () => ({ id: "message-safe-id" }) };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    deliveries.push(JSON.parse(options.body));
    if (fetchResponse instanceof Error) throw fetchResponse;
    return fetchResponse;
  });
  const send = (application, email) => request(application).post("/api/auth/verification/send").send({ email });
  const reset = async () => {
    await challenges.deleteMany({});
    await limits.deleteMany({});
    deliveries.length = 0;
    fetchResponse = { ok: true, json: async () => ({ id: "message-safe-id" }) };
  };
  const makeApp = () => {
    const instance = express();
    instance.use(express.json());
    instance.post("/api/auth/verification/send", createOtpRateLimiter("send"), validateVerificationSend, sendVerificationController);
    instance.use(errorMiddleware);
    return instance;
  };

  await t.test("EmailJS delivery uses the existing challenge flow", async (subtest) => {
    await reset();
    for (const [key, value] of Object.entries({ EMAIL_PROVIDER: "emailjs", EMAILJS_SERVICE_ID: "service_test",
      EMAILJS_TEMPLATE_ID: "template_test", EMAILJS_PUBLIC_KEY: "public_test", EMAILJS_PRIVATE_KEY: "private_test" })) {
      const previous = process.env[key];
      subtest.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
      process.env[key] = value;
    }
    let parameters;
    await sendRegistrationVerification("emailjs@example.com", { sendEmail: (input) =>
      sendRegistrationOtpEmail(input, { emailJsSend: async (service, template, params) => {
        parameters = params;
        return { status: 200 };
      } }) });
    const stored = await challenges.findOne({ email: "emailjs@example.com" });
    assert.match(parameters.otp_code, /^\d{6}$/);
    assert.equal(parameters.to_email, "emailjs@example.com");
    assert.equal(stored.otpDigest, hashOtp({ otp: parameters.otp_code, email: stored.email,
      challengeId: stored.challengeId, secret: Buffer.from(values.OTP_HMAC_SECRET, "hex") }));
    assert.ok(!Object.values(stored).includes(parameters.otp_code));
    subtest.mock.method(emailjs, "send", async () => { throw new Error("private provider response"); });
    const response = await send(app, "emailjs-failure@example.com").expect(202);
    assert.deepEqual(response.body, accepted);
    const failed = await challenges.findOne({ email: "emailjs-failure@example.com" });
    assert.equal(failed.status, "active");
  });

  await t.test("creates a normalized challenge without exposing or persisting the OTP", async (subtest) => {
    await reset();
    const log = subtest.mock.method(console, "log", () => {});
    const response = await send(app, " USER@Example.com ").expect(202);
    assert.deepEqual(response.body, accepted);
    assert.equal(deliveries.length, 1);
    assert.deepEqual(deliveries[0].to, ["user@example.com"]);
    const otp = /verification code is (\d{6})/.exec(deliveries[0].text)[1];
    const stored = await challenges.findOne({ email: "user@example.com" });
    assert.match(stored.challengeId, /^[a-f0-9]{64}$/);
    assert.equal(stored.otpDigest, hashOtp({
      otp, email: stored.email, challengeId: stored.challengeId, secret: Buffer.from(values.OTP_HMAC_SECRET, "hex"),
    }));
    assert.equal(stored.expiresAt - stored.lastSentAt, 600000);
    assert.equal(stored.cleanupAt.getTime(), stored.expiresAt.getTime());
    assert.equal(stored.status, "active");
    assert.equal(stored.incorrectAttempts, 0);
    assert.ok(!Object.values(stored).includes(otp));
    assert.ok(!Object.hasOwn(stored, "otp"));
    for (const secret of [otp, stored.challengeId, "message-safe-id", values.EMAIL_PROVIDER_API_KEY]) {
      assert.ok(!JSON.stringify(response.body).includes(secret));
      assert.ok(!JSON.stringify(log.mock.calls.map((call) => call.arguments)).includes(secret));
    }
  });

  await t.test("invalid bodies are rejected and cooldown suppresses a second send", async () => {
    await reset();
    await send(app, "invalid").expect(400);
    await request(app).post("/api/auth/verification/send").send({ email: "user@example.com", extra: 1 }).expect(400);
    await send(app, "user@example.com").expect(202);
    const before = await challenges.findOne({ email: "user@example.com" });
    assert.deepEqual((await send(app, "user@example.com").expect(202)).body, accepted);
    assert.equal(deliveries.length, 1);
    assert.equal((await challenges.findOne({ email: "user@example.com" })).challengeId, before.challengeId);
  });

  await t.test("resend replaces the OTP and clears an earlier proof", async () => {
    await reset();
    await send(app, "user@example.com").expect(202);
    const before = await challenges.findOne({ email: "user@example.com" });
    await challenges.updateOne({ _id: before._id }, { $set: {
      lastSentAt: new Date(Date.now() - 61000), status: "verified",
      proofHash: "b".repeat(64), proofExpiresAt: before.cleanupAt,
    } });
    await send(app, "user@example.com").expect(202);
    const after = await challenges.findOne({ _id: before._id });
    assert.notEqual(after.challengeId, before.challengeId);
    assert.notEqual(after.otpDigest, before.otpDigest);
    assert.equal(after.proofHash, null);
    assert.equal(after.proofExpiresAt, null);
    assert.equal(after.status, "active");
    assert.equal(deliveries.length, 2);
  });

  await t.test("concurrent instances generate at most one challenge", async () => {
    await reset();
    const instances = [makeApp(), makeApp()];
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) => send(instances[i % 2], "race@example.com")));
    assert.ok(results.every((response) => response.status === 202));
    assert.equal(deliveries.length, 1);
    assert.equal(await challenges.countDocuments({ email: "race@example.com" }), 1);
  });

  await t.test("concurrent resends replace one challenge and invalidate its prior proof", async () => {
    await reset();
    const instances = [makeApp(), makeApp()];
    const email = "resend@example.com";
    assert.deepEqual((await send(instances[0], email).expect(202)).body, accepted);
    const previous = await challenges.findOne({ email });
    const oldOtp = /verification code is (\d{6})/.exec(deliveries[0].text)[1];
    assert.equal(previous.otpDigest, hashOtp({
      otp: oldOtp, email, challengeId: previous.challengeId,
      secret: Buffer.from(values.OTP_HMAC_SECRET, "hex"),
    }));
    await challenges.updateOne({ _id: previous._id }, { $set: {
      lastSentAt: new Date(Date.now() - 61000), status: "verified",
      proofHash: "b".repeat(64), proofExpiresAt: previous.cleanupAt,
    } });

    const responses = await Promise.all(
      Array.from({ length: 4 }, (_, index) => send(instances[index % 2], email)),
    );
    for (const response of responses) {
      assert.equal(response.status, 202);
      assert.deepEqual(response.body, accepted);
    }
    const current = await challenges.findOne({ email });
    assert.equal(await challenges.countDocuments({ email }), 1);
    assert.equal(current._id.toString(), previous._id.toString());
    assert.notEqual(current.challengeId, previous.challengeId);
    assert.notEqual(current.otpDigest, previous.otpDigest);
    assert.equal(current.status, "active");
    assert.equal(current.proofHash, null);
    assert.equal(current.proofExpiresAt, null);
    assert.equal(deliveries.length, 2);
  });

  await t.test("duplicate email upsert race is suppressed and other errors fail closed", async (subtest) => {
    await reset();
    const update = subtest.mock.method(OtpChallenge.collection, "findOneAndUpdate", async () => {
      throw Object.assign(new Error("private"), { code: 11000, keyPattern: { email: 1 } });
    });
    await send(app, "race@example.com").expect(202);
    assert.equal(deliveries.length, 0);
    update.mock.mockImplementation(async () => { throw new Error("private database details"); });
    const res = await send(app, "race@example.com").expect(500);
    assert.deepEqual(res.body, { success: false, message: "Internal Server Error", errors: null });
  });

  await t.test("registered and unregistered emails have the same send response", async () => {
    await reset();
    await User.create({ name: "Existing", email: "existing@example.com", passwordHash: "test-only-hash" });
    const first = await send(app, "existing@example.com").expect(202);
    const second = await send(app, "new@example.com").expect(202);
    assert.deepEqual(first.body, second.body);
    assert.equal(deliveries.length, 2);
  });

  await t.test("email suppression and IP limits apply to the send endpoint", async () => {
    await reset();
    for (let i = 0; i < 6; i++) {
      assert.deepEqual((await send(app, "limited@example.com").expect(202)).body, accepted);
    }
    assert.equal(deliveries.length, 1);
    await reset();
    for (let i = 0; i < 10; i++) await send(app, `person${i}@example.com`).expect(202);
    const limited = await send(app, "another@example.com").expect(429);
    assert.deepEqual(limited.body, { success: false, message: "Too many requests", errors: null });
    assert.equal(deliveries.length, 10);
  });

  await t.test("provider rejection invalidates its challenge and uncertain failures retain it", async () => {
    for (const [response, status] of [
      [{ ok: false, status: 400 }, "exhausted"],
      [{ ok: false, status: 408 }, "active"],
      [{ ok: false, status: 409 }, "active"],
      [{ ok: false, status: 429 }, "active"],
      [{ ok: false, status: 500 }, "active"],
      [new Error("private network failure"), "active"],
    ]) {
      await reset();
      fetchResponse = response;
      const res = await send(app, "failure@example.com").expect(202);
      assert.deepEqual(res.body, accepted);
      assert.equal((await challenges.findOne({ email: "failure@example.com" })).status, status);
      assert.ok(!JSON.stringify(res.body).includes("failure@example.com"));
      assert.ok(!JSON.stringify(res.body).includes(values.EMAIL_PROVIDER_API_KEY));
    }
    await reset();
    await sendRegistrationVerification("timeout@example.com", { sendEmail: async () => {
      throw Object.assign(new Error("private timeout"), { code: "EMAIL_TIMEOUT" });
    } });
    assert.equal((await challenges.findOne({ email: "timeout@example.com" })).status, "active");
  });

  await t.test("an old provider rejection cannot invalidate a newer generation", async () => {
    await reset();
    let rejectOld;
    let started;
    const startedPromise = new Promise((resolve) => { started = resolve; });
    const oldRequest = sendRegistrationVerification("newer@example.com", { sendEmail: () => {
      started();
      return new Promise((resolve, reject) => { rejectOld = reject; });
    } });
    await startedPromise;
    const old = await challenges.findOne({ email: "newer@example.com" });
    await challenges.updateOne({ _id: old._id }, { $set: { lastSentAt: new Date(Date.now() - 61000) } });
    await sendRegistrationVerification("newer@example.com", { sendEmail: async () => ({ messageId: "safe" }) });
    const current = await challenges.findOne({ _id: old._id });
    rejectOld(Object.assign(new Error("private provider body"), { code: "EMAIL_PROVIDER_REJECTED" }));
    await oldRequest;
    const after = await challenges.findOne({ _id: old._id });
    assert.notEqual(current.challengeId, old.challengeId);
    assert.equal(after.challengeId, current.challengeId);
    assert.equal(after.status, "active");
  });
});
