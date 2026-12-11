
import pool from "../config/database.js";
import { z } from "zod";

const roomTypeSchema = z.object({
    type_name: z.string().trim().min(2).max(100),
    description: z.string().trim().max(5000).nullable().optional(),
    max_adults: z.coerce.number().int().min(1).max(100).default(2),
    max_children: z.coerce.number().int().min(0).max(100).default(0),
    amenities: z.string().trim().max(5000).nullable().optional()
});

const getId = (value) => {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
};

// GET all room types
export const getRoomTypes = async (req, res) => {
    try {
        const { active } = req.query;

        let sql = `
            SELECT
                id,
                type_name,
                description,
                max_adults,
                max_children,
                amenities,
                is_active,
                created_at
            FROM room_types
        `;

        const params = [];

        if (active === "true") {
            sql += " WHERE is_active = 1";
        } else if (active === "false") {
            sql += " WHERE is_active = 0";
        }

        sql += " ORDER BY id DESC";

        const [roomTypes] = await pool.execute(sql, params);

        return res.status(200).json({
            success: true,
            count: roomTypes.length,
            data: roomTypes
        });

    } catch (error) {
        console.error("Get room types error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch room types"
        });
    }
};

// GET room type by ID
export const getRoomTypeById = async (req, res) => {
    try {
        const id = getId(req.params.id);

        if (!id) {
            return res.status(400).json({
                success: false,
                message: "Invalid room type ID"
            });
        }

        const [rows] = await pool.execute(
            `SELECT * FROM room_types WHERE id = ? LIMIT 1`,
            [id]
        );

        if (!rows.length) {
            return res.status(404).json({
                success: false,
                message: "Room type not found"
            });
        }

        return res.status(200).json({
            success: true,
            data: rows[0]
        });

    } catch (error) {
        console.error("Get room type error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch room type"
        });
    }
};

// CREATE room type
export const createRoomType = async (req, res) => {
    try {
        const validation = roomTypeSchema.safeParse(req.body);

        if (!validation.success) {
            return res.status(400).json({
                success: false,
                message: "Validation failed",
                errors: validation.error.issues
            });
        }

        const data = validation.data;

        const [result] = await pool.execute(
            `INSERT INTO room_types
            (
                type_name,
                description,
                max_adults,
                max_children,
                amenities
            )
            VALUES (?, ?, ?, ?, ?)`,
            [
                data.type_name,
                data.description || null,
                data.max_adults,
                data.max_children,
                data.amenities || null
            ]
        );

        return res.status(201).json({
            success: true,
            message: "Room type created successfully",
            data: {
                id: result.insertId,
                ...data,
                is_active: 1
            }
        });

    } catch (error) {
        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "Room type name already exists"
            });
        }

        console.error("Create room type error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Failed to create room type"
        });
    }
};

// UPDATE room type
export const updateRoomType = async (req, res) => {
    try {
        const id = getId(req.params.id);

        if (!id) {
            return res.status(400).json({
                success: false,
                message: "Invalid room type ID"
            });
        }

        const validation = roomTypeSchema.safeParse(req.body);

        if (!validation.success) {
            return res.status(400).json({
                success: false,
                message: "Validation failed",
                errors: validation.error.issues
            });
        }

        const data = validation.data;

        const [result] = await pool.execute(
            `UPDATE room_types
             SET
                type_name = ?,
                description = ?,
                max_adults = ?,
                max_children = ?,
                amenities = ?
             WHERE id = ?`,
            [
                data.type_name,
                data.description || null,
                data.max_adults,
                data.max_children,
                data.amenities || null,
                id
            ]
        );

        if (result.affectedRows === 0) {
            const [existing] = await pool.execute(
                "SELECT id FROM room_types WHERE id = ?",
                [id]
            );

            if (!existing.length) {
                return res.status(404).json({
                    success: false,
                    message: "Room type not found"
                });
            }
        }

        return res.status(200).json({
            success: true,
            message: "Room type updated successfully"
        });

    } catch (error) {
        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "Room type name already exists"
            });
        }

        console.error("Update room type error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Failed to update room type"
        });
    }
};

// ACTIVATE / DEACTIVATE room type
export const updateRoomTypeStatus = async (req, res) => {
    try {
        const id = getId(req.params.id);

        if (!id) {
            return res.status(400).json({
                success: false,
                message: "Invalid room type ID"
            });
        }

        const statusSchema = z.object({
            is_active: z.boolean()
        });

        const validation = statusSchema.safeParse(req.body);

        if (!validation.success) {
            return res.status(400).json({
                success: false,
                message: "is_active must be true or false"
            });
        }

        const [result] = await pool.execute(
            `UPDATE room_types
             SET is_active = ?
             WHERE id = ?`,
            [validation.data.is_active ? 1 : 0, id]
        );

        if (result.affectedRows === 0) {
            const [existing] = await pool.execute(
                "SELECT id FROM room_types WHERE id = ?",
                [id]
            );

            if (!existing.length) {
                return res.status(404).json({
                    success: false,
                    message: "Room type not found"
                });
            }
        }

        return res.status(200).json({
            success: true,
            message: `Room type ${validation.data.is_active ? "activated" : "deactivated"} successfully`
        });

    } catch (error) {
        console.error("Room type status error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Failed to update room type status"
        });
    }
};
