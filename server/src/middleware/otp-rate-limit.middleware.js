import { createHmac } from "node:crypto";
import { ipKeyGenerator } from "express-rate-limit";
import { getOtpConfig } from "../config/otp.js";
import { authEmailSchema } from "../validators/auth.validator.js";
import { MongoRateLimitStore } from "./mongo-rate-limit.store.js";

const hour = 60 * 60 * 1000;
const day = 24 * hour;
const policies = {
  send: { ip: [10, 30], email: [5, 10] },
  verify: { ip: [30, 100], email: [10, 20] },
};

export const sendVerificationAccepted = (res) => res.status(202).json({
  success: true,
  message: "If eligible, a verification code will be sent.",
  data: null,
});

export const sendInvalidVerification = (res) => res.status(400).json({
  success: false,
  message: "Invalid or expired verification code",
  errors: null,
});

export const getEmailRateLimitKey = (email) => {
  const normalizedEmail = authEmailSchema.parse(email);
  const { emailRateLimitHmacSecret } = getOtpConfig();
  return createHmac("sha256", emailRateLimitHmacSecret)
    .update(JSON.stringify(["recall:otp-email-rate-limit:v1", normalizedEmail]), "utf8")
    .digest("hex");
};

export const createOtpRateLimiter = (operation) => {
  const policy = policies[operation];
  if (!policy) throw new Error("Invalid OTP rate limit operation");

  const createStores = (identity) => [hour, day].map((windowMs, index) => {
    const store = new MongoRateLimitStore(`otp-${operation}-${identity}-${index === 0 ? "hour" : "day"}`);
    store.init({ windowMs });
    return store;
  });
  const ipStores = createStores("ip");
  const emailStores = createStores("email");

  return async (req, res, next) => {
    try {
      const ipKey = ipKeyGenerator(req.ip);
      const ipCounts = await Promise.all(ipStores.map((store) => store.increment(ipKey)));
      const blocked = ipCounts.filter((count, index) => count.totalHits > policy.ip[index]);
      if (blocked.length) {
        const resetTime = Math.max(...blocked.map((count) => count.resetTime.getTime()));
        res.set("Retry-After", String(Math.max(1, Math.ceil((resetTime - Date.now()) / 1000))));
        return res.status(429).json({ success: false, message: "Too many requests", errors: null });
      }

      const result = authEmailSchema.safeParse(req.body?.email);
      if (!result.success) {
        const error = new Error("Validation failed");
        error.statusCode = 400;
        error.errors = result.error.issues.map((issue) => ({ field: "email", message: issue.message }));
        return next(error);
      }
      const emailKey = getEmailRateLimitKey(result.data);
      const emailCounts = await Promise.all(emailStores.map((store) => store.increment(emailKey)));
      if (emailCounts.some((count, index) => count.totalHits > policy.email[index])) {
        return operation === "send" ? sendVerificationAccepted(res) : sendInvalidVerification(res);
      }

      req.validatedBody = { ...req.validatedBody, email: result.data };
      return next();
    } catch (error) {
      return next(error);
    }
  };
};
