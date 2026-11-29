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
  updateTopicService,
  deleteTopicService,
} from "../src/services/topic.service.js";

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
