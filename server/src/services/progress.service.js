import mongoose from "mongoose";
import Problem from "../models/problem.model.js";
import Revision from "../models/revision.model.js";
import { ownedRevisionParentStages } from "./revision-query.js";

export async function getProgressSummaryService(userId) {
  const todayStartUTC = new Date();
  todayStartUTC.setUTCHours(0, 0, 0, 0);
  const ownerId = new mongoose.Types.ObjectId(userId);
  const [totalProblems, rows] = await Promise.all([
    Problem.countDocuments({ userId: ownerId }),
    Revision.aggregate([
      { $match: {
        userId: ownerId,
        $or: [
          { status: "completed" },
          { status: "pending", scheduledFor: { $lte: todayStartUTC } },
        ],
      } },
      ...ownedRevisionParentStages(ownerId),
      { $group: {
        _id: null,
        dueRevisions: { $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] } },
        overdueRevisions: { $sum: { $cond: [{ $and: [
          { $eq: ["$status", "pending"] },
          { $lt: ["$scheduledFor", todayStartUTC] },
        ] }, 1, 0] } },
        completedRevisions: { $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] } },
      } },
    ]),
  ]);
  return {
    totalProblems,
    dueRevisions: rows[0]?.dueRevisions ?? 0,
    overdueRevisions: rows[0]?.overdueRevisions ?? 0,
    completedRevisions: rows[0]?.completedRevisions ?? 0,
    todayStartUTC,
  };
}
