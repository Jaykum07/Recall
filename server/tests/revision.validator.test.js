import assert from "node:assert/strict";
import { test } from "node:test";
import {
  validateCompleteRevision,
  validateRevisionHistory,
  validateRevisionId,
  validateRescheduleRevision,
  validateScheduleRevision,
  validateSkipRevision,
  validateRevisionQueue,
} from "../src/validators/revision.validator.js";

const id = "507f1f77bcf86cd799439011";
test("queue pagination defaults and boundaries match Problem pagination", () => {
  for (const [query, expected] of [
    [{}, { page: 1, limit: 10 }],
    [
      { page: "2", limit: "100" },
      { page: 2, limit: 100 },
    ],
    [
      { page: "100001", limit: "1" },
      { page: 100001, limit: 1 },
    ],
  ]) {
    const { req, error } = invoke(validateRevisionQueue, { query });
    assert.equal(error, undefined);
    assert.deepEqual(req.validatedQuery, expected);
  }
});

test("queue pagination rejects invalid, repeated and unknown parameters", () => {
  for (const field of ["page", "limit"]) {
    for (const value of [
      null,
      "",
      " ",
      "0",
      "-1",
      "1.5",
      "abc",
      "Infinity",
      "9007199254740992",
      ["1"],
      ["1", "2"],
      {},
      true,
    ]) {
      rejected(
        validateRevisionQueue,
        { query: { [field]: value } },
        undefined,
        "validatedQuery"
      );
    }
  }
  for (const query of [
    { limit: "101" },
    { page: "100002", limit: "1" },
    { userId: id },
    { problemId: id },
    { status: "pending" },
    { date: "2026-01-01" },
    { sortBy: "scheduledFor" },
  ]) {
    rejected(validateRevisionQueue, { query }, undefined, "validatedQuery");
  }
});
const actions = [
  [validateCompleteRevision, { confidence: 4, expectedVersion: 0 }],
  [validateSkipRevision, { expectedVersion: 0 }],
  [validateRescheduleRevision, { scheduledFor: "2026-12-01", expectedVersion: 0 }],
];

function invoke(validator, input) {
  const req = structuredClone(input);
  const calls = [];
  validator(req, {}, (error) => calls.push(error));
  assert.equal(calls.length, 1, "Validation must call next exactly once");
  return { req, error: calls[0] };
}

function rejected(validator, input, field, destination = "validatedBody") {
  const { req, error } = invoke(validator, input);
  assert.ok(error instanceof Error);
  assert.equal(error.statusCode, 400);
  assert.equal(error.message, "Validation failed");
  assert.ok(error.errors.length > 0);
  for (const detail of error.errors) {
    assert.deepEqual(Object.keys(detail).sort(), ["field", "message"]);
    assert.equal(typeof detail.message, "string");
  }
  if (field !== undefined) assert.ok(error.errors.some((detail) => detail.field === field));
  assert.ok(!Object.hasOwn(req, destination), "Rejected input must not become validated data");
}

test("completion accepts zero, decimal and maximum confidence without coercion", () => {
  for (const confidence of [0, 2.5, 5]) {
    const body = { confidence, expectedVersion: 0 };
    const { req, error } = invoke(validateCompleteRevision, { body });
    assert.equal(error, undefined);
    assert.deepEqual(req.validatedBody, body);
  }
});

test("completion rejects missing, null, wrong-type, non-finite and out-of-range confidence", () => {
  for (const confidence of [undefined, null, -1, 5.01, "4", true, false, NaN, Infinity, -Infinity, [], {}]) {
    rejected(validateCompleteRevision, { body: { confidence, expectedVersion: 0 } }, "confidence");
  }
});

test("all actions accept non-negative versions with room for a safe increment", () => {
  for (const [validator, body] of actions) {
    for (const expectedVersion of [0, 1, 17, Number.MAX_SAFE_INTEGER - 1]) {
      const { req, error } = invoke(validator, { body: { ...body, expectedVersion } });
      assert.equal(error, undefined);
      assert.equal(req.validatedBody.expectedVersion, expectedVersion);
    }
  }
});

test("all actions reject missing, null, fractional, coerced, unsafe or exhausted versions", () => {
  for (const [validator, body] of actions) {
    for (const expectedVersion of [
      undefined, null, -1, 0.5, "0", true, NaN, Infinity, [], {},
      Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1,
    ]) {
      rejected(validator, { body: { ...body, expectedVersion } }, "expectedVersion");
    }
  }
});

test("rescheduling uses revisionDay for leap days, past dates and future dates", () => {
  for (const scheduledFor of ["2000-02-29", "2026-12-01", "2096-02-29"]) {
    const body = { scheduledFor, expectedVersion: 0 };
    const { req, error } = invoke(validateRescheduleRevision, { body });
    assert.equal(error, undefined);
    assert.ok(req.validatedBody.scheduledFor instanceof Date);
    assert.equal(req.validatedBody.scheduledFor.toISOString(), scheduledFor + "T00:00:00.000Z");
    assert.deepEqual(req.body, body, "Validation must preserve the original input");
  }
});

test("rescheduling rejects impossible dates, date-times and non-string dates", () => {
  for (const scheduledFor of [
    undefined, null, 0, true, [], {}, "", "1900-02-29", "2026-02-29", "2026-04-31",
    "2026-13-01", "2026-12-00", "2026-2-01", "12/01/2026", " 2026-12-01", "2026-12-01 ",
    "2026-12-01T00:00:00Z", "2026-12-01T05:30:00+05:30", new Date("2026-12-01"),
  ]) {
    rejected(validateRescheduleRevision, { body: { scheduledFor, expectedVersion: 0 } }, "scheduledFor");
  }
});

test("revision ID validation accepts hexadecimal ObjectId strings and preserves the params", () => {
  for (const value of [id, id.toUpperCase()]) {
    const { req, error } = invoke(validateRevisionId, { params: { id: value } });
    assert.equal(error, undefined);
    assert.deepEqual(req.validatedParams, { id: value });
  }
});

test("revision ID validation rejects missing, null, malformed and non-string IDs", () => {
  for (const value of [undefined, null, 123, true, "", "invalid", "x".repeat(24), "a".repeat(23), "a".repeat(25), [], {}]) {
    rejected(validateRevisionId, { params: { id: value } }, "id", "validatedParams");
  }
});

test("all actions reject unknown and client-controlled fields alongside otherwise valid input", () => {
  for (const [validator, body] of actions) {
    const denied = ["unknown", "status", "userId", "problemId", "revisionNumber", "completedAt", "__v", "_id", "$set"];
    if (validator !== validateCompleteRevision) denied.push("confidence");
    if (validator !== validateRescheduleRevision) denied.push("scheduledFor");
    for (const field of denied) {
      rejected(validator, { body: { ...body, [field]: "private-value" } }, "");
      const { error } = invoke(validator, { body: { ...body, [field]: "private-value" } });
      assert.equal(error.errors[0].message, "Unsupported field");
      assert.ok(!JSON.stringify(error.errors).includes("private-value"));
    }
  }
});

test("all actions reject absent or non-object bodies and empty objects", () => {
  for (const [validator] of actions) {
    for (const body of [undefined, null, [], "", 123, true, {}]) {
      rejected(validator, { body });
    }
  }
});

test("existing scheduling and history validators retain their accepted contracts", () => {
  const body = { problemId: id, scheduledFor: "2000-02-29" };
  const scheduled = invoke(validateScheduleRevision, { body });
  assert.equal(scheduled.error, undefined);
  assert.equal(scheduled.req.validatedBody.scheduledFor.toISOString(), "2000-02-29T00:00:00.000Z");
  assert.equal(scheduled.req.validatedBody.problemId, id);
  const history = invoke(validateRevisionHistory, { query: { problemId: id } });
  assert.equal(history.error, undefined);
  assert.deepEqual(history.req.validatedQuery, { problemId: id });
  rejected(validateScheduleRevision, { body: { ...body, expectedVersion: 0 } }, "");
  rejected(validateRevisionHistory, { query: { problemId: id, expectedVersion: 0 } }, "", "validatedQuery");
});
