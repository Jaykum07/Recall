import assert from "node:assert/strict";
import { test } from "node:test";
import OtpChallenge from "../src/models/otp-challenge.model.js";
import { startTestMongoDB } from "./helpers/mongodb.js";

test("MongoDB enforces challenge uniqueness and proof cleanup deadline", {
  skip: !process.env.MONGOD_BINARY && "Set MONGOD_BINARY to enable isolated MongoDB tests",
  timeout: 60000,
}, async (t) => {
  await startTestMongoDB(t, "recall_otp_challenge_test");
  await OtpChallenge.init();
  const cleanupAt = new Date(Date.now() + 1_200_000);
  const challenge = await OtpChallenge.create({
    email: "user@example.com", otpDigest: "a".repeat(64),
    expiresAt: new Date(Date.now() + 600_000), lastSentAt: new Date(), cleanupAt,
  });
  await assert.rejects(OtpChallenge.create({
    email: " USER@example.com ", otpDigest: "a".repeat(64),
    expiresAt: new Date(Date.now() + 600_000), lastSentAt: new Date(), cleanupAt,
  }), (error) => error.code === 11000);
  await assert.rejects(OtpChallenge.updateOne({ _id: challenge._id }, {
    $set: { proofExpiresAt: new Date(cleanupAt.getTime() + 1000) },
  }), (error) => error.code === 121);
  await OtpChallenge.updateOne({ _id: challenge._id }, {
    $set: { proofHash: "b".repeat(64), proofExpiresAt: cleanupAt },
  });
  assert.equal((await OtpChallenge.findById(challenge._id)).proofExpiresAt.getTime(), cleanupAt.getTime());
});
