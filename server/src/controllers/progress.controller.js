import { getProgressSummaryService } from "../services/progress.service.js";

export async function getProgressSummaryController(req, res) {
  const data = await getProgressSummaryService(req.user.id);
  res.status(200).json({ success: true, message: "Progress summary fetched", data });
}
