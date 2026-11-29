import crypto from "node:crypto";

export const generateOtp = () => crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");

export const hashOtp = ({ otp, email, challengeId, secret }) => {
  const normalizedEmail = email.trim().toLowerCase();
  const payload = JSON.stringify(["recall:registration-otp:v1", normalizedEmail, challengeId, otp]);
  return crypto.createHmac("sha256", secret).update(payload, "utf8").digest("hex");
};

export const generateRegistrationProof = () => crypto.randomBytes(32).toString("base64url");

export const hashRegistrationProof = (proof) =>
  crypto.createHash("sha256").update(proof, "utf8").digest("hex");
