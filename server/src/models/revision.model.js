import mongoose from "mongoose";
import { revisionDay } from "../validators/revision.validator.js";

const dayInMs = 86_400_000;
const statuses = ["pending", "completed", "skipped"];

// Query and bulk updates can bypass Mongoose document validators. Check the
// resulting document in MongoDB too, including fields omitted from an update.
const collectionValidator = {
  $jsonSchema: {
    bsonType: "object",
    required: [
      "userId",
      "problemId",
      "revisionNumber",
      "scheduledFor",
      "status",
      "completedAt",
      "confidence",
    ],
    properties: {
      userId: { bsonType: "objectId" },
      problemId: { bsonType: "objectId" },
      revisionNumber: {
        bsonType: ["int", "long", "double"],
        minimum: 1,
        maximum: Number.MAX_SAFE_INTEGER,
      },
      scheduledFor: { bsonType: "date" },
    },
    oneOf: [
      {
        properties: {
          status: { enum: ["pending", "skipped"] },
          completedAt: { bsonType: "null" },
          confidence: { bsonType: "null" },
        },
      },
      {
        properties: {
          status: { enum: ["completed"] },
          completedAt: { bsonType: "date" },
          confidence: {
            bsonType: ["int", "long", "double"],
            minimum: 0,
            maximum: 5,
          },
        },
      },
    ],
  },
  $expr: {
    $and: [
      {
        $eq: [
          "$scheduledFor",
          {
            $dateTrunc: { date: "$scheduledFor", unit: "day", timezone: "UTC" },
          },
        ],
      },
      { $eq: ["$revisionNumber", { $trunc: "$revisionNumber" }] },
    ],
  },
};

const revisionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },
    problemId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Problem",
      required: true,
      immutable: true,
    },
    revisionNumber: {
      type: Number,
      required: true,
      immutable: true,
      cast: false,
      min: 1,
      validate: Number.isSafeInteger,
    },
    scheduledFor: {
      type: Date,
      required: true,
      cast: (value) =>
        value instanceof Date ? value : revisionDay.parse(value),
      validate: (date) => date.getTime() % dayInMs === 0,
    },
    status: {
      type: String,
      required: true,
      enum: statuses,
      default: "pending",
      validate: function (status) {
        // The collection validator checks the complete resulting row for query updates.
        if (this instanceof mongoose.Query) return true;
        if (status === "completed")
          return (
            this.completedAt instanceof Date && Number.isFinite(this.confidence)
          );
        return this.completedAt === null && this.confidence === null;
      },
    },
    completedAt: { type: Date, default: null },
    confidence: { type: Number, cast: false, min: 0, max: 5, default: null },
  },
  {
    timestamps: true,
    autoCreate: false,
    autoIndex: false,
    collectionOptions: { validator: collectionValidator },
  }
);

revisionSchema.index(
  { problemId: 1, revisionNumber: 1 },
  { unique: true, name: "revision_number_per_problem" }
);
revisionSchema.index(
  { problemId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "pending" },
    name: "one_pending_revision_per_problem",
  }
);
revisionSchema.index(
  { userId: 1, status: 1, scheduledFor: 1, _id: 1 },
  { name: "user_revision_queue" }
);

export default mongoose.model("Revision", revisionSchema);
