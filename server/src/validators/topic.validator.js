import mongoose from "mongoose";
import { z } from "zod";

const topicName = z.string().trim().min(2).max(50);
const topicDescription = z.string().trim().max(500);

const parentTopicId = z
  .string()
  .refine(
    (id) => mongoose.isObjectIdOrHexString(id),
    "Invalid parent Topic ID"
  )
  .nullable()
  .optional();

const createTopicBody = z.strictObject({
  name: topicName,
  description: topicDescription.nullable().optional(),
  parentTopicId,
});

const updateTopicBody = z
  .strictObject({
    expectedVersion: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1),
    name: topicName.optional(),
    description: topicDescription.nullable().optional(),
    parentTopicId,
  })
  .refine((data) => Object.keys(data).some((key) => key !== "expectedVersion"), {
    message: "At least one field is required",
  });

const topicParams = z.strictObject({
  id: z
    .string()
    .refine(
      (id) => mongoose.isObjectIdOrHexString(id),
      "Invalid Topic ID"
    ),
});

function validate(schema, source, destination) {
  return (req, res, next) => {
    const result = schema.safeParse(req[source]);

    if (!result.success) {
      const error = new Error("Validation failed");
      error.statusCode = 400;
      error.errors = result.error.issues.map((issue) => ({
        field: issue.path.join("."),
        message:
          issue.code === "unrecognized_keys"
            ? "Unsupported field"
            : issue.message,
      }));

      return next(error);
    }

    req[destination] = result.data;
    next();
  };
}

export const validateCreateTopic = validate(
  createTopicBody,
  "body",
  "validatedBody"
);

export const validateUpdateTopic = validate(
  updateTopicBody,
  "body",
  "validatedBody"
);

export const validateTopicId = validate(
  topicParams,
  "params",
  "validatedParams"
);
