import mongoose from "mongoose";
import { problemTags, problemUrl, solvedDate } from "../validators/problem-fields.js";

const solvedDateField = {
  type: Date,
  required: true,
  set: (value) => value == null || value instanceof Date ? value : new Date(solvedDate.parse(value)),
};

const problemSchema = new mongoose.Schema(
    {
      userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
        index: true,
      },
      problemInfo: {
        problemName: {
          type: String,
          required: true,
          trim: true,
          minlength: 3,
          maxlength: 100,
        },
        problemUrl: {
          type: String,
          required: true,
          trim: true,
          cast: false,
          validate: (value) => problemUrl.safeParse(value).success,
        },
        description: {
          type: String,
          default: null,
        },
        platform: {
          type: String,
          enum: ["leetcode", "gfg", "codechef", "codeforces", "other"],
          required: true,
        },
        difficulty: {
          type: String,
          enum: ["easy", "medium", "hard"],
          required: true,
        },
        topicIds: {
          type: [
            {
              type: mongoose.Schema.Types.ObjectId,
              ref: "Topic",
            },
          ],
          default: () => [],
          validate: {
            validator: (ids) =>
              ids.length === new Set(ids.map((id) => id.toString())).size,
            message: "Duplicate Topic IDs are not allowed",
          },
        },
        tags: {
          type: [{ type: String, cast: false, trim: true }],
          required: true,
          default: () => [],
          set: (value) => problemTags.parse(value),
          // In-place array edits bypass the setter on the array path.
          validate: (tags) => problemTags.safeParse(tags).success && new Set(tags).size === tags.length,
        },
      },
      userLearningInfo: {
        whatILearned: {
          type: String,
  
          maxlength: 1000,
        },
        whatIStruggledWith: {
          type: String,
  
          maxlength: 1000,
        },
        confidence: {
          type: Number,
          required: true,
          min: 0,
          max: 5,
        },
        mistake: {
          type: String,
  
          maxlength: 1000,
        },
        firstSolvedAt: solvedDateField,
        lastSolvedAt: {
          ...solvedDateField,
          validate: function (last) {
            const first = this.userLearningInfo?.firstSolvedAt;
            return !first || last >= first;
          },
        },
      },
    },
    { timestamps: true, autoCreate: false, autoIndex: false }
  );
  
const Problem = mongoose.model("Problem", problemSchema);

export default Problem;
