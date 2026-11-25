import {
  createRevisionService,
  getRevisionHistoryService,
  getDueRevisionsService,
  getOverdueRevisionsService,
  completeRevisionService,
  skipRevisionService,
  rescheduleRevisionService,
} from "../services/revision.service.js";

export async function completeRevisionController(req, res) {
  const data = await completeRevisionService(req.validatedParams.id, req.validatedBody, req.user.id);
  res.status(200).json({ success: true, message: "Revision completed", data });
}

export async function skipRevisionController(req, res) {
  const data = await skipRevisionService(req.validatedParams.id, req.validatedBody, req.user.id);
  res.status(200).json({ success: true, message: "Revision skipped", data });
}

export async function rescheduleRevisionController(req, res) {
  const data = await rescheduleRevisionService(req.validatedParams.id, req.validatedBody, req.user.id);
  res.status(200).json({ success: true, message: "Revision rescheduled", data });
}

export async function createRevisionController(req, res) {
  const data = await createRevisionService(req.validatedBody, req.user.id);
  res.status(201).json({ success: true, message: "Revision scheduled", data });
}

export async function getDueRevisionsController(req, res) {
  const data = await getDueRevisionsService(req.validatedQuery, req.user.id);
  res
    .status(200)
    .json({ success: true, message: "Due revisions fetched", data });
}

export async function getOverdueRevisionsController(req, res) {
  const data = await getOverdueRevisionsService(
    req.validatedQuery,
    req.user.id
  );
  res
    .status(200)
    .json({ success: true, message: "Overdue revisions fetched", data });
}

export async function getRevisionHistoryController(req, res) {
  const data = await getRevisionHistoryService(req.validatedQuery, req.user.id);
  res
    .status(200)
    .json({ success: true, message: "Revision history fetched", data });
}
