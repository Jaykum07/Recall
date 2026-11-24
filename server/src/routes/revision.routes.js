import express from "express";
import { createRevisionController, getRevisionHistoryController } from "../controllers/revision.controller.js";
import { authenticate } from "../middleware/auth.middleware.js";
import { validateRevisionHistory, validateScheduleRevision } from "../validators/revision.validator.js";

const router = express.Router();
router.use(authenticate);
router.post("/", validateScheduleRevision, createRevisionController);
router.get("/", validateRevisionHistory, getRevisionHistoryController);

export default router;
