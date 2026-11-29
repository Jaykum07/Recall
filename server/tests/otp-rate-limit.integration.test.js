import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import express from "express";
import { ipKeyGenerator } from "express-rate-limit";
import mongoose from "mongoose";
import request from "supertest";
import { errorMiddleware } from "../src/middleware/error.middleware.js";
import { MongoRateLimitStore } from "../src/middleware/mongo-rate-limit.store.js";
import {
  createOtpRateLimiter, getEmailRateLimitKey, sendInvalidVerification, sendVerificationAccepted,
} from "../src/middleware/otp-rate-limit.middleware.js";
import { startTestMongoDB } from "./helpers/mongodb.js";

test("OTP rate limits use shared MongoDB counters", {
  skip: !process.env.MONGOD_BINARY && "Set MONGOD_BINARY to enable isolated MongoDB tests",
  timeout: 60000,
}, async (t) => {
  for (const key of ["OTP_HMAC_SECRET", "EMAIL_RATE_LIMIT_HMAC_SECRET"]) {
    const previous = process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    process.env[key] = randomBytes(32).toString("hex");
  }
  await startTestMongoDB(t, "recall_otp_rate_limit_test");
  let reached = 0;
  const makeApp = () => {
    const app = express();
    app.use(express.json());
    app.post("/send", createOtpRateLimiter("send"), (req, res) => {
      reached++;
      assert.equal(req.validatedBody.email, "user@example.com");
      return sendVerificationAccepted(res);
    });
    app.post("/verify", createOtpRateLimiter("verify"), (req, res) => {
      reached++;
      return sendInvalidVerification(res);
    });
    app.use(errorMiddleware);
    return app;
  };
  const apps = [makeApp(), makeApp()];
  const collection = mongoose.connection.db.collection("auth_rate_limits");
  const emailKey = getEmailRateLimitKey("user@example.com");
  const ipKey = ipKeyGenerator("::ffff:127.0.0.1");
  const email = " USER@Example.com ";
  const reset = async () => { await collection.deleteMany({}); reached = 0; };

  await t.test("normalized email is keyed with the dedicated secret", async () => {
    assert.equal(emailKey, getEmailRateLimitKey(email));
    assert.notEqual(emailKey, getEmailRateLimitKey("other@example.com"));
    const before = process.env.OTP_HMAC_SECRET;
    process.env.OTP_HMAC_SECRET = randomBytes(32).toString("hex");
    assert.equal(emailKey, getEmailRateLimitKey(email));
    process.env.OTP_HMAC_SECRET = before;
    await request(apps[0]).post("/send").send({ email }).expect(202);
    const ids = (await collection.find({}, { projection: { _id: 1 } }).toArray()).map((entry) => entry._id);
    assert.ok(ids.some((id) => id.includes(emailKey)));
    assert.ok(ids.every((id) => !id.toLowerCase().includes("user@example.com")));
    const invalid = await request(apps[0]).post("/send").send({ email: "invalid" }).expect(400);
    assert.equal(invalid.body.message, "Validation failed");
    assert.equal(reached, 1);
  });

  await t.test("email suppression is generic and shared across instances", async () => {
    await reset();
    let normal;
    for (let i = 0; i < 6; i++) {
      const response = await request(apps[i % 2]).post("/send").send({ email }).expect(202);
      if (i === 0) normal = response;
      if (i === 5) {
        assert.deepEqual(response.body, normal.body);
        assert.equal(response.headers["retry-after"], normal.headers["retry-after"]);
      }
    }
    assert.equal(reached, 5);
    await reset();
    let first;
    for (let i = 0; i < 11; i++) {
      const response = await request(apps[i % 2]).post("/verify").send({ email }).expect(400);
      if (i === 0) first = response;
      if (i === 10) assert.deepEqual(response.body, first.body);
    }
    assert.equal(reached, 10);
  });

  await t.test("each hourly and daily policy enforces its own boundary", async () => {
    const cases = [
      ["send", "email", "hour", 5], ["send", "email", "day", 10],
      ["send", "ip", "hour", 10], ["send", "ip", "day", 30],
      ["verify", "email", "hour", 10], ["verify", "email", "day", 20],
      ["verify", "ip", "hour", 30], ["verify", "ip", "day", 100],
    ];
    for (const [operation, identity, window, limit] of cases) {
      await reset();
      const key = identity === "email" ? emailKey : ipKey;
      await collection.insertOne({
        _id: `auth:otp-${operation}-${identity}-${window}:${key}`,
        totalHits: limit - 1,
        resetTime: new Date(Date.now() + 600000),
      });
      const expected = operation === "send" ? 202 : 400;
      await request(apps[0]).post(`/${operation}`).send({ email }).expect(expected);
      const blocked = await request(apps[1]).post(`/${operation}`).send({ email })
        .expect(identity === "ip" ? 429 : expected);
      assert.equal(reached, 1, `${operation} ${identity} ${window}`);
      if (identity === "ip") {
        assert.deepEqual(blocked.body, { success: false, message: "Too many requests", errors: null });
        assert.ok(blocked.headers["retry-after"]);
      }
    }
  });

  await t.test("spoofed forwarding headers cannot bypass IP limits", async () => {
    await reset();
    await collection.insertOne({
      _id: `auth:otp-send-ip-hour:${ipKey}`, totalHits: 10,
      resetTime: new Date(Date.now() + 600000),
    });
    await request(apps[0]).post("/send").set("X-Forwarded-For", "203.0.113.55")
      .send({ email }).expect(429);
    assert.equal(reached, 0);
  });

  await t.test("configuration and database failures fail closed", async (failureTest) => {
    await reset();
    const secret = process.env.EMAIL_RATE_LIMIT_HMAC_SECRET;
    delete process.env.EMAIL_RATE_LIMIT_HMAC_SECRET;
    try {
      await request(apps[0]).post("/send").send({ email }).expect(500);
    } finally {
      process.env.EMAIL_RATE_LIMIT_HMAC_SECRET = secret;
    }
    failureTest.mock.method(MongoRateLimitStore.prototype, "collection", async () => {
      throw new Error("private database details");
    });
    const res = await request(apps[0]).post("/verify").send({ email }).expect(500);
    assert.deepEqual(res.body, { success: false, message: "Internal Server Error", errors: null });
    assert.equal(reached, 0);
  });
});
