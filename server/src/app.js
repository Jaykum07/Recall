import express from "express";
import healthRouter from "./routes/health.routes.js";
import problemRouter from "./routes/problem.routes.js";
import topicRouter from "./routes/topic.routes.js";
import revisionRouter from "./routes/revision.routes.js";
import progressRouter from "./routes/progress.routes.js";
import { errorMiddleware } from "./middleware/error.middleware.js";
import { createApiCors } from "./middleware/cors.middleware.js";
import authRouter from "./routes/auth.routes.js";
import { requireDatabaseReadiness } from "./services/database-readiness.js";

const app = express();

const logger = (req, res, next) => {
  // Query strings may contain credentials; log only the request path.
  console.log(`${req.method} ${req.path}`);
  next();
};

app.use("/api", createApiCors(process.env.CORS_ALLOWED_ORIGINS));
// Protect authentication results, including parser, validation, and rate-limit errors.
app.post(["/api/auth/login", "/api/auth/verification/verify"], (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
app.use(express.json());

app.use(logger);
app.use("/api", (req, res, next) => {
  if (!req.app.locals.requireDatabaseReadiness || req.path === "/health") return next();
  try {
    requireDatabaseReadiness();
    return next();
  } catch {
    return res.status(503).json({ success: false, message: "Service unavailable", errors: null });
  }
});
app.use("/api", healthRouter);
app.use("/api/auth", authRouter);
app.use("/api/problems", problemRouter);
app.use("/api/topics", topicRouter);
app.use("/api/revisions", revisionRouter);
app.use("/api/progress", progressRouter);

app.use("/api", (req, res, next) => {
  const error = new Error("Route not found");
  error.statusCode = 404;
  next(error);
});

app.use(errorMiddleware);

export default app;
