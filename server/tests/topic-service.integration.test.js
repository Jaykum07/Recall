import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose from "mongoose";
import { startTestMongoDB } from "./helpers/mongodb.js";

import User from "../src/models/user.model.js";
import Topic from "../src/models/topic.model.js";
import Problem from "../src/models/problem.model.js";

import {
  createTopicService,
  getTopicsService,
  getTopicService,
  updateTopicService as updateTopicWithVersion,
  deleteTopicService,
} from "../src/services/topic.service.js";

async function updateTopicService(id, data, userId) {
  const topic = await Topic.findById(id).lean();
  return updateTopicWithVersion(id, { ...data, expectedVersion: topic?.__v ?? 0 }, userId);
}

test(
  "Topic service integration in isolated MongoDB",
  {
    skip:
      !process.env.MONGOD_BINARY &&
      "Set MONGOD_BINARY to enable isolated Topic service tests",
    timeout: 60000,
  },
  async (t) => {
    await startTestMongoDB(t, "recall_topic_service_test");

    await Promise.all([User.init(), Topic.init(), Problem.init()]);

    const userA = await User.create({
      name: "Topic Owner",
      email: "topic-owner@example.com",
      passwordHash: "test-only-placeholder",
    });

    const userB = await User.create({
      name: "Another User",
      email: "another-user@example.com",
      passwordHash: "test-only-placeholder",
    });

    const expectStatus = (statusCode) => (error) => {
      assert.equal(error.statusCode, statusCode);
      return true;
    };

    await t.test("legacy users get a hidden coordination value and failed writes roll it back", async () => {
      await User.collection.updateOne({ _id: userB._id }, { $unset: { topicHierarchyVersion: "" } });
      await createTopicService({ name: "Legacy User Topic" }, userB._id);
      const raw = await User.collection.findOne({ _id: userB._id });
      assert.equal(raw.topicHierarchyVersion, 1);
      const normal = await User.findById(userB._id).lean();
      assert.equal(normal.topicHierarchyVersion, undefined);
      const selected = await User.findById(userB._id).select("+topicHierarchyVersion");
      assert.equal(selected.toJSON().topicHierarchyVersion, undefined);
      assert.equal(selected.toObject().topicHierarchyVersion, undefined);
      await assert.rejects(createTopicService({ name: "legacy user topic" }, userB._id), expectStatus(409));
      assert.equal((await User.collection.findOne({ _id: userB._id })).topicHierarchyVersion, 1);
    });

    await t.test("creates root and child Topics", async () => {
      const root = await createTopicService(
        { name: "  DSA  ", description: "Data structures" },
        userA._id
      );

      assert.equal(root.name, "DSA");
      assert.equal(root.normalizedName, "dsa");
      assert.equal(root.parentTopicId, null);

      const child = await createTopicService(
        { name: "Arrays", parentTopicId: root._id.toString() },
        userA._id
      );

      assert.equal(child.parentTopicId.toString(), root._id.toString());
    });

    await t.test("rejects a parent owned by another user", async () => {
      const foreignParent = await createTopicService(
        { name: "Foreign Parent" },
        userB._id
      );

      await assert.rejects(
        createTopicService(
          {
            name: "Unauthorized Child",
            parentTopicId: foreignParent._id.toString(),
          },
          userA._id
        ),
        expectStatus(404)
      );
    });

    await t.test("lists only the authenticated user's Topics", async () => {
      const topicsA = await getTopicsService(userA._id);
      const topicsB = await getTopicsService(userB._id);

      assert.ok(topicsA.length >= 2);
      assert.ok(
        topicsA.every(
          (topic) => topic.userId.toString() === userA._id.toString()
        )
      );
      assert.ok(
        topicsB.every(
          (topic) => topic.userId.toString() === userB._id.toString()
        )
      );
    });

    await t.test("does not expose another user's Topic", async () => {
      const foreignTopic = await createTopicService(
        { name: "Private Topic" },
        userB._id
      );

      await assert.rejects(
        getTopicService(foreignTopic._id.toString(), userA._id),
        expectStatus(404)
      );
    });

    await t.test("updates name and normalizedName", async () => {
      const topic = await createTopicService({ name: "Old Name" }, userA._id);

      const updated = await updateTopicService(
        topic._id.toString(),
        { name: "  Dynamic Programming  " },
        userA._id
      );

      assert.equal(updated.name, "Dynamic Programming");
      assert.equal(updated.normalizedName, undefined);

      const stored = await Topic.findById(topic._id).select("+normalizedName");
      assert.equal(stored.normalizedName, "dynamic programming");
    });

    await t.test("rejects self-parenting and hierarchy cycles", async () => {
      const parent = await createTopicService(
        { name: "Cycle Parent" },
        userA._id
      );
      const child = await createTopicService(
        { name: "Cycle Child", parentTopicId: parent._id.toString() },
        userA._id
      );

      await assert.rejects(
        updateTopicService(
          parent._id.toString(),
          { parentTopicId: parent._id.toString() },
          userA._id
        ),
        expectStatus(400)
      );

      await assert.rejects(
        updateTopicService(
          parent._id.toString(),
          { parentTopicId: child._id.toString() },
          userA._id
        ),
        expectStatus(400)
      );
    });

    await t.test("moves between root and child and preserves rejected hierarchies", async () => {
      const root = await createTopicService({ name: "Move Root" }, userA._id);
      const child = await createTopicService({ name: "Move Child" }, userA._id);
      const nested = await updateTopicService(child.id, { parentTopicId: root.id }, userA._id);
      assert.equal(nested.parentTopicId.toString(), root.id);
      await assert.rejects(updateTopicService(root.id, { parentTopicId: child.id }, userA._id), expectStatus(400));
      assert.equal((await Topic.findById(root.id)).parentTopicId, null);
      const moved = await updateTopicService(child.id, { parentTopicId: null }, userA._id);
      assert.equal(moved.parentTopicId, null);
    });

    await t.test("malformed cycles terminate and are rejected without writes", async () => {
      const first = await createTopicService({ name: "Malformed A" }, userA._id);
      const second = await createTopicService({ name: "Malformed B" }, userA._id);
      const target = await createTopicService({ name: "Malformed Target" }, userA._id);
      await Topic.collection.updateOne({ _id: first._id }, { $set: { parentTopicId: second._id } });
      await Topic.collection.updateOne({ _id: second._id }, { $set: { parentTopicId: first._id } });
      await assert.rejects(updateTopicService(target.id, { parentTopicId: first.id }, userA._id), expectStatus(400));
      await assert.rejects(updateTopicService(target.id, { parentTopicId: null }, userA._id), expectStatus(400));
      await assert.rejects(createTopicService({ name: "Malformed Child", parentTopicId: first.id }, userA._id), expectStatus(400));
      assert.equal((await Topic.findById(target.id)).parentTopicId, null);
      // A root move can repair the cycle when it leaves the hierarchy acyclic.
      await updateTopicService(first.id, { parentTopicId: null }, userA._id);
    });

    await t.test("opposing concurrent moves serialize on the same user's record", async (race) => {
      const first = await createTopicService({ name: "Concurrent A" }, userA._id);
      const second = await createTopicService({ name: "Concurrent B" }, userA._id);
      const update = User.collection.updateOne.bind(User.collection);
      let arrivals = 0;
      let signalFirstWrite;
      let release;
      const firstWrite = new Promise((resolve) => { signalFirstWrite = resolve; });
      const barrier = new Promise((resolve) => { release = resolve; });
      const mock = race.mock.method(User.collection, "updateOne", async (...args) => {
        const attempt = ++arrivals;
        if (attempt === 1) {
          const result = await update(...args);
          signalFirstWrite();
          await barrier;
          return result;
        }
        if (attempt === 2) {
          await firstWrite;
          try {
            return await update(...args);
          } finally {
            release();
          }
        }
        return update(...args);
      });
      const results = await Promise.allSettled([
        updateTopicService(first.id, { parentTopicId: second.id }, userA._id),
        updateTopicService(second.id, { parentTopicId: first.id }, userA._id),
      ]);
      mock.mock.restore();
      assert.ok(arrivals >= 3, "the conflicting transaction must retry");
      assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
      const rejected = results.find((result) => result.status === "rejected").reason;
      assert.equal(rejected.statusCode, 400);
      assert.equal(rejected.message, "Topic hierarchy cannot contain cycles");
      const savedFirst = await Topic.findById(first.id).lean();
      const savedSecond = await Topic.findById(second.id).lean();
      assert.notEqual(Boolean(savedFirst.parentTopicId), Boolean(savedSecond.parentTopicId));
      const leaf = savedFirst.parentTopicId ? first : second;
      const later = await createTopicService({ name: "Concurrent Later", parentTopicId: leaf.id }, userA._id);
      assert.equal(later.parentTopicId.toString(), leaf.id);
    });

    await t.test("hierarchy transactions for different users remain independent", async (race) => {
      const first = await createTopicService({ name: "Independent A" }, userA._id);
      const second = await createTopicService({ name: "Independent B" }, userB._id);
      const update = User.collection.updateOne.bind(User.collection);
      let arrivals = 0;
      let release;
      const barrier = new Promise((resolve) => { release = resolve; });
      const mock = race.mock.method(User.collection, "updateOne", async (...args) => {
        if (++arrivals <= 2) {
          if (arrivals === 2) release();
          await barrier;
        }
        return update(...args);
      });
      const results = await Promise.all([
        updateTopicService(first.id, { parentTopicId: null }, userA._id),
        updateTopicService(second.id, { parentTopicId: null }, userB._id),
      ]);
      mock.mock.restore();
      assert.equal(results.length, 2);
      assert.equal(arrivals, 2);
    });

    await t.test(
      "rejects duplicate Topic names at the same level",
      async () => {
        await createTopicService({ name: "Duplicate Topic" }, userA._id);

        await assert.rejects(
          createTopicService({ name: "duplicate topic" }, userA._id),
          expectStatus(409)
        );
      }
    );

    await t.test("blocks deletion when child Topics exist", async () => {
      const parent = await createTopicService(
        { name: "Parent To Keep" },
        userA._id
      );

      await createTopicService(
        { name: "Child To Keep", parentTopicId: parent._id.toString() },
        userA._id
      );

      await assert.rejects(
        deleteTopicService(parent._id.toString(), userA._id),
        expectStatus(409)
      );

      assert.ok(await Topic.exists({ _id: parent._id }));
    });

    await t.test(
      "blocks deletion when any user's Problem references the Topic",
      async () => {
        const topic = await createTopicService(
          { name: "Referenced Topic" },
          userA._id
        );

        await Problem.create({
          userId: userB._id,
          problemInfo: {
            problemName: "Two Sum",
            problemUrl: "https://leetcode.com/problems/two-sum/",
            platform: "leetcode",
            difficulty: "easy",
            topicIds: [topic._id],
          },
          userLearningInfo: {
            confidence: 3,
            firstSolvedAt: new Date("2026-11-17T00:00:00Z"),
            lastSolvedAt: new Date("2026-11-17T00:00:00Z"),
          },
        });

        await assert.rejects(
          deleteTopicService(topic._id.toString(), userA._id),
          expectStatus(409)
        );

        assert.ok(await Topic.exists({ _id: topic._id }));
      }
    );

    await t.test("deletes an unreferenced Topic", async () => {
      const topic = await createTopicService(
        { name: "Disposable Topic" },
        userA._id
      );

      const deleted = await deleteTopicService(topic._id.toString(), userA._id);

      assert.equal(deleted._id.toString(), topic._id.toString());
      assert.equal(await Topic.exists({ _id: topic._id }), null);
    });

    await t.test("cannot delete another user's Topic", async () => {
      const foreignTopic = await createTopicService(
        { name: "Protected Topic" },
        userB._id
      );

      await assert.rejects(
        deleteTopicService(foreignTopic._id.toString(), userA._id),
        expectStatus(404)
      );

      assert.ok(await Topic.exists({ _id: foreignTopic._id }));
    });
  }
);
