import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose from "mongoose";
import Revision from "../src/models/revision.model.js";

const fields = {
  userId: new mongoose.Types.ObjectId(),
  problemId: new mongoose.Types.ObjectId(),
  scheduledFor: "2028-02-29",
  revisionNumber: 1,
};
const completedAt = new Date("2028-03-01T16:18:02.000Z");

test("a new revision defaults to pending with required references and immutable identity", async () => {
  const doc = new Revision(fields);
  await doc.validate();
  assert.equal(doc.scheduledFor.toISOString(), "2028-02-29T00:00:00.000Z");
  assert.equal(doc.status, "pending");
  assert.equal(doc.confidence, null);
  assert.equal(doc.completedAt, null);
  assert.equal(Revision.schema.path("userId").options.ref, "User");
  assert.equal(Revision.schema.path("problemId").options.ref, "Problem");
  for (const path of Object.keys(fields)) {
    for (const value of [null, undefined]) {
      await assert.rejects(new Revision({ ...fields, [path]: value }).validate(), { name: "ValidationError" });
    }
  }
  const saved = Revision.hydrate(doc.toObject());
  for (const path of ["userId", "problemId", "revisionNumber"]) {
    saved[path] = path === "revisionNumber" ? 2 : new mongoose.Types.ObjectId();
    assert.deepEqual(saved[path], doc[path]);
  }
});

test("model rejects invalid reference types, numbers and non-calendar days", async () => {
  for (const [field, inputs] of [
    ["problemId", ["wrong-id"]], ["userId", ["wrong-id"]],
    ["revisionNumber", [0, -1, 1.5, "1", Number.MAX_SAFE_INTEGER + 1]],
    ["scheduledFor", [0, "2025-02-29", "2028-02-29T00:00:00Z", new Date("invalid"), completedAt]],
  ]) {
    for (const value of inputs) {
      await assert.rejects(new Revision({ ...fields, [field]: value }).validate(), { name: "ValidationError" });
    }
  }
});

test("completed revisions require a valid completion instant and inclusive numeric confidence", async () => {
  const completed = { ...fields, status: "completed", completedAt };
  for (const confidence of [0, 2.5, 5]) await new Revision({ ...completed, confidence }).validate();
  for (const confidence of [null, undefined, -1, 6, NaN, "0", true]) {
    await assert.rejects(new Revision({ ...completed, confidence }).validate(), { name: "ValidationError" });
  }
  for (const value of [null, undefined, "invalid"]) {
    await assert.rejects(new Revision({ ...completed, completedAt: value, confidence: 3 }).validate(), { name: "ValidationError" });
  }
});

test("pending and skipped revisions keep both completion fields null", async () => {
  for (const status of ["pending", "skipped"]) {
    await new Revision({ ...fields, status }).validate();
    for (const changes of [{ confidence: 0 }, { completedAt }, { confidence: 5, completedAt }]) {
      await assert.rejects(new Revision({ ...fields, status, ...changes }).validate(), { name: "ValidationError" });
    }
  }
  await assert.rejects(new Revision({ ...fields, status: "overdue" }).validate(), { name: "ValidationError" });
});
