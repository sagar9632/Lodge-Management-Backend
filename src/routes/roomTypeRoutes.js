
import express from "express";

import {
    getRoomTypes,
    getRoomTypeById,
    createRoomType,
    updateRoomType,
    updateRoomTypeStatus
} from "../controllers/roomTypeController.js";

import protect from "../middleware/authMiddleware.js";

const router = express.Router();

router.use(protect);

router.get("/", getRoomTypes);
router.get("/:id", getRoomTypeById);
router.post("/", createRoomType);
router.put("/:id", updateRoomType);
router.patch("/:id/status", updateRoomTypeStatus);

export default router;
