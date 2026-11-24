import mongoose from "mongoose";
import { z } from "zod";

const problemId = z.string().refine((id) => mongoose.isObjectIdOrHexString(id), "Invalid problem ID");
export const revisionDay = z.iso.date().transform((date) => new Date(date + "T00:00:00.000Z"));
const historyQuery = z.strictObject({ problemId });
const scheduleBody = historyQuery.extend({
  scheduledFor: revisionDay,
});

function validate(schema, source, destination) {
  return (req, res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      const error = new Error("Validation failed");
      error.statusCode = 400;
      error.errors = result.error.issues.map((issue) => ({
        field: issue.path.join("."),
        message: issue.code === "unrecognized_keys" ? "Unsupported field" : issue.message,
      }));
      return next(error);
    }
    req[destination] = result.data;
    next();
  };
}

export const validateScheduleRevision = validate(scheduleBody, "body", "validatedBody");
export const validateRevisionHistory = validate(historyQuery, "query", "validatedQuery");
