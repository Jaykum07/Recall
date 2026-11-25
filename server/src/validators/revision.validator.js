import mongoose from "mongoose";
import { z } from "zod";

const problemId = z.string().refine((id) => mongoose.isObjectIdOrHexString(id), "Invalid problem ID");
export const revisionDay = z.iso.date().transform((date) => new Date(date + "T00:00:00.000Z"));
const historyQuery = z.strictObject({ problemId });
const scheduleBody = historyQuery.extend({
  scheduledFor: revisionDay,
});

const revisionParams = z.strictObject({
  id: z.string().refine((id) => mongoose.isObjectIdOrHexString(id), "Invalid revision ID"),
});
// A successful lifecycle write will increment the version once.
const expectedVersion = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1);
const skipBody = z.strictObject({ expectedVersion });
const completeBody = skipBody.extend({ confidence: z.number().min(0).max(5) });
const rescheduleBody = skipBody.extend({ scheduledFor: revisionDay });

const queueQuery = z
  .strictObject({
    page: z.string().pipe(z.coerce.number().int().min(1)).optional().default(1),
    limit: z
      .string()
      .pipe(z.coerce.number().int().min(1).max(100))
      .optional()
      .default(10),
  })
  .superRefine(({ page, limit }, ctx) => {
    const skip = (page - 1) * limit;
    if (!Number.isSafeInteger(skip) || skip > 100_000) {
      ctx.addIssue({
        code: "custom",
        path: ["page"],
        message: "Page offset must not exceed 100000 records",
      });
    }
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
export const validateRevisionId = validate(revisionParams, "params", "validatedParams");
export const validateCompleteRevision = validate(completeBody, "body", "validatedBody");
export const validateSkipRevision = validate(skipBody, "body", "validatedBody");
export const validateRescheduleRevision = validate(rescheduleBody, "body", "validatedBody");
export const validateRevisionQueue = validate(queueQuery, "query", "validatedQuery");
