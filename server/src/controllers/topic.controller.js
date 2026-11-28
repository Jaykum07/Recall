import {
  createTopicService,
  getTopicsService,
  getTopicService,
  updateTopicService,
  deleteTopicService,
} from "../services/topic.service.js";

export async function createTopicController(req, res, next) {
  try {
    const data = await createTopicService(req.validatedBody, req.user.id);
    res.status(201).json({ success: true, message: "Topic created", data });
  } catch (error) {
    next(error);
  }
}

export async function getTopicsController(req, res, next) {
  try {
    const data = await getTopicsService(req.user.id);
    res.status(200).json({ success: true, message: "Topics fetched", data });
  } catch (error) {
    next(error);
  }
}

export async function getTopicController(req, res, next) {
  try {
    const data = await getTopicService(req.validatedParams.id, req.user.id);
    res.status(200).json({ success: true, message: "Topic fetched", data });
  } catch (error) {
    next(error);
  }
}

export async function updateTopicController(req, res, next) {
  try {
    const data = await updateTopicService(
      req.validatedParams.id,
      req.validatedBody,
      req.user.id
    );
    res.status(200).json({ success: true, message: "Topic updated", data });
  } catch (error) {
    next(error);
  }
}

export async function deleteTopicController(req, res, next) {
  try {
    const data = await deleteTopicService(req.validatedParams.id, req.user.id);
    res.status(200).json({ success: true, message: "Topic deleted", data });
  } catch (error) {
    next(error);
  }
}
