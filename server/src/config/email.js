import { authEmailSchema } from "../validators/auth.validator.js";

export const getEmailConfig = () => {
  const provider = process.env.EMAIL_PROVIDER ?? "resend";
  if (provider === "emailjs") {
    const { EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, EMAILJS_PUBLIC_KEY, EMAILJS_PRIVATE_KEY } = process.env;
    const values = [EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, EMAILJS_PUBLIC_KEY, EMAILJS_PRIVATE_KEY];
    if (values.every((value) => typeof value === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(value))) {
      return { provider, serviceId: EMAILJS_SERVICE_ID, templateId: EMAILJS_TEMPLATE_ID,
        publicKey: EMAILJS_PUBLIC_KEY, privateKey: EMAILJS_PRIVATE_KEY };
    }
    const error = new Error("Invalid email provider configuration");
    error.code = "EMAIL_CONFIG_ERROR";
    throw error;
  }
  const { EMAIL_PROVIDER_API_KEY, EMAIL_FROM } = process.env;
  const sender = typeof EMAIL_FROM === "string" && EMAIL_FROM.match(/^(?:[^<>\r\n]{1,80} <([^<>\s]+)>|([^<>\s]+))$/);
  const senderAddress = sender && (sender[1] || sender[2]);
  if (
    provider !== "resend" || typeof EMAIL_PROVIDER_API_KEY !== "string" ||
    !EMAIL_PROVIDER_API_KEY.startsWith("re_") || EMAIL_PROVIDER_API_KEY.length <= 3 || EMAIL_PROVIDER_API_KEY.length > 256 ||
    /[^A-Za-z0-9_-]/.test(EMAIL_PROVIDER_API_KEY) ||
    !senderAddress || sender[0] !== EMAIL_FROM || !authEmailSchema.safeParse(senderAddress).success
  ) {
    const error = new Error("Invalid email provider configuration");
    error.code = "EMAIL_CONFIG_ERROR";
    throw error;
  }
  return { provider, apiKey: EMAIL_PROVIDER_API_KEY, from: EMAIL_FROM };
};
