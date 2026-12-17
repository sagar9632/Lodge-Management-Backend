
import pool from "../config/database.js";
import { randomBytes } from "crypto";

const generateGuestCode = () => {
    return `GST-${Date.now()}-${randomBytes(3).toString("hex").toUpperCase()}`;
};

// GET ALL GUESTS
export const getGuests = async (req, res) => {
    try {
        const { search } = req.query;

        let sql = `
            SELECT
                id,
                guest_code,
                full_name,
                mobile,
                email,
                address,
                city,
                state,
                country,
                id_type,
                id_number,
                notes,
                created_at,
                updated_at
            FROM guests
        `;

        const params = [];

        if (search && search.trim()) {
            sql += `
                WHERE
                    full_name LIKE ?
                    OR mobile LIKE ?
                    OR guest_code LIKE ?
                    OR email LIKE ?
            `;

            const keyword = `%${search.trim()}%`;
            params.push(keyword, keyword, keyword, keyword);
        }

        sql += " ORDER BY id DESC";

        const [guests] = await pool.query(sql, params);

        return res.status(200).json({
            success: true,
            data: guests
        });
    } catch (error) {
        console.error("Get guests error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch guests."
        });
    }
};

// GET GUEST BY ID
export const getGuestById = async (req, res) => {
    try {
        const { id } = req.params;

        if (!/^\d+$/.test(id) || Number(id) <= 0) {
            return res.status(400).json({
                success: false,
                message: "Invalid guest ID."
            });
        }

        const [guests] = await pool.query(
            "SELECT * FROM guests WHERE id = ?",
            [id]
        );

        if (!guests.length) {
            return res.status(404).json({
                success: false,
                message: "Guest not found."
            });
        }

        return res.status(200).json({
            success: true,
            data: guests[0]
        });
    } catch (error) {
        console.error("Get guest error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch guest."
        });
    }
};

// CREATE GUEST
export const createGuest = async (req, res) => {
    try {
        const {
            full_name,
            mobile,
            email,
            address,
            city,
            state,
            country,
            id_type,
            id_number,
            notes
        } = req.body;

        if (!full_name?.trim() || !mobile?.trim()) {
            return res.status(400).json({
                success: false,
                message: "Full name and mobile are required."
            });
        }

        const guestCode = generateGuestCode();

        const [result] = await pool.query(
            `INSERT INTO guests (
                guest_code,
                full_name,
                mobile,
                email,
                address,
                city,
                state,
                country,
                id_type,
                id_number,
                notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                guestCode,
                full_name.trim(),
                mobile.trim(),
                email?.trim() || null,
                address?.trim() || null,
                city?.trim() || null,
                state?.trim() || null,
                country?.trim() || "India",
                id_type?.trim() || null,
                id_number?.trim() || null,
                notes?.trim() || null
            ]
        );

        const [guests] = await pool.query(
            "SELECT * FROM guests WHERE id = ?",
            [result.insertId]
        );

        return res.status(201).json({
            success: true,
            message: "Guest created successfully.",
            data: guests[0]
        });
    } catch (error) {
        console.error("Create guest error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to create guest."
        });
    }
};

// UPDATE GUEST
export const updateGuest = async (req, res) => {
    try {
        const { id } = req.params;

        if (!/^\d+$/.test(id) || Number(id) <= 0) {
            return res.status(400).json({
                success: false,
                message: "Invalid guest ID."
            });
        }

        const {
            full_name,
            mobile,
            email,
            address,
            city,
            state,
            country,
            id_type,
            id_number,
            notes
        } = req.body;

        if (!full_name?.trim() || !mobile?.trim()) {
            return res.status(400).json({
                success: false,
                message: "Full name and mobile are required."
            });
        }

        const [result] = await pool.query(
            `UPDATE guests SET
                full_name = ?,
                mobile = ?,
                email = ?,
                address = ?,
                city = ?,
                state = ?,
                country = ?,
                id_type = ?,
                id_number = ?,
                notes = ?
            WHERE id = ?`,
            [
                full_name.trim(),
                mobile.trim(),
                email?.trim() || null,
                address?.trim() || null,
                city?.trim() || null,
                state?.trim() || null,
                country?.trim() || "India",
                id_type?.trim() || null,
                id_number?.trim() || null,
                notes?.trim() || null,
                id
            ]
        );

        if (!result.affectedRows) {
            return res.status(404).json({
                success: false,
                message: "Guest not found."
            });
        }

        const [guests] = await pool.query(
            "SELECT * FROM guests WHERE id = ?",
            [id]
        );

        return res.status(200).json({
            success: true,
            message: "Guest updated successfully.",
            data: guests[0]
        });
    } catch (error) {
        console.error("Update guest error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to update guest."
        });
    }
};

// DELETE GUEST
export const deleteGuest = async (req, res) => {
    try {
        const { id } = req.params;

        if (!/^\d+$/.test(id) || Number(id) <= 0) {
            return res.status(400).json({
                success: false,
                message: "Invalid guest ID."
            });
        }

        const [result] = await pool.query(
            "DELETE FROM guests WHERE id = ?",
            [id]
        );

        if (!result.affectedRows) {
            return res.status(404).json({
                success: false,
                message: "Guest not found."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Guest deleted successfully."
        });
    } catch (error) {
        console.error("Delete guest error:", error);

        if (error.code === "ER_ROW_IS_REFERENCED_2" ||
            error.code === "ER_ROW_IS_REFERENCED") {
            return res.status(409).json({
                success: false,
                message: "This guest is linked to existing bookings and cannot be deleted."
            });
        }

        return res.status(500).json({
            success: false,
            message: "Failed to delete guest."
        });
    }
};
