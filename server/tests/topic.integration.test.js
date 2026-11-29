import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose from "mongoose";
import { startTestMongoDB } from "./helpers/mongodb.js";
import Topic from "../src/models/topic.model.js";

test("Topic unique constraints in isolated MongoDB", {
  skip: !process.env.MONGOD_BINARY && "Set MONGOD_BINARY to enable isolated Topic verification",
  timeout: 60000,
}, async (t) => {
  await startTestMongoDB(t, "recall_topic_test");

  await Topic.init();

  const userA = new mongoose.Types.ObjectId();
  const userB = new mongoose.Types.ObjectId();

  await t.test("same user cannot create duplicate root Topics", async () => {
    await Topic.create({ userId: userA, name: "Arrays" });

    await assert.rejects(
      Topic.create({ userId: userA, name: "arrays" }),
      (error) => error.code === 11000
    );

    assert.equal(await Topic.countDocuments({ userId: userA }), 1);
  });

  await t.test("different users can create the same Topic name", async () => {
    const topic = await Topic.create({
      userId: userB,
      name: "Arrays",
    });

    assert.equal(topic.name, "Arrays");
    assert.equal(await Topic.countDocuments({ name: "Arrays" }), 2);
  });

  await t.test("same Topic name is allowed under different parents", async () => {
    const parentA = await Topic.create({
      userId: userA,
      name: "DSA",
    });

    const parentB = await Topic.create({
      userId: userA,
      name: "Development",
    });

    const first = await Topic.create({
      userId: userA,
      name: "Basics",
      parentTopicId: parentA._id,
    });

    const second = await Topic.create({
      userId: userA,
      name: "Basics",
      parentTopicId: parentB._id,
    });

    assert.notEqual(first.id, second.id);
  });

  await t.test("duplicate child names under the same parent are rejected", async () => {
    const parent = await Topic.create({
      userId: userA,
      name: "Graphs",
    });

    await Topic.create({
      userId: userA,
      name: "BFS",
      parentTopicId: parent._id,
    });

    await assert.rejects(
      Topic.create({
        userId: userA,
        name: "bfs",
        parentTopicId: parent._id,
      }),
      (error) => error.code === 11000
    );
  });
});
