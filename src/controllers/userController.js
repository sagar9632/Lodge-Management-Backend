
import pool from "../config/database.js";
import bcrypt from "bcrypt";
import { z } from "zod";

const createUserSchema = z.object({
    full_name: z.string().trim().min(2).max(150),
    username: z.string().trim().min(3).max(100),
    email: z.string().email().nullable().optional(),
    mobile: z.string().max(20).nullable().optional(),
    role_id: z.coerce.number().int().positive(),
    password: z.string().min(12).max(72)
});

const updateUserSchema = z.object({
    full_name: z.string().trim().min(2).max(150).optional(),
    email: z.string().email().nullable().optional(),
    mobile: z.string().max(20).nullable().optional(),
    role_id: z.coerce.number().int().positive().optional()
}).refine(data => Object.keys(data).length > 0, {
    message: "At least one field is required"
});

const handleDuplicate = (res, error) => {
    if (error.code === "ER_DUP_ENTRY") {
        return res.status(409).json({
            success: false,
            message: "Username or email already exists"
        });
    }

    console.error(error.message);

    return res.status(500).json({
        success: false,
        message: "Something went wrong"
    });
};

// CREATE USER
export const createUser = async (req, res) => {
    try {
        const validation = createUserSchema.safeParse(req.body);

        if (!validation.success) {
            return res.status(400).json({
                success: false,
                message: "Invalid user details",
                errors: validation.error.issues
            });
        }

        const data = validation.data;

        const [roles] = await pool.execute(
            "SELECT id FROM roles WHERE id = ?",
            [data.role_id]
        );

        if (!roles.length) {
            return res.status(400).json({
                success: false,
                message: "Invalid role"
            });
        }

        const passwordHash = await bcrypt.hash(data.password, 12);

        const [result] = await pool.execute(
            `INSERT INTO users
            (role_id, full_name, username, email, mobile, password_hash)
            VALUES (?, ?, ?, ?, ?, ?)`,
            [
                data.role_id,
                data.full_name,
                data.username,
                data.email || null,
                data.mobile || null,
                passwordHash
            ]
        );

        return res.status(201).json({
            success: true,
            message: "User created successfully",
            user_id: result.insertId
        });

    } catch (error) {
        return handleDuplicate(res, error);
    }
};

// GET ALL USERS
export const getUsers = async (req, res) => {
    try {
        const [users] = await pool.execute(
            `SELECT
                u.id,
                u.full_name,
                u.username,
                u.email,
                u.mobile,
                u.is_active,
                u.last_login,
                u.created_at,
                r.role_name,
                r.id AS role_id
             FROM users u
             INNER JOIN roles r ON r.id = u.role_id
             ORDER BY u.id DESC`
        );

        return res.status(200).json({
            success: true,
            count: users.length,
            data: users
        });

    } catch (error) {
        console.error("Get users error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch users"
        });
    }
};

// UPDATE USER
export const updateUser = async (req, res) => {
    try {
        const validation = updateUserSchema.safeParse(req.body);

        if (!validation.success) {
            return res.status(400).json({
                success: false,
                message: "Invalid update details",
                errors: validation.error.issues
            });
        }

        const data = validation.data;
        const userId = Number(req.params.id);

        if (!Number.isSafeInteger(userId) || userId <= 0) {
            return res.status(400).json({
                success: false,
                message: "Invalid user ID"
            });
        }

        const [existing] = await pool.execute(
            "SELECT id FROM users WHERE id = ?",
            [userId]
        );

        if (!existing.length) {
            return res.status(404).json({
                success: false,
                message: "User not found"
            });
        }

        if (data.role_id !== undefined) {
            const [roles] = await pool.execute(
                "SELECT id FROM roles WHERE id = ?",
                [data.role_id]
            );

            if (!roles.length) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid role"
                });
            }
        }

        const fields = [];
        const values = [];

        for (const key of ["full_name", "email", "mobile", "role_id"]) {
            if (data[key] !== undefined) {
                fields.push(`${key} = ?`);
                values.push(data[key] || null);
            }
        }

        values.push(userId);

        await pool.execute(
            `UPDATE users SET ${fields.join(", ")} WHERE id = ?`,
            values
        );

        return res.status(200).json({
            success: true,
            message: "User updated successfully"
        });

    } catch (error) {
        return handleDuplicate(res, error);
    }
};

// ACTIVATE / DEACTIVATE USER
export const updateUserStatus = async (req, res) => {
    try {
        const userId = Number(req.params.id);
        const schema = z.object({
            is_active: z.boolean()
        });

        const validation = schema.safeParse(req.body);

        if (
            !Number.isSafeInteger(userId) ||
            userId <= 0 ||
            !validation.success
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid user ID or status"
            });
        }

        if (userId === req.user.id && !validation.data.is_active) {
            return res.status(400).json({
                success: false,
                message: "You cannot deactivate your own account"
            });
        }

        const [result] = await pool.execute(
            "UPDATE users SET is_active = ? WHERE id = ?",
            [validation.data.is_active ? 1 : 0, userId]
        );

        if (!result.affectedRows) {
            return res.status(404).json({
                success: false,
                message: "User not found"
            });
        }

        return res.status(200).json({
            success: true,
            message: "User status updated successfully"
        });

    } catch (error) {
        console.error("Update user status:", error.message);

        return res.status(500).json({
            success: false,
            message: "Failed to update user status"
        });
    }
};

// CHANGE OWN PASSWORD
export const changePassword = async (req, res) => {
    try {
        const schema = z.object({
            current_password: z.string().min(1),
            new_password: z.string().min(12).max(72)
        });

        const validation = schema.safeParse(req.body);

        if (!validation.success) {
            return res.status(400).json({
                success: false,
                message: "Invalid password details",
                errors: validation.error.issues
            });
        }

        const { current_password, new_password } = validation.data;

        const [users] = await pool.execute(
            "SELECT password_hash FROM users WHERE id = ?",
            [req.user.id]
        );

        if (!users.length) {
            return res.status(404).json({
                success: false,
                message: "User not found"
            });
        }

        const isMatch = await bcrypt.compare(
            current_password,
            users[0].password_hash
        );

        if (!isMatch) {
            return res.status(400).json({
                success: false,
                message: "Current password is incorrect"
            });
        }

        const isSame = await bcrypt.compare(
            new_password,
            users[0].password_hash
        );

        if (isSame) {
            return res.status(400).json({
                success: false,
                message: "New password must be different"
            });
        }

        const passwordHash = await bcrypt.hash(new_password, 12);

        await pool.execute(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            [passwordHash, req.user.id]
        );

        return res.status(200).json({
            success: true,
            message: "Password changed successfully. Please log in again."
        });

    } catch (error) {
        console.error("Change password error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Failed to change password"
        });
    }
};
