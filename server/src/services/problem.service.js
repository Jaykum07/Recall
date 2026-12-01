import mongoose from "mongoose";
import Problem from "../models/problem.model.js";

import Topic from "../models/topic.model.js";
import { withHierarchyTransaction } from "./topic.service.js";

async function assertOwnedTopicIds(topicIds, userId, session) {
  if (!topicIds || topicIds.length === 0) return;

  const distinctIds = [...new Set(topicIds.map((id) => id.toString()))];

  const ownedTopics = await Topic.find({
    _id: { $in: distinctIds },
    userId,
  })
    .select("_id")
    .session(session)
    .lean();

  if (ownedTopics.length !== distinctIds.length) {
    throw Object.assign(new Error("Topic not found"), { statusCode: 404 });
  }
}
export const createProblemService = async (problemData, userId) => {
  try {
    const document = {
      // Accept problem content only; ownership always comes from authentication.
      problemInfo: problemData.problemInfo,
      userId,
      userLearningInfo: {
        ...problemData.userLearningInfo,
        confidence: 3,
      },
    };
    if (problemData.problemInfo.topicIds?.length) {
      return await withHierarchyTransaction(userId, async (session) => {
        await assertOwnedTopicIds(problemData.problemInfo.topicIds, userId, session);
        const [problem] = await Problem.create([document], { session });
        return problem;
      });
    }
    return await Problem.create(document);
  } catch (err) {
    console.log("Problem creation failed");
    throw err;
  }
};

export const getProblemsService = async ({
  difficulty,
  tags,
  platform,
  search,
  page = 1,
  limit = 10,
  sortBy,
  order,
}, userId) => {
  try {
    const pipeline = [];

    // Mongoose does not cast aggregation pipeline values to ObjectIds.
    const filter = { userId: new mongoose.Types.ObjectId(userId) };
    if (difficulty !== undefined) {
      filter["problemInfo.difficulty"] = difficulty;
    }
    if (tags !== undefined) {
      filter["problemInfo.tags"] = {
        $in: tags,
      };
    }
    if (platform !== undefined) {
      filter["problemInfo.platform"] = platform;
    }

    if (search) {
      filter["problemInfo.problemName"] = {
        $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll("\0", "\\x00"),
        $options: "i",
      };
    }

    pipeline.push({ $match: filter });

    const skip = (page - 1) * limit;
    const sortOrder = order === "desc" ? -1 : 1;

    if (sortBy === "difficulty") {
      const customSorting = {
        difficultyRank: {
          $indexOfArray: [
            ["easy", "medium", "hard"],
            "$problemInfo.difficulty",
          ],
        },
      };
      pipeline.push({
        $addFields: customSorting,
      });
      pipeline.push({ $sort: { difficultyRank: sortOrder, _id: sortOrder } });
    } else if (sortBy !== undefined) {
      pipeline.push({ $sort: { [`userLearningInfo.${sortBy}`]: sortOrder, _id: sortOrder } });
    } else {
      pipeline.push({ $sort: { createdAt: -1, _id: -1 } });
    }

    pipeline.push({ $skip: skip });
    pipeline.push({ $limit: limit });

    if (sortBy === "difficulty") {
      pipeline.push({
        $project: {
          difficultyRank: 0,
        },
      });
    }

    const [problems, totalProblems] = await Promise.all([
      Problem.aggregate(pipeline),
      Problem.countDocuments(filter),
    ]);

    const totalPages = Math.ceil(totalProblems / limit);

    return {
      problems,
      pagination: {
        page,
        limit,
        totalProblems,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
    };
  } catch (err) {
    throw err;
  }
};

export const getProblemService = async (id, userId) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      const error = new Error("Bad Request");
      error.statusCode = 400;

      throw error;
    }

    const problemData = await Problem.findOne({ _id: id, userId });

    if (!problemData) {
      const error = new Error("Problem not found");
      error.statusCode = 404;

      throw error;
    }

    return problemData;
  } catch (err) {
    throw err;
  }
};

export const updateProblemService = async (id, data, userId) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      const error = new Error("Bad Request");
      error.statusCode = 400;

      throw error;
    }

    const updatedData = {};

    const topicIds = data.problemInfo?.topicIds;
    if (topicIds !== undefined) {
      updatedData["problemInfo.topicIds"] = topicIds;
    }
    const supportedFields = ["confidence", "whatILearned", "whatIStruggledWith", "mistake"];
    for (const field of supportedFields) {
      if (data.userLearningInfo?.[field] !== undefined) {
        updatedData[`userLearningInfo.${field}`] = data.userLearningInfo[field];
      }
    }

    if (Object.keys(updatedData).length === 0) {
      const error = new Error("No data provided for update");
      error.statusCode = 400;

      throw error;
    }

    const update = async (session) => {
      if (topicIds !== undefined) await assertOwnedTopicIds(topicIds, userId, session);
      const problemData = await Problem.findOneAndUpdate(
        { _id: id, userId },
        { $set: updatedData },
        {
          returnDocument: "after",
          runValidators: true,
          session,
        }
      );

      if (!problemData) {
        const error = new Error("Problem not found");
        error.statusCode = 404;
        throw error;
      }
      return problemData;
    };
    return topicIds !== undefined
      ? await withHierarchyTransaction(userId, update)
      : await update(null);
  } catch (err) {
    throw err;
  }
};

export const deleteProblemService = async (id, userId) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      const error = new Error("Bad Request");
      error.statusCode = 400;

      throw error;
    }

    const data = await Problem.findOneAndDelete({ _id: id, userId });

    if (!data) {
      const error = new Error("Problem not found");
      error.statusCode = 404;

      throw error;
    }

    return data;
  } catch (err) {
    throw err;
  }
};
