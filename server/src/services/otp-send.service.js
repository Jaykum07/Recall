import { randomBytes } from "node:crypto";
import { getEmailConfig } from "../config/email.js";
import { getOtpConfig } from "../config/otp.js";
import OtpChallenge from "../models/otp-challenge.model.js";
import { generateOtp, hashOtp } from "./otp-crypto.js";
import { sendRegistrationOtpEmail } from "./registration-email.service.js";

export const sendRegistrationVerification = async (email, { sendEmail = sendRegistrationOtpEmail } = {}) => {
  const { otpHmacSecret } = getOtpConfig();
  getEmailConfig();
  const otp = generateOtp();
  const challengeId = randomBytes(32).toString("hex");
  const otpDigest = hashOtp({ otp, email, challengeId, secret: otpHmacSecret });
  await OtpChallenge.init();

  let result;
  try {
    result = await OtpChallenge.collection.findOneAndUpdate(
      { email },
      [{ $replaceWith: { $cond: [
        { $lte: [{ $ifNull: ["$lastSentAt", new Date(0)] }, { $subtract: ["$$NOW", 60000] }] },
        { $mergeObjects: ["$$ROOT", {
        email: { $literal: email },
        challengeId: { $literal: challengeId },
        otpDigest: { $literal: otpDigest },
        expiresAt: { $add: ["$$NOW", 600000] },
        incorrectAttempts: 0,
        status: "active",
        proofHash: null,
        proofExpiresAt: null,
        lastSentAt: "$$NOW",
        cleanupAt: { $add: ["$$NOW", 600000] },
        createdAt: { $ifNull: ["$createdAt", "$$NOW"] },
        updatedAt: "$$NOW",
        }] },
        "$$ROOT",
      ] } }],
      { upsert: true, returnDocument: "after" },
    );
  } catch (error) {
    // The unique email index turns an in-cooldown or concurrent upsert into suppression.
    if (error?.code === 11000 && error.keyPattern?.email === 1) return;
    throw error;
  }
  if (result.challengeId !== challengeId) return;

  try {
    await sendEmail({ email, otp, challengeId });
  } catch (error) {
    if (error?.code === "EMAIL_PROVIDER_REJECTED" && !error.deliveryUncertain) {
      await OtpChallenge.collection.updateOne(
        { email, challengeId, status: "active" },
        { $set: { status: "exhausted" }, $currentDate: { updatedAt: true } },
      );
    }
  }
};
