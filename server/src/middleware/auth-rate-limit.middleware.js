import { rateLimit } from "express-rate-limit";
import { MongoRateLimitStore } from "./mongo-rate-limit.store.js";

export const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  store: new MongoRateLimitStore("login"),
  message: {
    success: false,
    message: "Too many login attempts. Please try again later.",
    errors: null,
  },
});

export const registrationRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  store: new MongoRateLimitStore("registration"),
  message: {
    success: false,
    message: "Too many registration attempts. Please try again later.",
    errors: null,
  },
});
