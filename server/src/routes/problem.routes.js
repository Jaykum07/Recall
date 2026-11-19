import express from "express";
import { authenticate } from "../middleware/auth.middleware.js";
import {
  createProblemController,
  deleteProblemController,
  getProblemController,
  getProblemsController,
  updateProblemController,
} from "../controllers/problem.controller.js";
import {
  validateCreateProblem,
  validateUpdateProblem,
  validateProblemFilters,
} from "../validators/problem.validator.js";

const router = express.Router();

router.use(authenticate);

router.post("/", validateCreateProblem, createProblemController);
router.get("/", validateProblemFilters, getProblemsController);
router.get("/:id", getProblemController);
router.patch("/:id", validateUpdateProblem, updateProblemController);
router.delete("/:id", deleteProblemController);

export default router;
