import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose from "mongoose";
import { startTestMongoDB } from "./helpers/mongodb.js";

test("isolated replica set commits and rolls back multi-document transactions", {
  skip: !process.env.MONGOD_BINARY && "Set MONGOD_BINARY to enable isolated MongoDB tests",
  timeout: 60000,
}, async (t) => {
  await startTestMongoDB(t, "recall_transaction_test");
  const first = mongoose.connection.db.collection("transaction_first");
  const second = mongoose.connection.db.collection("transaction_second");
  await Promise.all([first.insertOne({ _id: "before", value: 0 }), second.insertOne({ _id: "before", value: 0 })]);

  const session = await mongoose.startSession();
  t.after(() => session.endSession());
  await session.withTransaction(async () => {
    await first.updateOne({ _id: "before" }, { $set: { value: 1 } }, { session });
    await second.insertOne({ _id: "committed" }, { session });
  });
  assert.equal((await first.findOne({ _id: "before" })).value, 1);
  assert.ok(await second.findOne({ _id: "committed" }));

  await assert.rejects(session.withTransaction(async () => {
    await first.updateOne({ _id: "before" }, { $set: { value: 2 } }, { session });
    await second.insertOne({ _id: "rolled-back" }, { session });
    throw new Error("abort transaction");
  }), /abort transaction/);
  assert.equal((await first.findOne({ _id: "before" })).value, 1);
  assert.equal(await second.findOne({ _id: "rolled-back" }), null);
});
