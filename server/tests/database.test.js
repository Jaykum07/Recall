import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose from "mongoose";
import connectDB from "../src/config/database.js";

test("connection failures log only allowlisted diagnostic metadata and propagate", async (t) => {
  const sensitiveValues = [
    "mongodb://alice:password123@private.example.com/recall",
    "alice",
    "password123",
    "private.example.com",
    "nested-driver-secret",
    "sensitive-stack-trace",
  ];
  const error = new Error(sensitiveValues[0]);
  error.name = "MongoServerSelectionError";
  error.code = 123;
  error.stack = sensitiveValues[5];
  error.cause = { details: sensitiveValues[4], host: sensitiveValues[3] };

  t.mock.method(mongoose, "connect", async () => { throw error; });
  const log = t.mock.method(console, "log", () => {});
  const errorLog = t.mock.method(console, "error", () => {});

  await assert.rejects(connectDB(), (actual) => actual === error);
  assert.equal(errorLog.mock.callCount(), 1);
  assert.deepEqual(errorLog.mock.calls[0].arguments, [{
    event: "mongodb_connection_failed",
    errorName: "MongoServerSelectionError",
    code: 123,
  }]);
  const output = JSON.stringify([...log.mock.calls, ...errorLog.mock.calls].map((call) => call.arguments));
  for (const value of sensitiveValues) assert.equal(output.includes(value), false);
});

test("unknown error names and invalid codes are excluded from diagnostics", async (t) => {
  const error = new Error("private message");
  error.name = "private.example.com";
  error.code = "password123";
  t.mock.method(mongoose, "connect", async () => { throw error; });
  const errorLog = t.mock.method(console, "error", () => {});

  await assert.rejects(connectDB(), (actual) => actual === error);
  assert.deepEqual(errorLog.mock.calls[0].arguments, [{
    event: "mongodb_connection_failed",
    errorName: "UnknownError",
  }]);
});

test("successful connection and recovery produce distinct safe events", async (t) => {
  t.mock.method(mongoose, "connect", async () => mongoose);
  const log = t.mock.method(console, "log", () => {});

  await connectDB();
  mongoose.connection.emit("disconnected");
  mongoose.connection.emit("connected");

  assert.deepEqual(log.mock.calls.map((call) => call.arguments), [
    [{ event: "mongodb_connection_succeeded" }],
    [{ event: "mongodb_connection_lost" }],
    [{ event: "mongodb_connection_recovered" }],
  ]);
});
