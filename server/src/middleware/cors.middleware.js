import cors from "cors";

export const createApiCors = (configuredOrigins = "") => {
  const allowedOrigins = new Set(
    configuredOrigins.split(",").map((origin) => origin.trim()).filter(Boolean),
  );

  for (const origin of allowedOrigins) {
    if (
      origin.includes("*") ||
      !/^https?:\/\//.test(origin) ||
      !URL.canParse(origin) ||
      new URL(origin).origin !== origin
    ) {
      throw new Error("CORS_ALLOWED_ORIGINS must contain exact HTTP(S) origins");
    }
  }

  const handleCors = cors((req, callback) => {
    const origin = req.get("Origin");
    if (origin === undefined) return callback(null, { origin: false });
    if (!allowedOrigins.has(origin)) {
      return callback(Object.assign(new Error("Forbidden"), { statusCode: 403 }));
    }

    return callback(null, {
      origin,
      credentials: true,
      methods: ["GET", "HEAD", "POST", "PATCH", "DELETE"],
      allowedHeaders: ["Authorization", "Content-Type"],
      preflightContinue: !req.get("Access-Control-Request-Method"),
    });
  });

  return (req, res, next) => {
    res.vary("Origin");
    handleCors(req, res, next);
  };
};
