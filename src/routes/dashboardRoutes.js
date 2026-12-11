import express from "express";

import {
    getDashboardSummary,
    getRecentBookings
} from "../controllers/dashboardController.js";

import protect from "../middleware/authMiddleware.js";

const router = express.Router();

router.use(protect);

router.get("/summary", getDashboardSummary);
router.get("/recent-bookings", getRecentBookings);

export default router;