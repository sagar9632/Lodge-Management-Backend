import express from "express";

import {
    getGuests,
    getGuestById,
    createGuest,
    updateGuest,
    deleteGuest
} from "../controllers/guestController.js";

import protect from "../middleware/authMiddleware.js";

const router = express.Router();

router.use(protect);

router.get("/", getGuests);
router.get("/:id", getGuestById);
router.post("/", createGuest);
router.put("/:id", updateGuest);
router.delete("/:id", deleteGuest);

export default router;