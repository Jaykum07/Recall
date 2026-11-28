import express from "express";
import { authenticate } from "../middleware/auth.middleware.js";
import {
  createTopicController,
  getTopicsController,
  getTopicController,
  updateTopicController,
  deleteTopicController,
} from "../controllers/topic.controller.js";
import {
  validateCreateTopic,
  validateUpdateTopic,
  validateTopicId,
} from "../validators/topic.validator.js";

const router = express.Router();

router.use(authenticate);

router.post("/", validateCreateTopic, createTopicController);
router.get("/", getTopicsController);
router.get("/:id", validateTopicId, getTopicController);
router.patch(
  "/:id",
  validateTopicId,
  validateUpdateTopic,
  updateTopicController
);
router.delete("/:id", validateTopicId, deleteTopicController);

export default router;
