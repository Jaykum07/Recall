import { randomBytes } from "node:crypto";
import mongoose from "mongoose";

const hideChallenge = () => ({});

const otpChallengeSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254, unique: true },
    challengeId: { type: String, required: true, default: () => randomBytes(32).toString("hex"), select: false },
    otpDigest: { type: String, required: true, match: /^[a-f0-9]{64}$/, select: false },
    expiresAt: { type: Date, required: true },
    incorrectAttempts: { type: Number, required: true, default: 0, min: 0, max: 5, validate: Number.isSafeInteger },
    lastSentAt: { type: Date, required: true },
    status: { type: String, required: true, enum: ["active", "verified", "consumed", "exhausted"], default: "active" },
    proofHash: { type: String, default: null, match: /^[a-f0-9]{64}$/, select: false },
    proofExpiresAt: { type: Date, default: null },
    cleanupAt: {
      type: Date,
      required: true,
      validate: function (date) {
        return !this.proofExpiresAt || date >= this.proofExpiresAt;
      },
    },
  },
  {
    timestamps: true,
    autoCreate: false,
    autoIndex: false,
    toJSON: { transform: hideChallenge },
    toObject: { transform: hideChallenge },
    collectionOptions: {
      validator: {
        $jsonSchema: {
          bsonType: "object",
          required: ["cleanupAt"],
          properties: {
            cleanupAt: { bsonType: "date" },
            proofExpiresAt: { bsonType: ["date", "null"] },
          },
        },
        $expr: { $gte: ["$cleanupAt", { $ifNull: ["$proofExpiresAt", "$cleanupAt"] }] },
      },
    },
  },
);

otpChallengeSchema.index({ cleanupAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model("OtpChallenge", otpChallengeSchema);
