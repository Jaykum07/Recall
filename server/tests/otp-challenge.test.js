import assert from "node:assert/strict";
import { test } from "node:test";
import OtpChallenge from "../src/models/otp-challenge.model.js";

const fields = {
  email: " USER@Example.com ",
  otpDigest: "a".repeat(64),
  expiresAt: new Date("2030-01-01T00:10:00Z"),
  lastSentAt: new Date("2030-01-01T00:00:00Z"),
  cleanupAt: new Date("2030-01-01T00:20:00Z"),
};

test("challenge normalizes email, generates an ID, and hides all fields", async () => {
  const first = new OtpChallenge(fields);
  const second = new OtpChallenge(fields);
  await first.validate();
  assert.equal(first.email, "user@example.com");
  assert.match(first.challengeId, /^[a-f0-9]{64}$/);
  assert.notEqual(first.challengeId, second.challengeId);
  assert.equal(first.status, "active");
  assert.equal(first.incorrectAttempts, 0);
  assert.deepEqual(first.toJSON(), {});
  assert.deepEqual(first.toObject(), {});
  assert.equal(OtpChallenge.schema.path("otpDigest").options.select, false);
  assert.equal(OtpChallenge.schema.path("proofHash").options.select, false);
});

test("challenge declares unique email and TTL indexes", () => {
  const indexes = OtpChallenge.schema.indexes();
  assert.ok(indexes.some(([keys, options]) => keys.email === 1 && options.unique));
  assert.ok(indexes.some(([keys, options]) => keys.cleanupAt === 1 && options.expireAfterSeconds === 0));
});

test("model rejects invalid status, hashes, attempts, and premature cleanup", async () => {
  const invalid = [
    { status: "unknown" }, { otpDigest: "123456" }, { proofHash: "plain-proof" },
    { incorrectAttempts: -1 }, { incorrectAttempts: 6 }, { incorrectAttempts: 0.5 },
    { proofExpiresAt: new Date("2030-01-01T00:20:01Z") },
  ];
  for (const changes of invalid) {
    await assert.rejects(new OtpChallenge({ ...fields, ...changes }).validate(), { name: "ValidationError" });
  }
  await new OtpChallenge({ ...fields, proofHash: "b".repeat(64), proofExpiresAt: fields.cleanupAt }).validate();
});
