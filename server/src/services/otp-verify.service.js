import { timingSafeEqual } from "node:crypto";
import { getOtpConfig } from "../config/otp.js";
import OtpChallenge from "../models/otp-challenge.model.js";
import { generateRegistrationProof, hashOtp, hashRegistrationProof } from "./otp-crypto.js";

export const verifyRegistrationOtp = async ({ email, code }) => {
  const { otpHmacSecret } = getOtpConfig();
  await OtpChallenge.init();
  const challenge = await OtpChallenge.collection.findOne(
    { email }, { projection: { challengeId: 1, otpDigest: 1 } },
  );
  if (!challenge || typeof challenge.otpDigest !== "string" ||
      challenge.otpDigest.length !== 64 || /[^a-f0-9]/.test(challenge.otpDigest)) return null;

  const candidate = hashOtp({ otp: code, email, challengeId: challenge.challengeId, secret: otpHmacSecret });
  const matches = timingSafeEqual(Buffer.from(candidate, "hex"), Buffer.from(challenge.otpDigest, "hex"));
  const filter = {
    email,
    challengeId: challenge.challengeId,
    otpDigest: challenge.otpDigest,
    status: "active",
    incorrectAttempts: { $lt: 5 },
    $expr: { $gt: ["$expiresAt", "$$NOW"] },
  };

  if (!matches) {
    await OtpChallenge.collection.updateOne(filter, [{ $set: {
      incorrectAttempts: { $add: ["$incorrectAttempts", 1] },
      status: { $cond: [{ $gte: [{ $add: ["$incorrectAttempts", 1] }, 5] }, "exhausted", "active"] },
      updatedAt: "$$NOW",
    } }]);
    return null;
  }

  const registrationProof = generateRegistrationProof();
  const proofHash = hashRegistrationProof(registrationProof);
  const result = await OtpChallenge.collection.findOneAndUpdate(filter, [{ $set: {
    status: "verified",
    proofHash: { $literal: proofHash },
    proofExpiresAt: { $add: ["$$NOW", 600000] },
    cleanupAt: { $max: ["$cleanupAt", { $add: ["$$NOW", 600000] }] },
    updatedAt: "$$NOW",
  } }], { returnDocument: "after" });
  return result ? registrationProof : null;
};
