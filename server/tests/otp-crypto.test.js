import assert from "node:assert/strict";
import crypto from "node:crypto";
import { beforeEach, test } from "node:test";
import { getOtpConfig } from "../src/config/otp.js";
import { generateOtp, hashOtp, generateRegistrationProof, hashRegistrationProof } from "../src/services/otp-crypto.js";

beforeEach((t) => {
  for (const key of ["OTP_HMAC_SECRET", "EMAIL_RATE_LIMIT_HMAC_SECRET"]) {
    const previous = process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    process.env[key] = crypto.randomBytes(32).toString("hex");
  }
});

test("OTP generation uses secure random integers and preserves leading zeroes", (t) => {
  for (let i = 0; i < 100; i++) assert.match(generateOtp(), /^\d{6}$/);
  const randomInt = t.mock.method(crypto, "randomInt", () => 12);
  assert.equal(generateOtp(), "000012");
  assert.deepEqual(randomInt.mock.calls[0].arguments, [0, 1_000_000]);
});

test("OTP digest binds normalized email, challenge ID, and OTP", () => {
  const { otpHmacSecret } = getOtpConfig();
  const input = { otp: "001234", email: " USER@Example.com ", challengeId: "challenge", secret: otpHmacSecret };
  const digest = hashOtp(input);
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.equal(hashOtp({ ...input, email: "user@example.com" }), digest);
  for (const changes of [{ email: "other@example.com" }, { challengeId: "other" }, { otp: "001235" }]) {
    assert.notEqual(hashOtp({ ...input, ...changes }), digest);
  }
});

test("registration proofs use random bytes and have reproducible hashes", (t) => {
  const randomBytes = t.mock.method(crypto, "randomBytes", () => Buffer.alloc(32, 42));
  const proof = generateRegistrationProof();
  assert.deepEqual(randomBytes.mock.calls[0].arguments, [32]);
  assert.equal(Buffer.from(proof, "base64url").length, 32);
  assert.match(proof, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(hashRegistrationProof(proof), hashRegistrationProof(proof));
  assert.match(hashRegistrationProof(proof), /^[a-f0-9]{64}$/);
  assert.notEqual(hashRegistrationProof(proof), proof);
  randomBytes.mock.restore();
  assert.notEqual(generateRegistrationProof(), generateRegistrationProof());
});

test("OTP secrets are validated independently without exposing values", () => {
  const valid = { ...process.env };
  const invalidValues = [undefined, "", "00".repeat(31), "ab".repeat(32), "g1".repeat(32), `${"ab".repeat(32)}a`];
  for (const key of ["OTP_HMAC_SECRET", "EMAIL_RATE_LIMIT_HMAC_SECRET"]) {
    for (const value of invalidValues) {
      process.env.OTP_HMAC_SECRET = valid.OTP_HMAC_SECRET;
      process.env.EMAIL_RATE_LIMIT_HMAC_SECRET = valid.EMAIL_RATE_LIMIT_HMAC_SECRET;
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
      assert.throws(getOtpConfig, { message: "Invalid OTP configuration" });
    }
  }
  process.env.OTP_HMAC_SECRET = valid.OTP_HMAC_SECRET;
  process.env.EMAIL_RATE_LIMIT_HMAC_SECRET = valid.OTP_HMAC_SECRET.toUpperCase();
  assert.throws(getOtpConfig, { message: "Invalid OTP configuration" });
  process.env.EMAIL_RATE_LIMIT_HMAC_SECRET = valid.EMAIL_RATE_LIMIT_HMAC_SECRET;
  const config = getOtpConfig();
  assert.equal(config.otpHmacSecret.length, 32);
  assert.equal(config.emailRateLimitHmacSecret.length, 32);
});
