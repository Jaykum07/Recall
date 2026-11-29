import { getEmailConfig } from "../config/email.js";
import { authEmailSchema } from "../validators/auth.validator.js";
import emailjs from "@emailjs/nodejs";

const emailError = (code, message) => Object.assign(new Error(message), { code });

export const sendRegistrationOtpEmail = async (
  { email, otp, challengeId },
  { fetchImpl = globalThis.fetch, emailJsSend = emailjs.send, timeoutMs = 8000 } = {},
) => {
  const parsedEmail = authEmailSchema.safeParse(email);
  if (
    !parsedEmail.success || parsedEmail.data !== email ||
    typeof otp !== "string" || otp.length !== 6 || /[^0-9]/.test(otp) ||
    typeof challengeId !== "string" || challengeId.length !== 64 || /[^a-f0-9]/.test(challengeId)
  ) {
    throw emailError("EMAIL_INPUT_ERROR", "Invalid registration email input");
  }
  const config = getEmailConfig();
  if (config.provider === "emailjs") {
    let timer;
    const timeout = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(emailError("EMAIL_TIMEOUT", "Email provider request timed out")), timeoutMs);
    });
    const send = async () => {
      let response;
      try {
        response = await emailJsSend(config.serviceId, config.templateId,
          { to_email: email, otp_code: otp, expires_in_minutes: 10 },
          { publicKey: config.publicKey, privateKey: config.privateKey });
      } catch {
        throw emailError("EMAIL_NETWORK_ERROR", "Email provider request failed");
      }
      if (!response || response.status !== 200) {
        throw emailError("EMAIL_RESPONSE_ERROR", "Invalid email provider response");
      }
      return { provider: "emailjs" };
    };
    try {
      return await Promise.race([send(), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
  const { apiKey, from } = config;
  const subject = "Your Recall verification code";
  const text = `Recall email verification\n\nYour verification code is ${otp}.\n\nThis code expires in 10 minutes. Use the newest code if you requested more than one. Do not share this code with anyone.`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:24px;background:#f5f6f8;font-family:Arial,sans-serif;color:#1e293b">
  <main style="max-width:520px;margin:0 auto;padding:32px;background:#ffffff;border-radius:12px">
    <p style="font-size:20px;font-weight:bold;margin:0 0 24px">Recall</p>
    <h1 style="font-size:24px;margin:0 0 16px">Verify your email</h1>
    <p>Use this verification code to continue your registration.</p>
    <p style="font-size:32px;font-weight:bold;letter-spacing:6px;margin:24px 0">${otp}</p>
    <p>This code expires in 10 minutes. If you requested more than one code, use the newest one.</p>
    <p>Do not share this code with anyone.</p>
  </main>
</body></html>`;
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(emailError("EMAIL_TIMEOUT", "Email provider request timed out"));
    }, timeoutMs);
  });

  const send = async () => {
    let response;
    try {
      response = await fetchImpl("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": `recall-registration-otp/${challengeId}`,
        },
        body: JSON.stringify({ from, to: [email], subject, html, text }),
        signal: controller.signal,
        redirect: "error",
      });
    } catch {
      throw emailError("EMAIL_NETWORK_ERROR", "Email provider request failed");
    }
    if (!response || typeof response.ok !== "boolean") {
      throw emailError("EMAIL_RESPONSE_ERROR", "Invalid email provider response");
    }
    if (!response.ok) {
      const error = emailError("EMAIL_PROVIDER_REJECTED", "Email provider rejected request");
      error.deliveryUncertain = !Number.isInteger(response.status) || response.status >= 500 ||
        [408, 409, 429].includes(response.status);
      throw error;
    }
    let data;
    try {
      data = await response.json();
    } catch {
      throw emailError("EMAIL_RESPONSE_ERROR", "Invalid email provider response");
    }
    if (!data || typeof data.id !== "string" || data.id.length < 1 || data.id.length > 128 ||
        /[^A-Za-z0-9_-]/.test(data.id) ||
        data.id.includes(apiKey)) {
      throw emailError("EMAIL_RESPONSE_ERROR", "Invalid email provider response");
    }
    return { messageId: data.id };
  };

  try {
    return await Promise.race([send(), timeout]);
  } finally {
    clearTimeout(timer);
  }
};
