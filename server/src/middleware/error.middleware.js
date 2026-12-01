import mongoose from "mongoose";

const parserErrors = {
  "entity.parse.failed": [400, "Invalid JSON body"],
  "entity.too.large": [413, "Request body too large"],
  "charset.unsupported": [415, "Unsupported request charset"],
  "encoding.unsupported": [415, "Unsupported request encoding"],
  "request.size.invalid": [400, "Invalid request body"],
  "request.aborted": [400, "Invalid request body"],
};

const validationMessages = {
  required: "This field is required",
  enum: "Invalid option",
  minlength: "Value is too short",
  maxlength: "Value is too long",
  min: "Value is below the minimum",
  max: "Value exceeds the maximum",
};

// Only messages intentionally produced by our application are public.
const publicMessages = {
  400: [
    "Validation failed",
    "Registration could not be completed",
    "Invalid request body",
    "Bad Request",
    "No data provided for update",
    "Topic hierarchy cannot contain cycles",
  ],
  401: ["Invalid email or password", "Authentication required"],
  404: [
    "Problem not found",
    "Revision not found",
    "Topic not found",
    "Parent Topic not found",
    "Route not found",
  ],
  409: [
    "Revision scheduling conflict",
    "Revision state conflict",
    "Problem version conflict",
    "Topic version conflict",
    "Topic already exists at this level",
    "Topic has child Topics",
    "Topic is assigned to Problems",
  ],
};

const fallbackMessages = {
  400: "Bad Request",
  401: "Authentication required",
  403: "Forbidden",
  404: "Route not found",
  409: "Conflict",
  413: "Request body too large",
  415: "Unsupported request format",
  429: "Too many requests",
};

const diagnosticPaths = new Set([
  "/api/auth/verification/send", "/api/auth/verification/verify",
  "/api/auth/register", "/api/auth/login",
]);
const diagnosticNames = new Set([
  "Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError",
  "MongoServerError", "MongoNetworkError", "MongoServerSelectionError", "MongooseError",
]);
const diagnosticSources = new Set([
  "app.js", "routes/auth.routes.js", "controllers/auth.controller.js",
  "middleware/otp-rate-limit.middleware.js", "middleware/mongo-rate-limit.store.js",
  "middleware/auth-rate-limit.middleware.js", "middleware/error.middleware.js",
  "validators/auth.validator.js", "config/otp.js", "config/email.js",
  "services/otp-send.service.js", "services/registration-email.service.js",
  "services/otp-crypto.js", "models/otp-challenge.model.js",
]);

function logServerError(err, req) {
  const path = typeof req.originalUrl === "string" ? req.originalUrl.split("?", 1)[0] : "";
  const frames = typeof err.stack === "string" ? err.stack.split("\n").slice(1) : [];
  const locations = [];
  for (const frame of frames) {
    const match = frame.match(/(?:^|[\\/])src[\\/]([a-z0-9.\\/_-]+\.js):(\d+):(\d+)(?:\)?\s*)$/i);
    if (!match) continue;
    const source = match[1].replaceAll("\\", "/");
    if (diagnosticSources.has(source)) locations.push(`src/${source}:${match[2]}:${match[3]}`);
    if (locations.length === 5) break;
  }
  const methods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
  console.error({
    method: methods.includes(req.method) ? req.method : "UNKNOWN",
    path: diagnosticPaths.has(path) ? path : "[redacted]",
    errorName: diagnosticNames.has(err.name) ? err.name : "Error",
    code: Number.isSafeInteger(err.code) ? err.code : null,
    locations,
  });
}

export const errorMiddleware = (err, req, res, next) => {
  if (res.headersSent) return next(err);

  const validStatus = (status) =>
    Number.isInteger(status) && status >= 400 && status <= 599;
  let statusCode = [err.statusCode, err.status].find(validStatus) ?? 500;
  let message =
    statusCode >= 500
      ? "Internal Server Error"
      : publicMessages[statusCode]?.includes(err.message)
      ? err.message
      : fallbackMessages[statusCode] ?? "Request failed";
  let errors = null;

  if (err instanceof mongoose.Error.ValidationError) {
    statusCode = 400;
    message = "Validation failed";
    // Neither the parent message nor native field messages/values are serialized.
    errors = Object.values(err.errors).map((detail) => ({
      field: typeof detail.path === "string" ? detail.path : null,
      message:
        detail instanceof mongoose.Error.CastError
          ? "Invalid value type"
          : Object.hasOwn(validationMessages, detail.kind)
          ? validationMessages[detail.kind]
          : "Invalid value",
    }));
    if (errors.length === 0) errors = null;
  } else if (Object.hasOwn(parserErrors, err.type)) {
    [statusCode, message] = parserErrors[err.type];
  } else if (
    statusCode === 400 &&
    message === "Validation failed" &&
    Array.isArray(err.errors)
  ) {
    errors = err.errors
      .filter((detail) => detail && typeof detail.message === "string")
      .map((detail) => ({
        field: typeof detail.field === "string" ? detail.field : null,
        message: detail.message,
      }));
    if (errors.length === 0) errors = null;
  }

  if (statusCode >= 500) logServerError(err, req);
  return res.status(statusCode).json({ success: false, message, errors });
};
