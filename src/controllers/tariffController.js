
import pool from "../config/database.js";
import { z } from "zod";

const isValidDate = (value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

    const date = new Date(`${value}T00:00:00.000Z`);

    return !Number.isNaN(date.getTime()) &&
        date.toISOString().slice(0, 10) === value;
};

const tariffSchema = z.object({
    room_type_id: z.coerce.number().int().positive(),
    tariff_name: z.string().trim().min(2).max(100),
    hourly_rate: z.coerce.number().min(0).max(9999999999.99),
    daily_rate: z.coerce.number().min(0).max(9999999999.99),
    minimum_hours: z.coerce.number().int().min(1).max(720).nullable().optional(),
    extra_hour_rate: z.coerce.number().min(0).max(9999999999.99).nullable().optional(),
    grace_period_minutes: z.coerce.number().int().min(0).max(1440).nullable().optional(),
    effective_from: z.string().refine(isValidDate, "Invalid effective_from date"),
    effective_to: z.string()
        .nullable()
        .optional()
        .refine(
            (value) => value == null || isValidDate(value),
            "Invalid effective_to date"
        )
}).refine(
    (data) => data.hourly_rate > 0 || data.daily_rate > 0,
    {
        message: "At least one of hourly_rate or daily_rate must be greater than zero",
        path: ["hourly_rate"]
    }
).refine(
    (data) => !data.effective_to || data.effective_to >= data.effective_from,
    {
        message: "effective_to cannot be earlier than effective_from",
        path: ["effective_to"]
    }
);

const getId = (value) => {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
};

const checkActiveRoomType = async (roomTypeId) => {
    const [rows] = await pool.execute(
        `SELECT id
         FROM room_types
         WHERE id = ? AND is_active = 1
         LIMIT 1`,
        [roomTypeId]
    );

    return rows.length > 0;
};

// GET all tariffs
export const getTariffs = async (req, res) => {
    try {
        const { room_type_id, active, effective_on, search } = req.query;

        let sql = `
            SELECT
                t.id,
                t.room_type_id,
                rt.type_name,
                t.tariff_name,
                t.hourly_rate,
                t.daily_rate,
                t.minimum_hours,
                t.extra_hour_rate,
                t.grace_period_minutes,
                t.effective_from,
                t.effective_to,
                t.is_active,
                t.created_at
            FROM tariffs t
            INNER JOIN room_types rt ON rt.id = t.room_type_id
            WHERE 1 = 1
        `;

        const params = [];

        if (room_type_id !== undefined) {
            const roomTypeId = getId(room_type_id);

            if (!roomTypeId) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid room type ID"
                });
            }

            sql += " AND t.room_type_id = ?";
            params.push(roomTypeId);
        }

        if (active !== undefined) {
            if (!["true", "false"].includes(active)) {
                return res.status(400).json({
                    success: false,
                    message: "active must be true or false"
                });
            }

            sql += " AND t.is_active = ?";
            params.push(active === "true" ? 1 : 0);
        }

        if (effective_on !== undefined) {
            if (!isValidDate(effective_on)) {
                return res.status(400).json({
                    success: false,
                    message: "effective_on must be a valid YYYY-MM-DD date"
                });
            }

            sql += `
                AND t.effective_from <= ?
                AND (t.effective_to IS NULL OR t.effective_to >= ?)
            `;
            params.push(effective_on, effective_on);
        }

        if (search && search.trim()) {
            sql += " AND (t.tariff_name LIKE ? OR rt.type_name LIKE ?)";
            const value = `%${search.trim()}%`;
            params.push(value, value);
        }

        sql += " ORDER BY t.effective_from DESC, t.id DESC";

        const [rows] = await pool.execute(sql, params);

        return res.status(200).json({
            success: true,
            count: rows.length,
            data: rows
        });

    } catch (error) {
        console.error("Get tariffs error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch tariffs"
        });
    }
};

// GET tariff by ID
export const getTariffById = async (req, res) => {
    try {
        const id = getId(req.params.id);

        if (!id) {
            return res.status(400).json({
                success: false,
                message: "Invalid tariff ID"
            });
        }

        const [rows] = await pool.execute(
            `SELECT
                t.*,
                rt.type_name
             FROM tariffs t
             INNER JOIN room_types rt ON rt.id = t.room_type_id
             WHERE t.id = ?
             LIMIT 1`,
            [id]
        );

        if (!rows.length) {
            return res.status(404).json({
                success: false,
                message: "Tariff not found"
            });
        }

        return res.status(200).json({
            success: true,
            data: rows[0]
        });

    } catch (error) {
        console.error("Get tariff error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch tariff"
        });
    }
};

// CREATE tariff
export const createTariff = async (req, res) => {
    try {
        const validation = tariffSchema.safeParse(req.body);

        if (!validation.success) {
            return res.status(400).json({
                success: false,
                message: "Validation failed",
                errors: validation.error.issues
            });
        }

        const data = validation.data;

        if (!(await checkActiveRoomType(data.room_type_id))) {
            return res.status(400).json({
                success: false,
                message: "Room type does not exist or is inactive"
            });
        }

        const [result] = await pool.execute(
            `INSERT INTO tariffs (
                room_type_id,
                tariff_name,
                hourly_rate,
                daily_rate,
                minimum_hours,
                extra_hour_rate,
                grace_period_minutes,
                effective_from,
                effective_to
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                data.room_type_id,
                data.tariff_name,
                data.hourly_rate,
                data.daily_rate,
                data.minimum_hours ?? 1,
                data.extra_hour_rate ?? 0,
                data.grace_period_minutes ?? 0,
                data.effective_from,
                data.effective_to ?? null
            ]
        );

        return res.status(201).json({
            success: true,
            message: "Tariff created successfully",
            data: {
                id: result.insertId,
                ...data,
                minimum_hours: data.minimum_hours ?? 1,
                extra_hour_rate: data.extra_hour_rate ?? 0,
                grace_period_minutes: data.grace_period_minutes ?? 0,
                effective_to: data.effective_to ?? null,
                is_active: 1
            }
        });

    } catch (error) {
        console.error("Create tariff error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Failed to create tariff"
        });
    }
};

// UPDATE tariff
export const updateTariff = async (req, res) => {
    try {
        const id = getId(req.params.id);

        if (!id) {
            return res.status(400).json({
                success: false,
                message: "Invalid tariff ID"
            });
        }

        const validation = tariffSchema.safeParse(req.body);

        if (!validation.success) {
            return res.status(400).json({
                success: false,
                message: "Validation failed",
                errors: validation.error.issues
            });
        }

        const data = validation.data;

        const [existing] = await pool.execute(
            "SELECT id FROM tariffs WHERE id = ?",
            [id]
        );

        if (!existing.length) {
            return res.status(404).json({
                success: false,
                message: "Tariff not found"
            });
        }

        if (!(await checkActiveRoomType(data.room_type_id))) {
            return res.status(400).json({
                success: false,
                message: "Room type does not exist or is inactive"
            });
        }

        await pool.execute(
            `UPDATE tariffs SET
                room_type_id = ?,
                tariff_name = ?,
                hourly_rate = ?,
                daily_rate = ?,
                minimum_hours = ?,
                extra_hour_rate = ?,
                grace_period_minutes = ?,
                effective_from = ?,
                effective_to = ?
             WHERE id = ?`,
            [
                data.room_type_id,
                data.tariff_name,
                data.hourly_rate,
                data.daily_rate,
                data.minimum_hours ?? 1,
                data.extra_hour_rate ?? 0,
                data.grace_period_minutes ?? 0,
                data.effective_from,
                data.effective_to ?? null,
                id
            ]
        );

        return res.status(200).json({
            success: true,
            message: "Tariff updated successfully"
        });

    } catch (error) {
        console.error("Update tariff error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Failed to update tariff"
        });
    }
};

// ACTIVATE / DEACTIVATE tariff
export const updateTariffStatus = async (req, res) => {
    try {
        const id = getId(req.params.id);

        if (!id) {
            return res.status(400).json({
                success: false,
                message: "Invalid tariff ID"
            });
        }

        const validation = z.object({
            is_active: z.boolean()
        }).safeParse(req.body);

        if (!validation.success) {
            return res.status(400).json({
                success: false,
                message: "is_active must be true or false"
            });
        }

        const [rows] = await pool.execute(
            "SELECT id FROM tariffs WHERE id = ?",
            [id]
        );

        if (!rows.length) {
            return res.status(404).json({
                success: false,
                message: "Tariff not found"
            });
        }

        await pool.execute(
            "UPDATE tariffs SET is_active = ? WHERE id = ?",
            [validation.data.is_active ? 1 : 0, id]
        );

        return res.status(200).json({
            success: true,
            message: `Tariff ${validation.data.is_active ? "activated" : "deactivated"} successfully`
        });

    } catch (error) {
        console.error("Tariff status error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Failed to update tariff status"
        });
    }
};
