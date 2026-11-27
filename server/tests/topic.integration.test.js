import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import mongoose from "mongoose";
import Topic from "../src/models/topic.model.js";

test("Topic unique constraints in isolated MongoDB", {
  skip: !process.env.MONGOD_BINARY && "Set MONGOD_BINARY to enable isolated Topic verification",
  timeout: 60000,
}, async (t) => {
  const temporaryRoot = path.resolve(os.tmpdir());
  const dataDirectory = await mkdtemp(path.join(temporaryRoot, "recall-topics-"));
  let mongod;

  t.after(async () => {
    await mongoose.disconnect();

    if (mongod && mongod.exitCode === null && mongod.signalCode === null) {
      const stopped = once(mongod, "exit");
      mongod.kill();
      await stopped;
    }

    const resolved = path.resolve(dataDirectory);
    if (
      path.dirname(resolved) !== temporaryRoot ||
      !path.basename(resolved).startsWith("recall-topics-")
    ) {
      throw new Error("Refusing cleanup outside the test temporary directory");
    }

    await rm(resolved, { recursive: true, force: true });
  });

  const portProbe = net.createServer();
  portProbe.listen(0, "127.0.0.1");
  await once(portProbe, "listening");
  const port = portProbe.address().port;
  await new Promise((resolve, reject) =>
    portProbe.close((error) => error ? reject(error) : resolve())
  );

  mongod = spawn(process.env.MONGOD_BINARY, [
    "--dbpath", dataDirectory,
    "--port", String(port),
    "--bind_ip", "127.0.0.1",
    "--setParameter", "diagnosticDataCollectionEnabled=false",
    "--quiet",
  ], { windowsHide: true, stdio: "ignore" });

  let startupError;
  mongod.on("error", (error) => { startupError = error; });

  let connected = false;

  for (let attempt = 0; attempt < 40; attempt++) {
    if (startupError || mongod.exitCode !== null) {
      throw new Error("Isolated MongoDB process could not start");
    }

    try {
      await mongoose.connect(
        `mongodb://127.0.0.1:${port}/recall_topic_test`,
        { serverSelectionTimeoutMS: 500 }
      );
      connected = true;
      break;
    } catch {
      await delay(100);
    }
  }

  assert.ok(connected, "Isolated MongoDB must start before testing");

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
