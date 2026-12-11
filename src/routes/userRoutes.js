
import express from "express";

import protect from "../middleware/authMiddleware.js";
import authorize from "../middleware/roleMiddleware.js";

import {
    createUser,
    getUsers,
    updateUser,
    updateUserStatus,
    changePassword
} from "../controllers/userController.js";

const router = express.Router();

// Logged-in user
router.put("/change-password", protect, changePassword);

// ADMIN only
router.use(protect, authorize("ADMIN"));

router.post("/", createUser);
router.get("/", getUsers);
router.put("/:id", updateUser);
router.patch("/:id/status", updateUserStatus);

export default router;
