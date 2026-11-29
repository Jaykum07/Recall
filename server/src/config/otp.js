export const getOtpConfig = () => {
  const { OTP_HMAC_SECRET, EMAIL_RATE_LIMIT_HMAC_SECRET } = process.env;
  const validSecret = (value) => typeof value === "string"
    && value.length >= 64 && value.length % 2 === 0
    && !/[^a-fA-F0-9]/.test(value)
    && !/^(..)(?:\1)+$/i.test(value);

  if (!validSecret(OTP_HMAC_SECRET) || !validSecret(EMAIL_RATE_LIMIT_HMAC_SECRET)) {
    throw new Error("Invalid OTP configuration");
  }

  const otpHmacSecret = Buffer.from(OTP_HMAC_SECRET, "hex");
  const emailRateLimitHmacSecret = Buffer.from(EMAIL_RATE_LIMIT_HMAC_SECRET, "hex");
  if (otpHmacSecret.equals(emailRateLimitHmacSecret)) {
    throw new Error("Invalid OTP configuration");
  }

  return { otpHmacSecret, emailRateLimitHmacSecret };
};
