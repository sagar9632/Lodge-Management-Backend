
import dotenv from "dotenv";
dotenv.config();

import pool from "./config/database.js";
import bcrypt from "bcrypt";

const seedAdmin = async () => {
    try {
        const {
            ADMIN_NAME,
            ADMIN_USERNAME,
            ADMIN_EMAIL,
            ADMIN_PASSWORD
        } = process.env;

        if (
            !ADMIN_NAME ||
            !ADMIN_USERNAME ||
            !ADMIN_EMAIL ||
            !ADMIN_PASSWORD ||
            ADMIN_PASSWORD.length < 12
        ) {
            throw new Error(
                "Provide all ADMIN variables and a password of at least 12 characters"
            );
        }

        const [roles] = await pool.execute(
            "SELECT id FROM roles WHERE role_name = 'ADMIN' LIMIT 1"
        );

        if (!roles.length) {
            throw new Error("ADMIN role not found. Run Phase 2 SQL first.");
        }

        const [existing] = await pool.execute(
            "SELECT id FROM users WHERE username = ? OR email = ?",
            [ADMIN_USERNAME, ADMIN_EMAIL]
        );

        if (existing.length) {
            console.log("Admin username or email already exists.");
            return;
        }

        const passwordHash = await bcrypt.hash(
            ADMIN_PASSWORD,
            12
        );

        await pool.execute(
            `INSERT INTO users
            (role_id, full_name, username, email, password_hash)
            VALUES (?, ?, ?, ?, ?)`,
            [
                roles[0].id,
                ADMIN_NAME,
                ADMIN_USERNAME,
                ADMIN_EMAIL,
                passwordHash
            ]
        );

        console.log("Admin account created successfully.");

    } catch (error) {
        console.error("Admin seed error:", error.message);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
};

seedAdmin();
