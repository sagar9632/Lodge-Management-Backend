
import express from "express";

import {
    getTariffs,
    getTariffById,
    createTariff,
    updateTariff,
    updateTariffStatus
} from "../controllers/tariffController.js";

import protect from "../middleware/authMiddleware.js";

const router = express.Router();

router.use(protect);

router.get("/", getTariffs);
router.get("/:id", getTariffById);
router.post("/", createTariff);
router.put("/:id", updateTariff);
router.patch("/:id/status", updateTariffStatus);

export default router;
