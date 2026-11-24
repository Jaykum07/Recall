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
