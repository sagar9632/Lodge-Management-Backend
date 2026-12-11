
import express from "express";
import pool from "../config/database.js";

const router = express.Router();

router.get("/", async (req, res) => {
    try {
        await pool.query("SELECT 1");

        res.status(200).json({
            success: true,
            message: "Lodge Management API is running",
            database: "Connected"
        });
    } catch (error) {
        console.error("Database health check failed:", error.message);

        res.status(503).json({
            success: false,
            message: "Database connection failed",
            database: "Disconnected"
        });
    }
});

export default router;
