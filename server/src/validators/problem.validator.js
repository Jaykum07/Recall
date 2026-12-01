import { z } from "zod";
import {
  problemTags,
  problemUrl,
  solvedDate,
  solvedDatesInOrder,
} from "./problem-fields.js";

const modelField = z.unknown().optional();

const topicIdsSchema = z
  .array(z.string().regex(/^[a-f\d]{24}$/i, "Invalid Topic ID"))
  .superRefine((ids, ctx) => {
    const seen = new Set();

    ids.forEach((id, index) => {
      const normalizedId = id.toLowerCase();

      if (seen.has(normalizedId)) {
        ctx.addIssue({
          code: "custom",
          path: [index],
          message: "Duplicate Topic IDs are not allowed",
        });
      }

      seen.add(normalizedId);
    });
  });

const createProblemSchema = z.object({
  problemInfo: z.object({
    problemName: modelField,
    problemUrl,
    tags: problemTags.default([]),
    description: modelField,
    platform: modelField,
    difficulty: modelField,
    topicIds: topicIdsSchema.default([]),
  }),
  userLearningInfo: z.object({
    firstSolvedAt: solvedDate,
    lastSolvedAt: solvedDate,
    whatILearned: modelField,
    whatIStruggledWith: modelField,
    mistake: modelField,
  }).refine(
    ({ firstSolvedAt, lastSolvedAt }) =>
      solvedDatesInOrder(firstSolvedAt, lastSolvedAt),
    {
      path: ["lastSolvedAt"],
      message: "Last solved date must be on or after the first solved date",
    }
  ),
});

const updateProblemSchema = z
  .object({
    expectedVersion: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1),
    problemInfo: z.object({
      topicIds: topicIdsSchema,
    }).strict().optional(),

    userLearningInfo: z.object({
      confidence: z.number().min(0).max(5).optional(),
      whatILearned: z.string().max(1000).optional(),
      whatIStruggledWith: z.string().max(1000).optional(),
      mistake: z.string().max(1000).optional(),
    }).strict().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const hasTopicUpdate = data.problemInfo?.topicIds !== undefined;
    const hasLearningUpdate =
      data.userLearningInfo !== undefined &&
      Object.keys(data.userLearningInfo).length > 0;

    if (!hasTopicUpdate && !hasLearningUpdate) {
      ctx.addIssue({
        code: "custom",
        path: [],
        message: "At least one supported field is required",
      });
    }

    if (
      data.userLearningInfo !== undefined &&
      Object.keys(data.userLearningInfo).length === 0
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["userLearningInfo"],
        message: "At least one learning field is required",
      });
    }
  });

const problemFilterSchema = z
  .object({
    difficulty: z.enum(["easy", "medium", "hard"]).optional(),
    tags: z.string().transform((value) => value.split(",")).pipe(problemTags).optional(),
    platform: z.enum(["leetcode", "gfg", "codechef", "codeforces", "other"]).optional(),
    search: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10),
    sortBy: z.enum(["difficulty", "confidence", "firstSolvedAt", "lastSolvedAt"]).optional(),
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
      ctx.addIssue({
        code: "custom",
        path: ["page"],
        message: "Page offset must not exceed 100000 records",
      });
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
    error.errors = result.error.issues.map((issue) => ({
      field: issue.path.join("."),
      message: issue.message,
    }));
    return next(error);
  }

  req.validatedBody = result.data;
  next();
};

export const validateUpdateProblem = (req, res, next) => {
  const result = updateProblemSchema.safeParse(req.body);

  if (!result.success) {
    const error = new Error("Validation failed");
    error.errors = result.error.issues.map((issue) => ({
      field: issue.path.join("."),
      message: issue.message,
    }));
    error.statusCode = 400;
    return next(error);
  }

  req.validatedBody = result.data;
  next();
};

export const validateProblemFilters = (req, res, next) => {
  const result = problemFilterSchema.safeParse(req.query);

  if (!result.success) {
    const error = new Error("Validation failed");
    error.errors = result.error.issues.map((issue) => ({
      field: issue.path.join("."),
      message: issue.message,
    }));
    error.statusCode = 400;
    return next(error);
  }

  req.validatedQuery = result.data;
  next();
};
