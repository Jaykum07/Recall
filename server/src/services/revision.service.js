import Problem from "../models/problem.model.js";
import Revision from "../models/revision.model.js";

async function requireOwnedProblem(problemId, userId) {
  if (!(await Problem.exists({ _id: problemId, userId }))) {
    throw Object.assign(new Error("Problem not found"), { statusCode: 404 });
  }
}

export async function createRevisionService(
  { problemId, scheduledFor },
  userId
) {
  await requireOwnedProblem(problemId, userId);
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
  const revision = await Revision.findOne({ _id: id, userId }).select("problemId").lean();
  if (!revision) {
    throw Object.assign(new Error("Revision not found"), { statusCode: 404 });
  }
  return revision;
}

async function updatePendingRevision(id, expectedVersion, userId, changes) {
  const { problemId } = await requireOwnedRevision(id, userId);
  await requireOwnedProblem(problemId, userId);
  const revision = await Revision.findOneAndUpdate(
    { _id: id, userId, problemId, status: "pending", __v: expectedVersion },
    { $set: changes, $inc: { __v: 1 } },
    { returnDocument: "after", runValidators: true, upsert: false }
  );
  if (!revision) {
    // Recheck visibility before reporting a conflict after a competing write.
    await requireOwnedRevision(id, userId);
    await requireOwnedProblem(problemId, userId);
    throw Object.assign(new Error("Revision state conflict"), { statusCode: 409 });
  }
  // As with scheduling/history, hide records whose parent disappeared meanwhile.
  await requireOwnedProblem(problemId, userId);
  return revision;
}

// Inputs come from the lifecycle validators; ownership is supplied separately.
export async function completeRevisionService(id, { confidence, expectedVersion }, userId) {
  return updatePendingRevision(id, expectedVersion, userId, {
    status: "completed", completedAt: new Date(), confidence,
  });
}

export async function skipRevisionService(id, { expectedVersion }, userId) {
  return updatePendingRevision(id, expectedVersion, userId, {
    status: "skipped", completedAt: null, confidence: null,
  });
}

export async function rescheduleRevisionService(id, { scheduledFor, expectedVersion }, userId) {
  return updatePendingRevision(id, expectedVersion, userId, { scheduledFor });
}
