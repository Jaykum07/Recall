import mongoose from "mongoose";
import Problem from "../models/problem.model.js";
import Revision from "../models/revision.model.js";
import { ownedRevisionParentStages } from "./revision-query.js";

async function requireOwnedProblem(problemId, userId) {
  if (!(await Problem.exists({ _id: problemId, userId }))) {
    throw Object.assign(new Error("Problem not found"), { statusCode: 404 });
  }
}

async function validateScheduledDay(problemId, userId, scheduledFor) {
  const problem = await Problem.findOne({ _id: problemId, userId })
    .select("userLearningInfo.firstSolvedAt")
    .lean();
  if (!problem) {
    throw Object.assign(new Error("Problem not found"), { statusCode: 404 });
  }
  const firstSolvedAt = problem.userLearningInfo?.firstSolvedAt;
  if (!(firstSolvedAt instanceof Date) || !Number.isFinite(firstSolvedAt.getTime())) {
    throw new Error("Problem first solved date is unavailable");
  }
  const firstSolvedDay = new Date(firstSolvedAt);
  firstSolvedDay.setUTCHours(0, 0, 0, 0);
  if (scheduledFor < firstSolvedDay) {
    throw Object.assign(new Error("Validation failed"), {
      statusCode: 400,
      errors: [{ field: "scheduledFor", message: "Revision date cannot be before the problem's first solved date" }],
    });
  }
}

export async function createRevisionService(
  { problemId, scheduledFor },
  userId
) {
  await requireOwnedProblem(problemId, userId);
  await validateScheduledDay(problemId, userId, scheduledFor);
  await Revision.init();
  const latest = await Revision.findOne({ problemId, userId })
    .sort({ revisionNumber: -1 })
    .select("revisionNumber")
    .lean();
  let revision;
  try {
    revision = await Revision.create({
      problemId,
      userId,
      scheduledFor,
      revisionNumber: (latest?.revisionNumber ?? 0) + 1,
    });
  } catch (error) {
    // Both scheduling constraints include problemId. Leave unrelated database errors to the error middleware.
    if (error.code === 11000 && error.keyPattern?.problemId === 1) {
      throw Object.assign(new Error("Revision scheduling conflict"), {
        statusCode: 409,
      });
    }
    throw error;
  }
  // Deletion may overlap the insert. Retain the row, but only return it for a live, owned parent.
  await requireOwnedProblem(problemId, userId);
  return revision;
}

export async function getRevisionHistoryService({ problemId }, userId) {
  await requireOwnedProblem(problemId, userId);
  const revisions = await Revision.find({ problemId, userId })
    .sort({ revisionNumber: 1 })
    .lean();
  // A concurrent parent deletion must also hide the already-read history.
  await requireOwnedProblem(problemId, userId);
  return revisions;
}

async function requireOwnedRevision(id, userId) {
  const revision = await Revision.findOne({ _id: id, userId })
    .select("problemId")
    .lean();
  if (!revision) {
    throw Object.assign(new Error("Revision not found"), { statusCode: 404 });
  }
  return revision;
}

async function updatePendingRevision(id, expectedVersion, userId, changes) {
  const { problemId } = await requireOwnedRevision(id, userId);
  await requireOwnedProblem(problemId, userId);
  if (changes.scheduledFor !== undefined) {
    await validateScheduledDay(problemId, userId, changes.scheduledFor);
  }
  const revision = await Revision.findOneAndUpdate(
    { _id: id, userId, problemId, status: "pending", __v: expectedVersion },
    { $set: changes, $inc: { __v: 1 } },
    { returnDocument: "after", runValidators: true, upsert: false }
  );
  if (!revision) {
    // Recheck visibility before reporting a conflict after a competing write.
    await requireOwnedRevision(id, userId);
    await requireOwnedProblem(problemId, userId);
    throw Object.assign(new Error("Revision state conflict"), {
      statusCode: 409,
    });
  }
  // As with scheduling/history, hide records whose parent disappeared meanwhile.
  await requireOwnedProblem(problemId, userId);
  return revision;
}

// Inputs come from the lifecycle validators; ownership is supplied separately.
export async function completeRevisionService(
  id,
  { confidence, expectedVersion },
  userId
) {
  return updatePendingRevision(id, expectedVersion, userId, {
    status: "completed",
    completedAt: new Date(),
    confidence,
  });
}

export async function skipRevisionService(id, { expectedVersion }, userId) {
  return updatePendingRevision(id, expectedVersion, userId, {
    status: "skipped",
    completedAt: null,
    confidence: null,
  });
}

export async function rescheduleRevisionService(
  id,
  { scheduledFor, expectedVersion },
  userId
) {
  return updatePendingRevision(id, expectedVersion, userId, { scheduledFor });
}

async function getRevisionQueue({ page = 1, limit = 10 }, userId, overdue) {
  const todayUTC = new Date();
  todayUTC.setUTCHours(0, 0, 0, 0);
  // Aggregations do not cast the authenticated string ID automatically.
  const ownerId = new mongoose.Types.ObjectId(userId);
  const [result] = await Revision.aggregate([
    {
      $match: {
        userId: ownerId,
        status: "pending",
        scheduledFor: { [overdue ? "$lt" : "$lte"]: todayUTC },
      },
    },
    { $sort: { scheduledFor: 1, _id: 1 } },
    ...ownedRevisionParentStages(ownerId),
    // Both branches consume only revisions with a live, owned parent.
    {
      $facet: {
        revisions: [{ $skip: (page - 1) * limit }, { $limit: limit }],
        totals: [{ $count: "totalRevisions" }],
      },
    },
  ]);
  const totalRevisions = result.totals[0]?.totalRevisions ?? 0;
  const totalPages = Math.ceil(totalRevisions / limit);
  return {
    revisions: result.revisions,
    pagination: {
      page,
      limit,
      totalRevisions,
      totalPages,
      hasNextPage: page < totalPages,
      hasPreviousPage: page > 1,
    },
  };
}

export async function getDueRevisionsService(query, userId) {
  return getRevisionQueue(query, userId, false);
}

export async function getOverdueRevisionsService(query, userId) {
  return getRevisionQueue(query, userId, true);
}
