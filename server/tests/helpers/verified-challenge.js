import { randomBytes } from "node:crypto";
import OtpChallenge from "../../src/models/otp-challenge.model.js";
import { generateRegistrationProof, hashRegistrationProof } from "../../src/services/otp-crypto.js";

export const createVerifiedChallenge = async (email) => {
  const registrationProof = generateRegistrationProof();
  await OtpChallenge.init();
  await OtpChallenge.collection.findOneAndUpdate(
    { email: email.trim().toLowerCase() },
    [{ $set: {
      challengeId: randomBytes(32).toString("hex"),
      otpDigest: randomBytes(32).toString("hex"),
      expiresAt: { $add: ["$$NOW", 600000] },
      incorrectAttempts: 0,
      lastSentAt: "$$NOW",
      status: "verified",
      proofHash: hashRegistrationProof(registrationProof),
      proofExpiresAt: { $add: ["$$NOW", 600000] },
      cleanupAt: { $add: ["$$NOW", 600000] },
      createdAt: "$$NOW",
      updatedAt: "$$NOW",
    } }],
    { upsert: true },
  );
  return registrationProof;
};
