import express from "express";
import {
  createRevisionController,
  getRevisionHistoryController,
  getDueRevisionsController,
  getOverdueRevisionsController,
} from "../controllers/revision.controller.js";
import { authenticate } from "../middleware/auth.middleware.js";
import {
  validateRevisionHistory,
  validateScheduleRevision,
  validateRevisionQueue,
} from "../validators/revision.validator.js";

const router = express.Router();
router.use(authenticate);
router.get("/due", validateRevisionQueue, getDueRevisionsController);
router.get("/overdue", validateRevisionQueue, getOverdueRevisionsController);
router.post("/", validateScheduleRevision, createRevisionController);
router.get("/", validateRevisionHistory, getRevisionHistoryController);

export default router;
