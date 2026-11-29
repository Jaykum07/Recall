import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { sendRegistrationOtpEmail } from "../src/services/registration-email.service.js";

const input = { email: "user@example.com", otp: "004812", challengeId: "a".repeat(64) };
const apiKey = "re_test_secret";
const messageId = "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794";
const success = () => ({ ok: true, json: async () => ({ id: messageId }) });

beforeEach((t) => {
  for (const [key, value] of Object.entries({
    EMAIL_PROVIDER: "resend",
    EMAIL_PROVIDER_API_KEY: apiKey,
    EMAIL_FROM: "Recall <verify@example.com>",
  })) {
    const previous = process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    process.env[key] = value;
  }
});

test("EmailJS sends the template parameters with server-side credentials", async () => {
  process.env.EMAIL_PROVIDER = "emailjs";
  const settings = {
    EMAILJS_SERVICE_ID: "service_test", EMAILJS_TEMPLATE_ID: "template_test",
    EMAILJS_PUBLIC_KEY: "public_test", EMAILJS_PRIVATE_KEY: "private_test",
  };
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  try {
    Object.assign(process.env, settings);
    delete process.env.EMAIL_PROVIDER_API_KEY;
    delete process.env.EMAIL_FROM;
    let args;
    const result = await sendRegistrationOtpEmail(input, { emailJsSend: async (...values) => {
      args = values;
      return { status: 200, text: "OK" };
    } });
    assert.deepEqual(result, { provider: "emailjs" });
    assert.deepEqual(args, ["service_test", "template_test",
      { to_email: input.email, otp_code: input.otp, expires_in_minutes: 10 },
      { publicKey: "public_test", privateKey: "private_test" }]);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("EmailJS configuration, failures and timeouts are sanitized", async (t) => {
  process.env.EMAIL_PROVIDER = "emailjs";
  for (const key of ["EMAILJS_SERVICE_ID", "EMAILJS_TEMPLATE_ID", "EMAILJS_PUBLIC_KEY", "EMAILJS_PRIVATE_KEY"]) {
    const previous = process.env[key];
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
    process.env[key] = "valid_test";
  }
  for (const key of ["EMAILJS_SERVICE_ID", "EMAILJS_TEMPLATE_ID", "EMAILJS_PUBLIC_KEY", "EMAILJS_PRIVATE_KEY"]) {
    delete process.env[key];
    await assert.rejects(sendRegistrationOtpEmail(input), { code: "EMAIL_CONFIG_ERROR", message: "Invalid email provider configuration" });
    process.env[key] = "valid_test";
  }
  process.env.EMAILJS_PRIVATE_KEY = "invalid\nsecret";
  await assert.rejects(sendRegistrationOtpEmail(input), { code: "EMAIL_CONFIG_ERROR" });
  process.env.EMAILJS_PRIVATE_KEY = "valid_test";
  let calls = 0;
  await assert.rejects(sendRegistrationOtpEmail(input, { emailJsSend: async () => {
    calls++;
    throw new Error(`${input.otp} ${input.email} valid_test`);
  } }), { code: "EMAIL_NETWORK_ERROR", message: "Email provider request failed" });
  assert.equal(calls, 1);
  await assert.rejects(sendRegistrationOtpEmail(input, { emailJsSend: async () => ({ status: 500, text: input.otp }) }),
    { code: "EMAIL_RESPONSE_ERROR", message: "Invalid email provider response" });
  await assert.rejects(sendRegistrationOtpEmail(input, { timeoutMs: 10, emailJsSend: () => new Promise(() => {}) }),
    { code: "EMAIL_TIMEOUT", message: "Email provider request timed out" });
  process.env.EMAIL_PROVIDER = "unsupported";
  await assert.rejects(sendRegistrationOtpEmail(input), { code: "EMAIL_CONFIG_ERROR" });
});

test("sends the expected Resend request and returns only its message ID", async () => {
  let call;
  const result = await sendRegistrationOtpEmail(input, {
    fetchImpl: async (...args) => { call = args; return success(); },
  });
  assert.deepEqual(result, { messageId });
  assert.equal(call[0], "https://api.resend.com/emails");
  assert.equal(call[1].method, "POST");
  assert.equal(call[1].headers.Authorization, `Bearer ${apiKey}`);
  assert.equal(call[1].headers["Content-Type"], "application/json");
  assert.equal(call[1].headers["Idempotency-Key"], `recall-registration-otp/${input.challengeId}`);
  assert.equal(call[1].redirect, "error");
  assert.ok(call[1].signal instanceof AbortSignal);
  const payload = JSON.parse(call[1].body);
  assert.deepEqual(payload.to, [input.email]);
  assert.equal(payload.from, "Recall <verify@example.com>");
  assert.match(payload.subject, /Recall/);
  for (const content of [payload.html, payload.text]) {
    assert.ok(content.includes(input.otp));
    assert.match(content, /10 minutes/);
    assert.match(content, /newest/);
    assert.match(content, /[Dd]o not share/);
    assert.ok(!content.includes(input.email));
    assert.ok(!content.includes(input.challengeId));
    assert.ok(!content.includes(apiKey));
  }
});

test("idempotency keys are stable per challenge and change for a new challenge", async () => {
  const keys = [];
  const fetchImpl = async (url, options) => { keys.push(options.headers["Idempotency-Key"]); return success(); };
  await sendRegistrationOtpEmail(input, { fetchImpl });
  await sendRegistrationOtpEmail(input, { fetchImpl });
  await sendRegistrationOtpEmail({ ...input, challengeId: "b".repeat(64) }, { fetchImpl });
  assert.equal(keys[0], keys[1]);
  assert.notEqual(keys[0], keys[2]);
  assert.ok(!keys[0].includes(input.otp));
  assert.ok(!keys[0].includes(input.email));
  assert.ok(!keys[0].includes(apiKey));
});

test("accepts a valid message ID containing the OTP", async () => {
  const id = `message-${input.otp}-id`;
  const result = await sendRegistrationOtpEmail(input, {
    fetchImpl: async () => ({ ok: true, json: async () => ({ id }) }),
  });
  assert.deepEqual(result, { messageId: id });
});

test("invalid recipient, code, and challenge ID never reach the provider", async () => {
  const invalid = [
    { email: " USER@example.com " }, { email: "bad" }, { email: "x@example.com\r\nBcc:x@y.com" },
    { otp: 4812 }, { otp: "12345" }, { otp: "1234567" }, { otp: "12345x" }, { otp: "123456\n" },
    { challengeId: "a".repeat(63) }, { challengeId: "z".repeat(64) },
    { challengeId: "a".repeat(64) + "\r\n" },
  ];
  for (const changes of invalid) {
    await assert.rejects(sendRegistrationOtpEmail({ ...input, ...changes }, {
      fetchImpl: () => { throw new Error("Must not call provider"); },
    }), { code: "EMAIL_INPUT_ERROR", message: "Invalid registration email input" });
  }
});

test("missing and invalid provider configuration fails safely", async () => {
  for (const [key, value] of [
    ["EMAIL_PROVIDER_API_KEY", undefined], ["EMAIL_PROVIDER_API_KEY", "private\nkey"],
    ["EMAIL_PROVIDER_API_KEY", "not-a-resend-key"], ["EMAIL_PROVIDER_API_KEY", "re_"],
    ["EMAIL_FROM", undefined], ["EMAIL_FROM", "invalid"], ["EMAIL_FROM", "A <a@example.com>\r\nBcc: x@y.com"],
  ]) {
    const previous = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
    await assert.rejects(sendRegistrationOtpEmail(input, { fetchImpl: () => { throw new Error("Must not call provider"); } }),
      { code: "EMAIL_CONFIG_ERROR", message: "Invalid email provider configuration" });
    process.env[key] = previous;
  }
});

test("provider rejections and network failures are sanitized", async () => {
  for (const status of [400, 429, 500, 503]) {
    let calls = 0;
    await assert.rejects(sendRegistrationOtpEmail(input, { fetchImpl: async () => {
      calls++;
      return { ok: false, status, json: () => { throw new Error(`${apiKey} ${input.otp}`); } };
    } }), { code: "EMAIL_PROVIDER_REJECTED", message: "Email provider rejected request" });
    assert.equal(calls, 1);
  }
  await assert.rejects(sendRegistrationOtpEmail(input, { fetchImpl: async () => {
    throw new Error(`${apiKey} ${input.otp} ${input.email}`);
  } }), { code: "EMAIL_NETWORK_ERROR", message: "Email provider request failed" });
});

test("timeout aborts without retrying even when fetch ignores the signal", async () => {
  let calls = 0;
  let signal;
  await assert.rejects(sendRegistrationOtpEmail(input, {
    timeoutMs: 10,
    fetchImpl: (url, options) => { calls++; signal = options.signal; return new Promise(() => {}); },
  }), { code: "EMAIL_TIMEOUT", message: "Email provider request timed out" });
  assert.equal(calls, 1);
  assert.equal(signal.aborted, true);
  await assert.rejects(sendRegistrationOtpEmail(input, {
    timeoutMs: 10,
    fetchImpl: async () => ({ ok: true, json: () => new Promise(() => {}) }),
  }), { code: "EMAIL_TIMEOUT", message: "Email provider request timed out" });
});

test("malformed or unsafe success responses are rejected without exposing content", async () => {
  const responses = [
    null, {}, { ok: true, json: async () => { throw new Error(`${apiKey} ${input.otp}`); } },
    { ok: true, json: async () => null }, { ok: true, json: async () => ({}) },
    { ok: true, json: async () => ({ id: "bad id" }) },
    { ok: true, json: async () => ({ id: apiKey }) },
  ];
  for (const response of responses) {
    await assert.rejects(sendRegistrationOtpEmail(input, { fetchImpl: async () => response }),
      { code: "EMAIL_RESPONSE_ERROR", message: "Invalid email provider response" });
  }
});
