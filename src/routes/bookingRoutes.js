
import express from "express";

import {
    createBooking,
    getBookings,
    getBookingById,
    addBookingRoom,
    removeBookingRoom,
     changeBookingRoom,
     addBookingGuest,
     removeBookingGuest,
     changePrimaryGuest,
     confirmBooking,
     cancelBooking,
     markBookingNoShow,
     checkInBooking,
     checkOutBooking
} from "../controllers/bookingController.js";

import protect from "../middleware/authMiddleware.js";

const router = express.Router();

router.use(protect);

router.get("/", getBookings);
router.get("/:id", getBookingById);
router.post("/", createBooking);
router.post("/:id/rooms", addBookingRoom);
router.delete("/:id/rooms/:bookingRoomId", removeBookingRoom);
router.put("/:id/rooms/:bookingRoomId", changeBookingRoom);
router.post("/:id/guests", addBookingGuest);
router.delete("/:id/guests/:bookingGuestId", removeBookingGuest);
router.patch("/:id/primary-guest", changePrimaryGuest);
router.patch("/:id/confirm", confirmBooking);
router.patch("/:id/cancel", cancelBooking);
router.patch("/:id/no-show", markBookingNoShow);
router.patch("/:id/check-in", checkInBooking);
router.patch("/:id/check-out", checkOutBooking);
export default router;
