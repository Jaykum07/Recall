import bcrypt from "bcrypt";
import mongoose from "mongoose";
import User from "../models/user.model.js";
import OtpChallenge from "../models/otp-challenge.model.js";
import { authEmailSchema } from "../validators/auth.validator.js";
import { hashRegistrationProof } from "./otp-crypto.js";
import { generateAccessToken } from "./token.service.js";

// Use a real bcrypt comparison even for unknown users to reduce timing differences.
const dummyPasswordHash = bcrypt.hash("login-timing-placeholder", 12);

export const loginUserService = async ({ email, password }) => {
  const user = await User.findOne({ email }).select("+passwordHash");
  const matches = await bcrypt.compare(password, user?.passwordHash ?? await dummyPasswordHash);

  if (!user || !matches) {
    const error = new Error("Invalid email or password");
    error.statusCode = 401;
    throw error;
  }

  const safeUser = { id: user._id.toString(), name: user.name, email: user.email };
  const accessToken = generateAccessToken(safeUser.id);
  return { user: safeUser, accessToken };
};

export const registerUserService = async ({ name, email, password, registrationProof }) => {
  const parsedEmail = authEmailSchema.safeParse(email);
  if (!parsedEmail.success || typeof registrationProof !== "string" ||
      registrationProof.length !== 43 || /[^A-Za-z0-9_-]/.test(registrationProof)) {
    throw Object.assign(new Error("Registration could not be completed"), { statusCode: 400 });
  }
  email = parsedEmail.data;
  const proofHash = hashRegistrationProof(registrationProof);
  const passwordHash = await bcrypt.hash(password, 12);

  try {
    await Promise.all([User.init(), OtpChallenge.init()]);
    const session = await mongoose.startSession();
    try {
      return await session.withTransaction(async () => {
        const challenge = await OtpChallenge.collection.findOneAndUpdate(
          { email, proofHash, status: "verified", $expr: { $gt: ["$proofExpiresAt", "$$NOW"] } },
          [{ $set: { status: "consumed", proofHash: null, updatedAt: "$$NOW" } }],
          { session, returnDocument: "after" },
        );
        if (!challenge) {
          throw Object.assign(new Error("Registration could not be completed"), { statusCode: 400 });
        }
        const [user] = await User.create([{
          name, email, passwordHash, emailVerifiedAt: challenge.updatedAt,
        }], { session });
        return { id: user._id.toString(), name: user.name, email: user.email };
      }, { timeoutMS: 10000 });
    } finally {
      await session.endSession();
    }
  } catch (err) {
    if ((err.code === 11000 && err.keyPattern?.email) ||
        (err.statusCode === 400 && err.message === "Registration could not be completed")) {
      throw Object.assign(new Error("Registration could not be completed"), { statusCode: 400 });
    }
    // Database errors can contain document values; never send them to clients.
    throw new Error("Unable to register user");
  }
};
