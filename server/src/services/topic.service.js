import mongoose from "mongoose";
import Topic from "../models/topic.model.js";
import Problem from "../models/problem.model.js";
import User from "../models/user.model.js";

function createError(message, statusCode) {
  return Object.assign(new Error(message), { statusCode });
}

async function requireOwnedTopic(id, userId, session = null) {
  const topic = await Topic.findOne({ _id: id, userId }).session(session);

  if (!topic) {
    throw createError("Topic not found", 404);
  }

  return topic;
}

async function requireOwnedParent(parentTopicId, userId, session = null) {
  if (!parentTopicId) return null;

  const parent = await Topic.findOne({
    _id: parentTopicId,
    userId,
  }).session(session);

  if (!parent) {
    throw createError("Parent Topic not found", 404);
  }

  return parent;
}

async function ensureNoHierarchyCycle(topicId, parentTopicId, userId, session) {
  if (!parentTopicId) return;

  let currentParentId = parentTopicId;
  const visited = new Set();

  while (currentParentId) {
    const currentId = currentParentId.toString();
    if (currentId === topicId?.toString() || visited.has(currentId)) {
      throw createError("Topic hierarchy cannot contain cycles", 400);
    }
    visited.add(currentId);

    const parent = await Topic.findOne({
      _id: currentParentId,
      userId,
    })
      .select("parentTopicId")
      .session(session)
      .lean();

    if (!parent) {
      throw createError("Parent Topic not found", 404);
    }

    currentParentId = parent.parentTopicId;
  }
}

async function ensureResultingHierarchyAcyclic(topicId, parentTopicId, userId, session) {
  const topics = await Topic.find({ userId }).select("_id parentTopicId").session(session).lean();
  const parents = new Map(topics.map((topic) => [topic._id.toString(), topic.parentTopicId?.toString() ?? null]));
  parents.set(topicId.toString(), parentTopicId?.toString() ?? null);
  const checked = new Set();
  for (const id of parents.keys()) {
    const path = new Set();
    let current = id;
    while (current && parents.has(current) && !checked.has(current)) {
      if (path.has(current)) throw createError("Topic hierarchy cannot contain cycles", 400);
      path.add(current);
      current = parents.get(current);
    }
    for (const visitedId of path) checked.add(visitedId);
  }
}

export async function withHierarchyTransaction(userId, operation) {
  await Topic.init();
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(async () => {
      // All hierarchy writers for this user contend on the same document.
      const result = await User.collection.updateOne(
        { _id: new mongoose.Types.ObjectId(userId) },
        { $inc: { topicHierarchyVersion: 1 } },
        { session },
      );
      if (result.matchedCount !== 1) throw createError("Topic not found", 404);
      return operation(session);
    }, { readPreference: "primary", readConcern: { level: "snapshot" }, writeConcern: { w: "majority" }, timeoutMS: 10000 });
  } finally {
    await session.endSession();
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
  try {
    return await withHierarchyTransaction(userId, async (session) => {
      await requireOwnedParent(data.parentTopicId, userId, session);
      await ensureNoHierarchyCycle(null, data.parentTopicId, userId, session);
      const [topic] = await Topic.create([{
        userId,
        name: data.name,
        description: data.description,
        parentTopicId: data.parentTopicId ?? null,
      }], { session });
      return topic;
    });
  } catch (error) {
    handleDuplicateKey(error);
  }
}

// GET ALL USER TOPICS
export async function getTopicsService(userId) {
  const topics = await Topic.find({ userId }).sort({ name: 1, _id: 1 }).lean();
  return topics.map((topic) => ({ ...topic, __v: topic.__v ?? 0 }));
}

// GET SINGLE TOPIC
export async function getTopicService(id, userId) {
  const topic = await requireOwnedTopic(id, userId);
  if (topic.__v === undefined) topic.__v = 0;
  return topic;
}

// UPDATE TOPIC
export async function updateTopicService(id, data, userId) {
  try {
    return await withHierarchyTransaction(userId, async (session) => {
      const topic = await requireOwnedTopic(id, userId, session);
      if ((topic.__v ?? 0) !== data.expectedVersion) throw createError("Topic version conflict", 409);
      const changes = {};

      if (Object.hasOwn(data, "name")) {
        changes.name = data.name;
        changes.normalizedName = data.name.trim().toLowerCase();
      }

      if (Object.hasOwn(data, "description")) {
        changes.description = data.description;
      }

      if (Object.hasOwn(data, "parentTopicId")) {
        await requireOwnedParent(data.parentTopicId, userId, session);
        await ensureNoHierarchyCycle(topic._id, data.parentTopicId, userId, session);
        await ensureResultingHierarchyAcyclic(topic._id, data.parentTopicId, userId, session);
        changes.parentTopicId = data.parentTopicId;
      }

      const updatedTopic = await Topic.findOneAndUpdate(
        { _id: id, userId, ...(data.expectedVersion === 0 ? { $or: [{ __v: 0 }, { __v: { $exists: false } }] } : { __v: data.expectedVersion }) },
        { $set: changes, $inc: { __v: 1 } },
        { returnDocument: "after", runValidators: true, upsert: false, session },
      );
      if (!updatedTopic) throw createError("Topic version conflict", 409);
      return updatedTopic;
    });
  } catch (error) {
    handleDuplicateKey(error);
  }
}

// DELETE TOPIC
export async function deleteTopicService(id, userId) {
  return withHierarchyTransaction(userId, async (session) => {
    await requireOwnedTopic(id, userId, session);

    const hasChildren = await Topic.exists({ userId, parentTopicId: id }).session(session);

    if (hasChildren) throw createError("Topic has child Topics", 409);

    const hasProblems = await Problem.exists({
      "problemInfo.topicIds": new mongoose.Types.ObjectId(id),
    }).session(session);

    if (hasProblems) throw createError("Topic is assigned to Problems", 409);

    const deletedTopic = await Topic.findOneAndDelete({ _id: id, userId }, { session });

    if (!deletedTopic) throw createError("Topic not found", 404);
    return deletedTopic;
  });
}
