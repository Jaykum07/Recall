import {
  createRevisionService,
  getRevisionHistoryService,
} from "../services/revision.service.js";

export async function createRevisionController(req, res) {
  const data = await createRevisionService(req.validatedBody, req.user.id);
  res.status(201).json({ success: true, message: "Revision scheduled", data });
}

export async function getRevisionHistoryController(req, res) {
  const data = await getRevisionHistoryService(req.validatedQuery, req.user.id);
  res
    .status(200)
    .json({ success: true, message: "Revision history fetched", data });
}
