
import pool from "../config/database.js";
import bcrypt from "bcrypt";
import { z } from "zod";
import generateToken from "../utils/generateToken.js";

const loginSchema = z.object({
    username: z.string().trim().min(1),
    password: z.string().min(1)
});

export const login = async (req, res) => {
    try {
        const validation = loginSchema.safeParse(req.body);

        if (!validation.success) {
            return res.status(400).json({
                success: false,
                message: "Username and password are required"
            });
        }

        const { username, password } = validation.data;

        const [users] = await pool.execute(
            `SELECT
                u.id,
                u.full_name,
                u.username,
                u.email,
                u.mobile,
                u.password_hash,
                u.is_active,
                r.role_name
             FROM users u
             INNER JOIN roles r ON r.id = u.role_id
             WHERE u.username = ?
             LIMIT 1`,
            [username]
        );

        if (!users.length) {
            return res.status(401).json({
                success: false,
                message: "Invalid username or password"
            });
        }

        const user = users[0];

        if (!user.is_active) {
            return res.status(403).json({
                success: false,
                message: "Your account is inactive"
            });
        }

        const isMatch = await bcrypt.compare(
            password,
            user.password_hash
        );

        if (!isMatch) {
            return res.status(401).json({
                success: false,
                message: "Invalid username or password"
            });
        }

        await pool.execute(
            "UPDATE users SET last_login = NOW() WHERE id = ?",
            [user.id]
        );

        const token = generateToken(user);

        delete user.password_hash;

        return res.status(200).json({
            success: true,
            message: "Login successful",
            token,
            user
        });

    } catch (error) {
        console.error("Login error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Login failed"
        });
    }
};

export const getMe = async (req, res) => {
    return res.status(200).json({
        success: true,
        data: req.user
    });
};
