
import pool from "../config/database.js";
import { z } from "zod";

const roomSchema = z.object({
    room_type_id: z.coerce.number().int().positive(),
    room_number: z.string().trim().min(1).max(30),
    floor_number: z.string().trim().max(30).nullable().optional(),
    operational_status: z.enum([
        "CLEAN",
        "DIRTY",
        "MAINTENANCE",
        "INACTIVE"
    ]).default("CLEAN"),
    notes: z.string().trim().max(5000).nullable().optional()
});

const statusSchema = z.object({
    operational_status: z.enum([
        "CLEAN",
        "DIRTY",
        "MAINTENANCE",
        "INACTIVE"
    ])
});

const getId = (value) => {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
};

// Check whether a room type exists and is active
const isActiveRoomType = async (roomTypeId) => {
    const [rows] = await pool.execute(
        `SELECT id
         FROM room_types
         WHERE id = ? AND is_active = 1
         LIMIT 1`,
        [roomTypeId]
    );

    return rows.length > 0;
};

// GET all rooms with room type and current occupancy
export const getRooms = async (req, res) => {
    try {
        const { status, room_type_id, search } = req.query;

        let sql = `
            SELECT
                r.id,
                r.room_type_id,
                rt.type_name,
                r.room_number,
                r.floor_number,
                r.operational_status,
                r.notes,
                r.created_at,
                r.updated_at,
                CASE
                    WHEN EXISTS (
                        SELECT 1
                        FROM booking_rooms br
                        INNER JOIN bookings b ON b.id = br.booking_id
                        WHERE br.room_id = r.id
                          AND br.room_booking_status = 'CHECKED_IN'
                          AND b.booking_status = 'CHECKED_IN'
                    )
                    THEN 1
                    ELSE 0
                END AS is_occupied
            FROM rooms r
            INNER JOIN room_types rt ON rt.id = r.room_type_id
            WHERE 1 = 1
        `;

        const params = [];

        if (status) {
            const validStatuses = [
                "CLEAN",
                "DIRTY",
                "MAINTENANCE",
                "INACTIVE"
            ];

            if (!validStatuses.includes(status)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid room status"
                });
            }

            sql += " AND r.operational_status = ?";
            params.push(status);
        }

        if (room_type_id !== undefined) {
            const typeId = getId(room_type_id);

            if (!typeId) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid room type ID"
                });
            }

            sql += " AND r.room_type_id = ?";
            params.push(typeId);
        }

        if (search && search.trim()) {
            sql += " AND (r.room_number LIKE ? OR rt.type_name LIKE ?)";
            const searchValue = `%${search.trim()}%`;
            params.push(searchValue, searchValue);
        }

        sql += " ORDER BY r.floor_number, r.room_number";

        const [rooms] = await pool.execute(sql, params);

        return res.status(200).json({
            success: true,
            count: rooms.length,
            data: rooms
        });

    } catch (error) {
        console.error("Get rooms error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch rooms"
        });
    }
};

// GET room by ID
export const getRoomById = async (req, res) => {
    try {
        const id = getId(req.params.id);

        if (!id) {
            return res.status(400).json({
                success: false,
                message: "Invalid room ID"
            });
        }

        const [rooms] = await pool.execute(
            `SELECT
                r.*,
                rt.type_name,
                rt.max_adults,
                rt.max_children,
                rt.amenities,
                CASE
                    WHEN EXISTS (
                        SELECT 1
                        FROM booking_rooms br
                        INNER JOIN bookings b ON b.id = br.booking_id
                        WHERE br.room_id = r.id
                          AND br.room_booking_status = 'CHECKED_IN'
                          AND b.booking_status = 'CHECKED_IN'
                    )
                    THEN 1
                    ELSE 0
                END AS is_occupied
             FROM rooms r
             INNER JOIN room_types rt ON rt.id = r.room_type_id
             WHERE r.id = ?
             LIMIT 1`,
            [id]
        );

        if (!rooms.length) {
            return res.status(404).json({
                success: false,
                message: "Room not found"
            });
        }

        return res.status(200).json({
            success: true,
            data: rooms[0]
        });

    } catch (error) {
        console.error("Get room error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch room"
        });
    }
};

// CREATE room
export const createRoom = async (req, res) => {
    try {
        const validation = roomSchema.safeParse(req.body);

        if (!validation.success) {
            return res.status(400).json({
                success: false,
                message: "Validation failed",
                errors: validation.error.issues
            });
        }

        const data = validation.data;

        if (!(await isActiveRoomType(data.room_type_id))) {
            return res.status(400).json({
                success: false,
                message: "Selected room type does not exist or is inactive"
            });
        }

        // New rooms cannot be created as occupied.
        const [result] = await pool.execute(
            `INSERT INTO rooms
                (room_type_id, room_number, floor_number,
                 operational_status, notes)
             VALUES (?, ?, ?, ?, ?)`,
            [
                data.room_type_id,
                data.room_number,
                data.floor_number || null,
                data.operational_status,
                data.notes || null
            ]
        );

        return res.status(201).json({
            success: true,
            message: "Room created successfully",
            data: {
                id: result.insertId,
                ...data,
                is_occupied: 0
            }
        });

    } catch (error) {
        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "Room number already exists"
            });
        }

        console.error("Create room error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Failed to create room"
        });
    }
};

// UPDATE room details
export const updateRoom = async (req, res) => {
    try {
        const id = getId(req.params.id);

        if (!id) {
            return res.status(400).json({
                success: false,
                message: "Invalid room ID"
            });
        }

        const validation = roomSchema.safeParse(req.body);

        if (!validation.success) {
            return res.status(400).json({
                success: false,
                message: "Validation failed",
                errors: validation.error.issues
            });
        }

        const data = validation.data;

        if (!(await isActiveRoomType(data.room_type_id))) {
            return res.status(400).json({
                success: false,
                message: "Selected room type does not exist or is inactive"
            });
        }

        // Do not change the room to an unavailable state while occupied.
        const [activeStay] = await pool.execute(
            `SELECT br.id
             FROM booking_rooms br
             INNER JOIN bookings b ON b.id = br.booking_id
             WHERE br.room_id = ?
               AND br.room_booking_status = 'CHECKED_IN'
               AND b.booking_status = 'CHECKED_IN'
             LIMIT 1`,
            [id]
        );

        if (
            activeStay.length &&
            ["MAINTENANCE", "INACTIVE"].includes(data.operational_status)
        ) {
            return res.status(409).json({
                success: false,
                message: "Cannot set an occupied room to maintenance or inactive"
            });
        }

        const [result] = await pool.execute(
            `UPDATE rooms
             SET
                room_type_id = ?,
                room_number = ?,
                floor_number = ?,
                operational_status = ?,
                notes = ?
             WHERE id = ?`,
            [
                data.room_type_id,
                data.room_number,
                data.floor_number || null,
                data.operational_status,
                data.notes || null,
                id
            ]
        );

        if (result.affectedRows === 0) {
            const [existing] = await pool.execute(
                "SELECT id FROM rooms WHERE id = ?",
                [id]
            );

            if (!existing.length) {
                return res.status(404).json({
                    success: false,
                    message: "Room not found"
                });
            }
        }

        return res.status(200).json({
            success: true,
            message: "Room updated successfully"
        });

    } catch (error) {
        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "Room number already exists"
            });
        }

        console.error("Update room error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Failed to update room"
        });
    }
};

// UPDATE operational status
export const updateRoomStatus = async (req, res) => {
    try {
        const id = getId(req.params.id);

        if (!id) {
            return res.status(400).json({
                success: false,
                message: "Invalid room ID"
            });
        }

        const validation = statusSchema.safeParse(req.body);

        if (!validation.success) {
            return res.status(400).json({
                success: false,
                message: "Invalid operational status",
                errors: validation.error.issues
            });
        }

        const { operational_status } = validation.data;

        const [rooms] = await pool.execute(
            "SELECT id FROM rooms WHERE id = ?",
            [id]
        );

        if (!rooms.length) {
            return res.status(404).json({
                success: false,
                message: "Room not found"
            });
        }

        const [activeStay] = await pool.execute(
            `SELECT br.id
             FROM booking_rooms br
             INNER JOIN bookings b ON b.id = br.booking_id
             WHERE br.room_id = ?
               AND br.room_booking_status = 'CHECKED_IN'
               AND b.booking_status = 'CHECKED_IN'
             LIMIT 1`,
            [id]
        );

        if (
            activeStay.length &&
            ["MAINTENANCE", "INACTIVE"].includes(operational_status)
        ) {
            return res.status(409).json({
                success: false,
                message: "Cannot change an occupied room to maintenance or inactive"
            });
        }

        await pool.execute(
            `UPDATE rooms
             SET operational_status = ?
             WHERE id = ?`,
            [operational_status, id]
        );

        return res.status(200).json({
            success: true,
            message: "Room status updated successfully"
        });

    } catch (error) {
        console.error("Update room status error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Failed to update room status"
        });
    }
};
