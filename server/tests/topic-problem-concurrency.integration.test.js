import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose from "mongoose";
import { startTestMongoDB } from "./helpers/mongodb.js";
import User from "../src/models/user.model.js";
import Topic from "../src/models/topic.model.js";
import Problem from "../src/models/problem.model.js";
import { createTopicService, deleteTopicService } from "../src/services/topic.service.js";
import { createProblemService, updateProblemService } from "../src/services/problem.service.js";

const problemData = (name, topicIds = []) => ({
  problemInfo: { problemName: name, problemUrl: "https://example.com/problem", platform: "other", difficulty: "easy", topicIds },
  userLearningInfo: { firstSolvedAt: new Date("2026-01-01T00:00:00Z"), lastSolvedAt: new Date("2026-01-01T00:00:00Z") },
});

test("Topic deletion and Problem association transactions serialize", {
  skip: !process.env.MONGOD_BINARY && "Set MONGOD_BINARY to enable isolated MongoDB tests",
  timeout: 120000,
}, async (t) => {
  await startTestMongoDB(t, "recall_topic_problem_race_test");
  await Promise.all([User.init(), Topic.init(), Problem.init()]);
  const user = await User.create({ name: "Owner", email: "owner@example.com", passwordHash: "placeholder" });
  const other = await User.create({ name: "Other", email: "other@example.com", passwordHash: "placeholder" });

  for (const operation of ["create", "update"]) {
    for (const deletionFirst of [true, false]) {
      await t.test(`${operation}, ${deletionFirst ? "deletion" : "association"} obtains coordination first`, async (race) => {
        const topic = await createTopicService({ name: `Race ${operation} ${deletionFirst}` }, user.id);
        const existing = operation === "update" ? await createProblemService(problemData("Existing problem"), user.id) : null;
        const write = User.collection.updateOne.bind(User.collection);
        let attempts = 0;
        let firstAcquired;
        let release;
        const acquired = new Promise((resolve) => { firstAcquired = resolve; });
        const barrier = new Promise((resolve) => { release = resolve; });
        race.mock.method(User.collection, "updateOne", async (...args) => {
          const attempt = ++attempts;
          if (attempt === 1) {
            const result = await write(...args);
            firstAcquired();
            await barrier;
            return result;
          }
          if (attempt === 2) {
            try { return await write(...args); } finally { release(); }
          }
          return write(...args);
        });
        const associate = () => operation === "create"
          ? createProblemService(problemData("Created problem", [topic.id]), user.id)
          : updateProblemService(existing.id, { expectedVersion: 0, problemInfo: { topicIds: [topic.id] } }, user.id);
        const remove = () => deleteTopicService(topic.id, user.id);
        const first = deletionFirst ? remove() : associate();
        await acquired;
        const second = deletionFirst ? associate() : remove();
        const results = await Promise.allSettled([first, second]);
        assert.ok(attempts >= 3, "the conflicting transaction retried");
        assert.equal(results[0].status, "fulfilled");
        assert.equal(results[1].status, "rejected");
        assert.equal(results[1].reason.statusCode, deletionFirst ? 404 : 409);
        const storedTopic = await Topic.findById(topic.id).lean();
        const storedProblems = await Problem.find({ userId: user.id, "problemInfo.topicIds": topic._id }).lean();
        assert.equal(Boolean(storedTopic), !deletionFirst);
        assert.equal(storedProblems.length, deletionFirst ? 0 : 1);
        if (existing && deletionFirst) {
          const unchanged = await Problem.findById(existing.id).lean();
          assert.equal(unchanged.problemInfo.problemName, "Existing problem");
          assert.deepEqual(unchanged.problemInfo.topicIds, []);
        }
        if (operation === "create" && deletionFirst) {
          assert.equal(await Problem.countDocuments({ userId: user.id, "problemInfo.problemName": "Created problem" }), 0);
        }
      });
    }
  }

  await t.test("validates all associations, rolls back failures, and permits clearing", async () => {
    const first = await createTopicService({ name: "First Topic" }, user.id);
    const second = await createTopicService({ name: "Second Topic" }, user.id);
    const foreign = await createTopicService({ name: "Foreign Topic" }, other.id);
    const problem = await createProblemService(problemData("Multi topic problem", [first.id, second.id]), user.id);
    const before = await User.collection.findOne({ _id: user._id });
    for (const invalid of [foreign.id, new mongoose.Types.ObjectId().toString()]) {
      await assert.rejects(updateProblemService(problem.id, { expectedVersion: 0, problemInfo: { topicIds: [first.id, invalid] } }, user.id), { statusCode: 404 });
      await assert.rejects(createProblemService(problemData("Invalid topics", [first.id, invalid]), user.id), { statusCode: 404 });
    }
    const after = await User.collection.findOne({ _id: user._id });
    assert.equal(after.topicHierarchyVersion, before.topicHierarchyVersion);
    const unchanged = await Problem.findById(problem.id).lean();
    assert.deepEqual(unchanged.problemInfo.topicIds.map(String), [first.id, second.id]);
    await updateProblemService(problem.id, { expectedVersion: 0, problemInfo: { topicIds: [] } }, user.id);
    assert.deepEqual((await Problem.findById(problem.id)).problemInfo.topicIds, []);
    await deleteTopicService(first.id, user.id);
  });

  await t.test("different users coordinate independently", async (race) => {
    const topic = await createTopicService({ name: "Independent deletion" }, user.id);
    const otherTopic = await createTopicService({ name: "Independent association" }, other.id);
    const write = User.collection.updateOne.bind(User.collection);
    let arrivals = 0;
    let release;
    const barrier = new Promise((resolve) => { release = resolve; });
    race.mock.method(User.collection, "updateOne", async (...args) => {
      if (++arrivals <= 2) {
        if (arrivals === 2) release();
        await barrier;
      }
      return write(...args);
    });
    const [, problem] = await Promise.all([
      deleteTopicService(topic.id, user.id),
      createProblemService(problemData("Independent problem", [otherTopic.id]), other.id),
    ]);
    assert.equal(arrivals, 2);
    assert.equal(problem.problemInfo.topicIds[0].toString(), otherTopic.id);
    assert.equal(await Topic.exists({ _id: topic._id }), null);
  });
});
