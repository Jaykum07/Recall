import { z } from "zod";
import { problemTags, problemUrl, solvedDate, solvedDatesInOrder } from "./problem-fields.js";

// Preserve the existing model validation and casting of unrelated CREATE fields.
// Zod strips unknown keys, including client-supplied confidence and ownership.
const modelField = z.unknown().optional();
const createProblemSchema = z.object({
  problemInfo: z.object({
    problemName: modelField,
    problemUrl,
    tags: problemTags.default([]),
    description: modelField,
    platform: modelField,
    difficulty: modelField,
  }),
  userLearningInfo: z.object({
    firstSolvedAt: solvedDate,
    lastSolvedAt: solvedDate,
    whatILearned: modelField,
    whatIStruggledWith: modelField,
    mistake: modelField,
  }).refine(({ firstSolvedAt, lastSolvedAt }) => solvedDatesInOrder(firstSolvedAt, lastSolvedAt), {
    path: ["lastSolvedAt"],
    message: "Last solved date must be on or after the first solved date",
  }),
});

const updateProblemSchema = z.object({
  userLearningInfo: z
    .object({
      confidence: z.number().min(0).max(5).optional(),
      whatILearned: z.string().max(1000).optional(),
      whatIStruggledWith: z.string().max(1000).optional(),
      mistake: z.string().max(1000).optional(),
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0),
}).strict();

const problemFilterSchema = z
  .object({
    difficulty: z.enum(["easy", "medium", "hard"]).optional(),
    tags: z.string().transform((value) => value.split(",")).pipe(problemTags).optional(),
    platform: z
      .enum(["leetcode", "gfg", "codechef", "codeforces", "other"])
      .optional(),
    search: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10),
    sortBy: z
      .enum(["difficulty", "confidence", "firstSolvedAt", "lastSolvedAt"])
      .optional(),
    order: z.enum(["asc", "desc"]).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.order !== undefined && data.sortBy === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["order"],
          message: "order requires sortBy",
        });
    }
    const skip = (data.page - 1) * data.limit;
    if (!Number.isSafeInteger(skip) || skip > 100_000) {
      ctx.addIssue({ code: "custom", path: ["page"], message: "Page offset must not exceed 100000 records" });
    }
  });

export const validateCreateProblem = (req, res, next) => {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
    const error = new Error("Invalid request body");
    error.statusCode = 400;
    return next(error);
  }
  const result = createProblemSchema.safeParse(req.body);
  if (!result.success) {
    const error = new Error("Validation failed");
    error.statusCode = 400;
    error.errors = result.error.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message }));
    return next(error);
  }
  req.validatedBody = result.data;
  next();
};

export const validateUpdateProblem = (req, res, next) => {
  const result = updateProblemSchema.safeParse(req.body);
  if (!result.success) {
    const errors = result.error.issues.map((issue) => ({
      field: issue.path.join("."),
      message: issue.message,
    }));

    const err = new Error("Validation failed");
    err.errors = errors;
    err.statusCode = 400;
    return next(err);
  }

  req.validatedBody = result.data;
  next();
};

export const validateProblemFilters = (req, res, next) => {
  const result = problemFilterSchema.safeParse(req.query);
  if (!result.success) {
    const errors = result.error.issues.map((issue) => ({
      field: issue.path.join("."),
      message: issue.message,
    }));

    const err = new Error("Validation failed");
    err.errors = errors;
    err.statusCode = 400;

    return next(err);
  }
  req.validatedQuery = result.data;
  next();
};
