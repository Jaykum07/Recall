import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose from "mongoose";
import Topic from "../src/models/topic.model.js";

const fields = {
  userId: new mongoose.Types.ObjectId(),
  name: "  Arrays  ",
};

test("a valid Topic trims its name and generates normalizedName", async () => {
  const doc = new Topic(fields);

  await doc.validate();

  assert.equal(doc.name, "Arrays");
  assert.equal(doc.normalizedName, "arrays");
  assert.equal(doc.description, null);
  assert.equal(doc.parentTopicId, null);
  assert.equal(doc.userId.toString(), fields.userId.toString());

  assert.equal(Topic.schema.path("userId").options.ref, "User");
  assert.equal(Topic.schema.path("parentTopicId").options.ref, "Topic");
});

test("Topic requires userId and name", async () => {
  for (const field of ["userId", "name"]) {
    for (const value of [null, undefined]) {
      await assert.rejects(
        new Topic({ ...fields, [field]: value }).validate(),
        { name: "ValidationError" }
      );
    }
  }
});

test("Topic rejects invalid name lengths", async () => {
  for (const name of ["A", "A".repeat(51)]) {
    await assert.rejects(
      new Topic({ ...fields, name }).validate(),
      { name: "ValidationError" }
    );
  }
});

test("Topic normalizes names case-insensitively", async () => {
  const first = new Topic({ ...fields, name: "Sliding Window" });
  const second = new Topic({ ...fields, name: "SLIDING WINDOW" });

  await first.validate();
  await second.validate();

  assert.equal(first.normalizedName, "sliding window");
  assert.equal(second.normalizedName, "sliding window");
});

test("Topic validates optional description length", async () => {
  await new Topic({
    ...fields,
    description: "Array fundamentals",
  }).validate();

  await assert.rejects(
    new Topic({
      ...fields,
      description: "A".repeat(501),
    }).validate(),
    { name: "ValidationError" }
  );
});

test("Topic has a unique compound index for owner, parent and normalized name", () => {
  const indexes = Topic.schema.indexes();

  const topicIndex = indexes.find(([keys]) =>
    keys.userId === 1 &&
    keys.parentTopicId === 1 &&
    keys.normalizedName === 1
  );

  assert.ok(topicIndex, "Expected compound Topic index");
  assert.equal(topicIndex[1].unique, true);
});
