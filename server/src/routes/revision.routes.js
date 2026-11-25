import express from "express";
import {
  createRevisionController,
  getRevisionHistoryController,
  getDueRevisionsController,
  getOverdueRevisionsController,
  completeRevisionController,
  skipRevisionController,
  rescheduleRevisionController,
} from "../controllers/revision.controller.js";
import { authenticate } from "../middleware/auth.middleware.js";
import {
  validateRevisionHistory,
  validateScheduleRevision,
  validateRevisionQueue,
  validateRevisionId,
  validateCompleteRevision,
  validateSkipRevision,
  validateRescheduleRevision,
} from "../validators/revision.validator.js";

const router = express.Router();
router.use(authenticate);
router.patch("/:id/complete", validateRevisionId, validateCompleteRevision, completeRevisionController);
router.patch("/:id/skip", validateRevisionId, validateSkipRevision, skipRevisionController);
router.patch("/:id/reschedule", validateRevisionId, validateRescheduleRevision, rescheduleRevisionController);
router.get("/due", validateRevisionQueue, getDueRevisionsController);
router.get("/overdue", validateRevisionQueue, getOverdueRevisionsController);
router.post("/", validateScheduleRevision, createRevisionController);
router.get("/", validateRevisionHistory, getRevisionHistoryController);

export default router;
