import express from "express";
import { loginUserController, registerUserController, sendVerificationController, verifyOtpController } from "../controllers/auth.controller.js";
import { validateLogin, validateRegistration, validateVerificationSend, validateVerificationVerify } from "../validators/auth.validator.js";
import { loginRateLimiter, registrationRateLimiter } from "../middleware/auth-rate-limit.middleware.js";
import { createOtpRateLimiter } from "../middleware/otp-rate-limit.middleware.js";

const router = express.Router();

router.post("/verification/send", createOtpRateLimiter("send"), validateVerificationSend, sendVerificationController);
router.post("/verification/verify", createOtpRateLimiter("verify"), validateVerificationVerify, verifyOtpController);
router.post("/register", registrationRateLimiter, validateRegistration, registerUserController);
router.post("/login", loginRateLimiter, validateLogin, loginUserController);

export default router;
