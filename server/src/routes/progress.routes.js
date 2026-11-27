import express from "express";
import { authenticate } from "../middleware/auth.middleware.js";
import { validateProgressSummary } from "../validators/progress.validator.js";
import { getProgressSummaryController } from "../controllers/progress.controller.js";

const router = express.Router();
router.use(authenticate);
router.get("/summary", validateProgressSummary, getProgressSummaryController);
export default router;
