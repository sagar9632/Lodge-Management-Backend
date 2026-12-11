
import express from "express";

import {
    createBooking,
    getBookings,
    getBookingById,
    addBookingRoom,
    removeBookingRoom
} from "../controllers/bookingController.js";

import protect from "../middleware/authMiddleware.js";

const router = express.Router();

router.use(protect);

router.get("/", getBookings);
router.get("/:id", getBookingById);
router.post("/", createBooking);
router.post("/:id/rooms", addBookingRoom);
router.delete("/:id/rooms/:bookingRoomId", removeBookingRoom);
export default router;
