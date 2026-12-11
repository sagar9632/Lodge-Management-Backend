
import express from "express";

import {
    getRooms,
    getRoomById,
    createRoom,
    updateRoom,
    updateRoomStatus
} from "../controllers/roomController.js";

import protect from "../middleware/authMiddleware.js";
import {
    getRoomAvailability
} from "../controllers/roomAvailabilityController.js";
const router = express.Router();

router.use(protect);
router.get("/availability", getRoomAvailability);
router.get("/", getRooms);
router.get("/:id", getRoomById);
router.post("/", createRoom);
router.put("/:id", updateRoom);
router.patch("/:id/status", updateRoomStatus);

export default router;
