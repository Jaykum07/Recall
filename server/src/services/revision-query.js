import Problem from "../models/problem.model.js";

// Call after matching Revision.userId. A reference alone does not establish ownership.
export function ownedRevisionParentStages(ownerId) {
  return [
    {
      $lookup: {
        from: Problem.collection.name,
        localField: "problemId",
        foreignField: "_id",
        pipeline: [{ $match: { userId: ownerId } }, { $project: { _id: 1 } }],
        as: "ownedParent",
      },
    },
    { $match: { "ownedParent.0": { $exists: true } } },
    { $unset: "ownedParent" },
  ];
}
