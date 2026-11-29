import { loginUserService, registerUserService } from "../services/auth.service.js";
import { sendRegistrationVerification } from "../services/otp-send.service.js";
import { verifyRegistrationOtp } from "../services/otp-verify.service.js";
import { sendInvalidVerification, sendVerificationAccepted } from "../middleware/otp-rate-limit.middleware.js";

export const verifyOtpController = async (req, res, next) => {
  try {
    const registrationProof = await verifyRegistrationOtp(req.validatedBody);
    if (!registrationProof) return sendInvalidVerification(res);
    res.set("Cache-Control", "no-store");
    return res.status(200).json({
      success: true,
      message: "Email verified",
      data: { registrationProof, expiresIn: 600 },
    });
  } catch (error) {
    return next(error);
  }
};

export const sendVerificationController = async (req, res, next) => {
  try {
    await sendRegistrationVerification(req.validatedBody.email);
    return sendVerificationAccepted(res);
  } catch (error) {
    return next(error);
  }
};

export const loginUserController = async (req, res, next) => {
  try {
    const { user, accessToken } = await loginUserService(req.validatedBody);
    res.status(200).json({
      success: true,
      message: "Login successful",
      data: { user, accessToken },
    });
  } catch (err) {
    next(err);
  }
};

export const registerUserController = async (req, res, next) => {
  try {
    const user = await registerUserService(req.validatedBody);
    res.status(201).json({
      success: true,
      message: "Registration successful",
      data: { user },
    });
  } catch (err) {
    next(err);
  }
};
