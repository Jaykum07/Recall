import mongoose from "mongoose";
import Topic from "../models/topic.model.js";
import Problem from "../models/problem.model.js";

function createError(message, statusCode) {
  return Object.assign(new Error(message), { statusCode });
}

async function requireOwnedTopic(id, userId) {
  const topic = await Topic.findOne({ _id: id, userId });

  if (!topic) {
    throw createError("Topic not found", 404);
  }

  return topic;
}

async function requireOwnedParent(parentTopicId, userId) {
  if (!parentTopicId) return null;

  const parent = await Topic.findOne({
    _id: parentTopicId,
    userId,
  });

  if (!parent) {
    throw createError("Parent Topic not found", 404);
  }

  return parent;
}

async function ensureNoHierarchyCycle(topicId, parentTopicId, userId) {
  if (!parentTopicId) return;

  let currentParentId = parentTopicId;

  while (currentParentId) {
    if (currentParentId.toString() === topicId.toString()) {
      throw createError("Topic hierarchy cannot contain cycles", 400);
    }

    const parent = await Topic.findOne({
      _id: currentParentId,
      userId,
    })
      .select("parentTopicId")
      .lean();

    if (!parent) {
      throw createError("Parent Topic not found", 404);
    }

    currentParentId = parent.parentTopicId;
  }
}

function handleDuplicateKey(error) {
  if (error.code === 11000) {
    throw createError("Topic already exists at this level", 409);
  }

  throw error;
}

// CREATE TOPIC
export async function createTopicService(data, userId) {
  await requireOwnedParent(data.parentTopicId, userId);

  try {
    return await Topic.create({
      userId,
      name: data.name,
      description: data.description,
      parentTopicId: data.parentTopicId ?? null,
    });
  } catch (error) {
    handleDuplicateKey(error);
  }
}

// GET ALL USER TOPICS
export async function getTopicsService(userId) {
  return Topic.find({ userId }).sort({ name: 1, _id: 1 }).lean();
}

// GET SINGLE TOPIC
export async function getTopicService(id, userId) {
  return requireOwnedTopic(id, userId);
}

// UPDATE TOPIC
export async function updateTopicService(id, data, userId) {
  const topic = await requireOwnedTopic(id, userId);

  const changes = {};

  if (Object.hasOwn(data, "name")) {
    changes.name = data.name;
    changes.normalizedName = data.name.trim().toLowerCase();
  }

  if (Object.hasOwn(data, "description")) {
    changes.description = data.description;
  }

  if (Object.hasOwn(data, "parentTopicId")) {
    await requireOwnedParent(data.parentTopicId, userId);

    await ensureNoHierarchyCycle(topic._id, data.parentTopicId, userId);

    changes.parentTopicId = data.parentTopicId;
  }

  try {
    const updatedTopic = await Topic.findOneAndUpdate(
      { _id: id, userId },
      { $set: changes },
      {
        returnDocument: "after",
        runValidators: true,
        upsert: false,
      }
    );

    if (!updatedTopic) {
      throw createError("Topic not found", 404);
    }

    return updatedTopic;
  } catch (error) {
    handleDuplicateKey(error);
  }
}

// DELETE TOPIC
export async function deleteTopicService(id, userId) {
  await requireOwnedTopic(id, userId);

  const hasChildren = await Topic.exists({
    userId,
    parentTopicId: id,
  });

  if (hasChildren) {
    throw createError("Topic has child Topics", 409);
  }

  const hasProblems = await Problem.exists({
    "problemInfo.topicIds": new mongoose.Types.ObjectId(id),
  });

  if (hasProblems) {
    throw createError("Topic is assigned to Problems", 409);
  }

  const deletedTopic = await Topic.findOneAndDelete({
    _id: id,
    userId,
  });

  if (!deletedTopic) {
    throw createError("Topic not found", 404);
  }

  return deletedTopic;
}
