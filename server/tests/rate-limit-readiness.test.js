import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import {
  invalidateRateLimitReadiness,
  requireRateLimitReadiness,
  verifyRateLimitReadiness,
  watchRateLimitReadiness,
} from "../src/services/rate-limit-readiness.js";

const indexes = [
  { name: "_id_", key: { _id: 1 } },
  { name: "resetTime_1", key: { resetTime: 1 }, expireAfterSeconds: 0 },
];

function connectionWith(readIndexes) {
  const connection = new EventEmitter();
  connection.readyState = 1;
  connection.db = { collection: () => ({ indexes: readIndexes }) };
  return connection;
}

test("readiness rejects missing, incompatible and extra TTL indexes", async () => {
  for (const metadata of [[], [indexes[0]], [indexes[0], { ...indexes[1], expireAfterSeconds: 60 }],
    [...indexes, { key: { totalHits: 1 }, expireAfterSeconds: 0 }],
    [indexes[0], { ...indexes[1], partialFilterExpression: { totalHits: 1 } }]]) {
    const connection = connectionWith(async () => metadata);
    await assert.rejects(verifyRateLimitReadiness(connection));
    assert.throws(() => requireRateLimitReadiness(connection));
  }
});

test("disconnection invalidates readiness and reconnect verifies without trusting an older check", async () => {
  let readIndexes = async () => indexes;
  const connection = connectionWith(() => readIndexes());
  watchRateLimitReadiness(connection);
  await verifyRateLimitReadiness(connection);
  requireRateLimitReadiness(connection);
  let resolveOld;
  readIndexes = () => new Promise((resolve) => { resolveOld = resolve; });
  const oldCheck = verifyRateLimitReadiness(connection);
  connection.emit("disconnected");
  assert.throws(() => requireRateLimitReadiness(connection));
  resolveOld(indexes);
  await assert.rejects(oldCheck);
  let resolveNew;
  readIndexes = () => new Promise((resolve) => { resolveNew = resolve; });
  connection.emit("connected");
  assert.throws(() => requireRateLimitReadiness(connection));
  resolveNew(indexes);
  await new Promise((resolve) => setImmediate(resolve));
  requireRateLimitReadiness(connection);
  invalidateRateLimitReadiness(connection);
  assert.throws(() => requireRateLimitReadiness(connection));
  readIndexes = async () => { throw new Error("metadata unavailable"); };
  connection.emit("connected");
  await new Promise((resolve) => setImmediate(resolve));
  assert.throws(() => requireRateLimitReadiness(connection));
});
