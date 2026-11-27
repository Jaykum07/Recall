import { z } from "zod";

const summaryQuery = z.strictObject({});

export function validateProgressSummary(req, res, next) {
  const result = summaryQuery.safeParse(req.query);
  if (!result.success) {
    return next(Object.assign(new Error("Validation failed"), {
      statusCode: 400,
      errors: [{ field: "", message: "Query parameters are not supported" }],
    }));
  }
  next();
}
