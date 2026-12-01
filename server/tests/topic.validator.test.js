import assert from "node:assert/strict";
import { test } from "node:test";
import {
  validateCreateTopic,
  validateUpdateTopic,
  validateTopicId,
} from "../src/validators/topic.validator.js";

const id = "507f1f77bcf86cd799439011";

function invoke(validator, input) {
  const req = structuredClone(input);
  const calls = [];

  validator(req, {}, (error) => calls.push(error));

  assert.equal(calls.length, 1, "Validator must call next exactly once");
  return { req, error: calls[0] };
}

function rejected(validator, input, field, destination = "validatedBody") {
  const { req, error } = invoke(validator, input);

  assert.ok(error instanceof Error);
  assert.equal(error.statusCode, 400);
  assert.equal(error.message, "Validation failed");
  assert.ok(error.errors.length > 0);

  if (field !== undefined) {
    assert.ok(error.errors.some((item) => item.field === field));
  }

  assert.ok(
    !Object.hasOwn(req, destination),
    "Rejected input must not become validated data"
  );
}

test("create accepts valid Topic and trims name and description", () => {
  const body = {
    name: "  Arrays  ",
    description: "  Array fundamentals  ",
    parentTopicId: id,
  };

  const { req, error } = invoke(validateCreateTopic, { body });

  assert.equal(error, undefined);
  assert.deepEqual(req.validatedBody, {
    name: "Arrays",
    description: "Array fundamentals",
    parentTopicId: id,
  });
  assert.deepEqual(req.body, body, "Original request must remain unchanged");
});

test("create accepts optional description and root Topic", () => {
  for (const body of [
    { name: "Arrays" },
    { name: "Arrays", parentTopicId: null },
    { name: "Arrays", description: null },
  ]) {
    const { req, error } = invoke(validateCreateTopic, { body });
    assert.equal(error, undefined);
    assert.equal(req.validatedBody.name, "Arrays");
  }
});

test("create rejects missing, invalid and incorrectly typed names", () => {
  for (const name of [
    undefined, null, "", " ", "A", "A".repeat(51), 123, true, [], {},
  ]) {
    rejected(validateCreateTopic, { body: { name } }, "name");
  }
});

test("create rejects invalid descriptions", () => {
  for (const description of [
    123, true, [], {}, "A".repeat(501),
  ]) {
    rejected(
      validateCreateTopic,
      { body: { name: "Arrays", description } },
      "description"
    );
  }
});

test("create accepts null and valid parent IDs", () => {
  for (const parentTopicId of [null, id, id.toUpperCase()]) {
    const { req, error } = invoke(validateCreateTopic, {
      body: { name: "Arrays", parentTopicId },
    });

    assert.equal(error, undefined);
    assert.equal(req.validatedBody.parentTopicId, parentTopicId);
  }
});

test("create rejects invalid parent IDs", () => {
  for (const parentTopicId of [
    "", "invalid", 123, true, [], {}, "a".repeat(23), "a".repeat(25),
  ]) {
    rejected(
      validateCreateTopic,
      { body: { name: "Arrays", parentTopicId } },
      "parentTopicId"
    );
  }
});

test("create rejects unknown and client-controlled fields", () => {
  for (const field of [
    "userId", "normalizedName", "_id", "__v", "createdAt",
    "updatedAt", "unknown",
  ]) {
    const { error } = invoke(validateCreateTopic, {
      body: { name: "Arrays", [field]: "private-value" },
    });

    assert.ok(error);
    assert.equal(error.statusCode, 400);
    assert.equal(error.errors[0].message, "Unsupported field");
    assert.ok(!JSON.stringify(error.errors).includes("private-value"));
  }
});

test("update accepts partial changes and parentTopicId null", () => {
  for (const body of [
    { name: "Advanced Arrays" },
    { description: "Updated description" },
    { description: null },
    { parentTopicId: null },
    { parentTopicId: id },
    { name: "Arrays", description: "Fundamentals", parentTopicId: id },
  ]) {
    const versionedBody = { ...body, expectedVersion: 0 };
    const { req, error } = invoke(validateUpdateTopic, { body: versionedBody });

    assert.equal(error, undefined);
    assert.deepEqual(req.validatedBody, versionedBody);
  }
});

test("update rejects empty bodies and invalid fields", () => {
  for (const body of [
    {}, null, [], "invalid", 123, true,
    { name: "" },
    { name: "A" },
    { name: "A".repeat(51) },
    { description: "A".repeat(501) },
    { parentTopicId: "invalid" },
  ]) {
    rejected(validateUpdateTopic, { body });
  }
});

test("update rejects unknown and client-controlled fields", () => {
  for (const field of [
    "userId", "normalizedName", "_id", "__v", "createdAt",
    "updatedAt", "unknown",
  ]) {
    const { error } = invoke(validateUpdateTopic, {
      body: { name: "Arrays", expectedVersion: 0, [field]: "private-value" },
    });

    assert.ok(error);
    assert.equal(error.statusCode, 400);
    assert.equal(error.errors[0].message, "Unsupported field");
    assert.ok(!JSON.stringify(error.errors).includes("private-value"));
  }
});

test("Topic ID validation accepts valid hexadecimal ObjectIds", () => {
  for (const value of [id, id.toUpperCase()]) {
    const { req, error } = invoke(validateTopicId, {
      params: { id: value },
    });

    assert.equal(error, undefined);
    assert.deepEqual(req.validatedParams, { id: value });
  }
});

test("Topic ID validation rejects malformed and non-string IDs", () => {
  for (const value of [
    undefined, null, 123, true, "", "invalid",
    "a".repeat(23), "a".repeat(25), [], {},
  ]) {
    rejected(
      validateTopicId,
      { params: { id: value } },
      "id",
      "validatedParams"
    );
  }
});
