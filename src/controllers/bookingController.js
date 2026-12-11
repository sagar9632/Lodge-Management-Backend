
import { randomBytes } from "crypto";
import { z } from "zod";
import pool from "../config/database.js";

const bookingSchema = z.object({
    primary_guest_id: z.coerce.number().int().positive(),

    booking_source: z.enum([
        "WALK_IN",
        "PHONE",
        "WEBSITE",
        "AGENT",
        "OTHER"
    ]).default("WALK_IN"),

    expected_checkin: z.string().min(1),
    expected_checkout: z.string().min(1),

    adults: z.coerce.number().int().min(1).default(1),
    children: z.coerce.number().int().min(0).default(0),

    special_requests: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),

    additional_guest_ids: z.array(
        z.coerce.number().int().positive()
    ).default([]),

    rooms: z.array(
        z.object({
            room_id: z.coerce.number().int().positive(),
            tariff_id: z.coerce.number().int().positive(),
            billing_type: z.enum(["HOURLY", "DAILY"])
        })
    ).min(1)
}).superRefine((data, ctx) => {
    const roomIds = data.rooms.map((room) => room.room_id);

    if (new Set(roomIds).size !== roomIds.length) {
        ctx.addIssue({
            code: "custom",
            path: ["rooms"],
            message: "Duplicate room selection is not allowed."
        });
    }

    const guestIds = [
        data.primary_guest_id,
        ...data.additional_guest_ids
    ];

    if (new Set(guestIds).size !== guestIds.length) {
        ctx.addIssue({
            code: "custom",
            path: ["additional_guest_ids"],
            message: "A guest cannot be added more than once."
        });
    }

    const datePattern =
        /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?$/;

    if (!datePattern.test(data.expected_checkin)) {
        ctx.addIssue({
            code: "custom",
            path: ["expected_checkin"],
            message: "Invalid check-in date format."
        });
    }

    if (!datePattern.test(data.expected_checkout)) {
        ctx.addIssue({
            code: "custom",
            path: ["expected_checkout"],
            message: "Invalid check-out date format."
        });
    }

    const checkIn = Date.parse(
        data.expected_checkin.replace(" ", "T")
    );

    const checkOut = Date.parse(
        data.expected_checkout.replace(" ", "T")
    );

    if (
        Number.isNaN(checkIn) ||
        Number.isNaN(checkOut) ||
        checkOut <= checkIn
    ) {
        ctx.addIssue({
            code: "custom",
            path: ["expected_checkout"],
            message: "Check-out must be later than check-in."
        });
    }
});

const formatDateTime = (value) => {
    const formatted = value.replace("T", " ");
    return formatted.length === 16
        ? `${formatted}:00`
        : formatted;
};

const generateBookingNumber = () => {
    const date = new Date();
    const datePart = [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0")
    ].join("");

    return `BK-${datePart}-${randomBytes(4).toString("hex").toUpperCase()}`;
};

const throwHttpError = (message, statusCode = 400) => {
    const error = new Error(message);
    error.statusCode = statusCode;
    throw error;
};

// CREATE BOOKING
export const createBooking = async (req, res) => {
    let connection;

    try {
        const validation = bookingSchema.safeParse(req.body);

        if (!validation.success) {
            return res.status(400).json({
                success: false,
                message: "Validation failed.",
                errors: validation.error.flatten()
            });
        }

        const data = validation.data;

        if (!req.user?.id) {
            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });
        }

        const checkIn = formatDateTime(data.expected_checkin);
        const checkOut = formatDateTime(data.expected_checkout);

        connection = await pool.getConnection();
        await connection.beginTransaction();

        // 1. Verify all guests exist.
        const guestIds = [
            data.primary_guest_id,
            ...data.additional_guest_ids
        ];

        const [guestRows] = await connection.query(
            `SELECT id
             FROM guests
             WHERE id IN (?)
             FOR UPDATE`,
            [guestIds]
        );

        if (guestRows.length !== guestIds.length) {
            throwHttpError("One or more selected guests do not exist.", 404);
        }

        // 2. Lock rooms in a consistent order.
        const roomIds = data.rooms
            .map((room) => room.room_id)
            .sort((a, b) => a - b);

        const [roomRows] = await connection.query(
            `SELECT id, room_number, room_type_id, operational_status
             FROM rooms
             WHERE id IN (?)
             ORDER BY id
             FOR UPDATE`,
            [roomIds]
        );

        if (roomRows.length !== roomIds.length) {
            throwHttpError("One or more selected rooms do not exist.", 404);
        }

        const roomMap = new Map(
            roomRows.map((room) => [Number(room.id), room])
        );

        // 3. Validate every selected room and tariff.
        for (const selectedRoom of data.rooms) {
            const room = roomMap.get(selectedRoom.room_id);

            if (room.operational_status !== "CLEAN") {
                throwHttpError(
                    `Room ${room.room_number} is not clean and available.`
                );
            }

            const [tariffs] = await connection.query(
                `SELECT id, room_type_id, hourly_rate, daily_rate
                 FROM tariffs
                 WHERE id = ?
                   AND room_type_id = ?
                   AND is_active = 1
                   AND effective_from <= DATE(?)
                   AND (
                       effective_to IS NULL
                       OR effective_to >= DATE(?)
                   )
                 FOR UPDATE`,
                [
                    selectedRoom.tariff_id,
                    room.room_type_id,
                    checkIn,
                    checkIn
                ]
            );

            if (tariffs.length === 0) {
                throwHttpError(
                    `Valid active tariff not found for room ${room.room_number}.`
                );
            }

            const tariff = tariffs[0];

            if (
                selectedRoom.billing_type === "HOURLY" &&
                Number(tariff.hourly_rate) <= 0
            ) {
                throwHttpError(
                    `Hourly rate is not configured for room ${room.room_number}.`
                );
            }

            if (
                selectedRoom.billing_type === "DAILY" &&
                Number(tariff.daily_rate) <= 0
            ) {
                throwHttpError(
                    `Daily rate is not configured for room ${room.room_number}.`
                );
            }

            // 4. Check overlapping reservations.
            const [overlapping] = await connection.query(
                `SELECT br.id
                 FROM booking_rooms br
                 INNER JOIN bookings b ON b.id = br.booking_id
                 WHERE br.room_id = ?
                   AND br.room_booking_status IN ('RESERVED', 'CHECKED_IN')
                   AND b.booking_status IN (
                       'PENDING',
                       'CONFIRMED',
                       'CHECKED_IN'
                   )
                   AND br.expected_checkin < ?
                   AND br.expected_checkout > ?
                 LIMIT 1`,
                [room.id, checkOut, checkIn]
            );

            if (overlapping.length > 0) {
                throwHttpError(
                    `Room ${room.room_number} is already reserved for this period.`
                );
            }

            selectedRoom.hourly_rate = tariff.hourly_rate;
            selectedRoom.daily_rate = tariff.daily_rate;
        }

        // 5. Create booking header.
        const bookingNo = generateBookingNumber();

        const [bookingResult] = await connection.query(
            `INSERT INTO bookings (
                booking_no,
                primary_guest_id,
                booking_source,
                expected_checkin,
                expected_checkout,
                adults,
                children,
                booking_status,
                special_requests,
                notes,
                created_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?)`,
            [
                bookingNo,
                data.primary_guest_id,
                data.booking_source,
                checkIn,
                checkOut,
                data.adults,
                data.children,
                data.special_requests || null,
                data.notes || null,
                req.user.id
            ]
        );

        const bookingId = bookingResult.insertId;

        // 6. Attach primary guest.
        await connection.query(
            `INSERT INTO booking_guests
                (booking_id, guest_id, is_primary)
             VALUES (?, ?, 1)`,
            [bookingId, data.primary_guest_id]
        );

        // 7. Attach additional guests.
        for (const guestId of data.additional_guest_ids) {
            await connection.query(
                `INSERT INTO booking_guests
                    (booking_id, guest_id, is_primary)
                 VALUES (?, ?, 0)`,
                [bookingId, guestId]
            );
        }

        // 8. Insert selected rooms with tariff snapshots.
        for (const selectedRoom of data.rooms) {
            await connection.query(
                `INSERT INTO booking_rooms (
                    booking_id,
                    room_id,
                    tariff_id,
                    billing_type,
                    hourly_rate,
                    daily_rate,
                    expected_checkin,
                    expected_checkout,
                    room_booking_status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'RESERVED')`,
                [
                    bookingId,
                    selectedRoom.room_id,
                    selectedRoom.tariff_id,
                    selectedRoom.billing_type,
                    selectedRoom.hourly_rate,
                    selectedRoom.daily_rate,
                    checkIn,
                    checkOut
                ]
            );
        }

        await connection.commit();

        return res.status(201).json({
            success: true,
            message: "Booking created successfully.",
            data: {
                id: bookingId,
                booking_no: bookingNo,
                booking_status: "PENDING",
                primary_guest_id: data.primary_guest_id,
                total_rooms: data.rooms.length
            }
        });

    } catch (error) {
        if (connection) {
            await connection.rollback();
        }

        console.error("Create booking error:", error);

        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.statusCode
                ? error.message
                : "Unable to create booking."
        });

    } finally {
        if (connection) {
            connection.release();
        }
    }
};

// GET ALL BOOKINGS
export const getBookings = async (req, res) => {
    try {
        const page = Math.max(1, Number(req.query.page) || 1);
        const limit = Math.min(
            100,
            Math.max(1, Number(req.query.limit) || 10)
        );
        const offset = (page - 1) * limit;

        const conditions = [];
        const values = [];

        if (req.query.status) {
            conditions.push("b.booking_status = ?");
            values.push(req.query.status);
        }

        if (req.query.search?.trim()) {
            const search = `%${req.query.search.trim()}%`;
            conditions.push(`(
                b.booking_no LIKE ?
                OR g.full_name LIKE ?
                OR g.mobile LIKE ?
                OR r.room_number LIKE ?
            )`);
            values.push(search, search, search, search);
        }

        const whereClause = conditions.length
            ? `WHERE ${conditions.join(" AND ")}`
            : "";

        const [countRows] = await pool.query(
            `SELECT COUNT(DISTINCT b.id) AS total
             FROM bookings b
             INNER JOIN guests g ON g.id = b.primary_guest_id
             LEFT JOIN booking_rooms br ON br.booking_id = b.id
             LEFT JOIN rooms r ON r.id = br.room_id
             ${whereClause}`,
            values
        );

        const [rows] = await pool.query(
            `SELECT
                b.id,
                b.booking_no,
                b.booking_source,
                b.expected_checkin,
                b.expected_checkout,
                b.adults,
                b.children,
                b.booking_status,
                b.created_at,
                g.full_name AS primary_guest_name,
                g.mobile AS primary_guest_mobile,
                GROUP_CONCAT(
                    DISTINCT r.room_number
                    ORDER BY r.room_number
                    SEPARATOR ', '
                ) AS room_numbers,
                COUNT(DISTINCT br.id) AS total_rooms
             FROM bookings b
             INNER JOIN guests g ON g.id = b.primary_guest_id
             LEFT JOIN booking_rooms br ON br.booking_id = b.id
             LEFT JOIN rooms r ON r.id = br.room_id
             ${whereClause}
             GROUP BY b.id
             ORDER BY b.id DESC
             LIMIT ? OFFSET ?`,
            [...values, limit, offset]
        );

        return res.status(200).json({
            success: true,
            data: rows,
            pagination: {
                page,
                limit,
                total: Number(countRows[0].total),
                total_pages: Math.ceil(
                    Number(countRows[0].total) / limit
                )
            }
        });

    } catch (error) {
        console.error("Get bookings error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to fetch bookings."
        });
    }
};

// GET BOOKING BY ID
export const getBookingById = async (req, res) => {
    try {
        const { id } = req.params;

        if (!/^\d+$/.test(id) || Number(id) <= 0) {
            return res.status(400).json({
                success: false,
                message: "Invalid booking ID."
            });
        }

        const [bookings] = await pool.query(
            `SELECT
                b.*,
                g.full_name AS primary_guest_name,
                g.mobile AS primary_guest_mobile,
                g.email AS primary_guest_email
             FROM bookings b
             INNER JOIN guests g ON g.id = b.primary_guest_id
             WHERE b.id = ?`,
            [id]
        );

        if (bookings.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Booking not found."
            });
        }

        const [rooms] = await pool.query(
            `SELECT
                br.*,
                r.room_number,
                rt.type_name AS room_type,
                t.tariff_name
             FROM booking_rooms br
             INNER JOIN rooms r ON r.id = br.room_id
             INNER JOIN room_types rt ON rt.id = r.room_type_id
             INNER JOIN tariffs t ON t.id = br.tariff_id
             WHERE br.booking_id = ?`,
            [id]
        );

        const [guests] = await pool.query(
            `SELECT
                g.id,
                g.guest_code,
                g.full_name,
                g.mobile,
                g.email,
                bg.is_primary
             FROM booking_guests bg
             INNER JOIN guests g ON g.id = bg.guest_id
             WHERE bg.booking_id = ?
             ORDER BY bg.is_primary DESC, g.full_name`,
            [id]
        );

        return res.status(200).json({
            success: true,
            data: {
                ...bookings[0],
                rooms,
                guests
            }
        });

    } catch (error) {
        console.error("Get booking details error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to fetch booking details."
        });
    }
};

const addBookingRoomSchema = z.object({
    room_id: z.coerce.number().int().positive(),
    tariff_id: z.coerce.number().int().positive(),
    billing_type: z.enum(["HOURLY", "DAILY"])
});

export const addBookingRoom = async (req, res) => {
    const connection = await pool.getConnection();

    try {
        const bookingId = Number(req.params.id);

        if (!Number.isInteger(bookingId) || bookingId <= 0) {
            return res.status(400).json({
                success: false,
                message: "Invalid booking ID."
            });
        }

        const validation = addBookingRoomSchema.safeParse(req.body);

        if (!validation.success) {
            return res.status(400).json({
                success: false,
                message: "Invalid room assignment data.",
                errors: validation.error.flatten()
            });
        }

        const { room_id, tariff_id, billing_type } = validation.data;

        await connection.beginTransaction();

        // 1. Lock and get booking
        const [bookings] = await connection.execute(
            `SELECT id, expected_checkin, expected_checkout, booking_status
             FROM bookings
             WHERE id = ?
             FOR UPDATE`,
            [bookingId]
        );

        if (!bookings.length) {
            await connection.rollback();

            return res.status(404).json({
                success: false,
                message: "Booking not found."
            });
        }

        const booking = bookings[0];

        if (!["PENDING", "CONFIRMED"].includes(booking.booking_status)) {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: "Rooms can only be added to pending or confirmed bookings."
            });
        }

        // 2. Lock and validate room
        const [rooms] = await connection.execute(
            `SELECT id, room_type_id, operational_status
             FROM rooms
             WHERE id = ?
             FOR UPDATE`,
            [room_id]
        );

        if (!rooms.length) {
            await connection.rollback();

            return res.status(404).json({
                success: false,
                message: "Room not found."
            });
        }

        const room = rooms[0];

        if (room.operational_status !== "CLEAN") {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: "Selected room is not clean and available for booking."
            });
        }

        // 3. Check duplicate room in same booking
        const [existingRooms] = await connection.execute(
            `SELECT id
             FROM booking_rooms
             WHERE booking_id = ?
               AND room_id = ?
               AND room_booking_status IN ('RESERVED', 'CHECKED_IN')`,
            [bookingId, room_id]
        );

        if (existingRooms.length) {
            await connection.rollback();

            return res.status(409).json({
                success: false,
                message: "This room is already assigned to this booking."
            });
        }

        // 4. Validate tariff
        const [tariffs] = await connection.execute(
            `SELECT id, room_type_id, hourly_rate, daily_rate,
                    effective_from, effective_to
             FROM tariffs
             WHERE id = ?
               AND room_type_id = ?
               AND is_active = 1
               AND effective_from <= DATE(?)
               AND (effective_to IS NULL OR effective_to >= DATE(?))
             LIMIT 1`,
            [
                tariff_id,
                room.room_type_id,
                booking.expected_checkin,
                booking.expected_checkin
            ]
        );

        if (!tariffs.length) {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: "Selected tariff is not valid for this room."
            });
        }

        const tariff = tariffs[0];

        const hourlyRate = Number(tariff.hourly_rate || 0);
        const dailyRate = Number(tariff.daily_rate || 0);

        if (
            (billing_type === "HOURLY" && hourlyRate <= 0) ||
            (billing_type === "DAILY" && dailyRate <= 0)
        ) {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: "Selected tariff does not have a valid rate for this billing type."
            });
        }

        // 5. Check overlapping bookings
        const [conflicts] = await connection.execute(
            `SELECT br.id
             FROM booking_rooms br
             INNER JOIN bookings b ON b.id = br.booking_id
             WHERE br.room_id = ?
               AND br.room_booking_status IN ('RESERVED', 'CHECKED_IN')
               AND b.booking_status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN')
               AND br.expected_checkin < ?
               AND br.expected_checkout > ?
             LIMIT 1`,
            [
                room_id,
                booking.expected_checkout,
                booking.expected_checkin
            ]
        );

        if (conflicts.length) {
            await connection.rollback();

            return res.status(409).json({
                success: false,
                message: "Selected room is already reserved during this period."
            });
        }

        // 6. Assign room with rate snapshot
        const [result] = await connection.execute(
            `INSERT INTO booking_rooms (
                booking_id,
                room_id,
                tariff_id,
                billing_type,
                hourly_rate,
                daily_rate,
                expected_checkin,
                expected_checkout,
                room_booking_status
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'RESERVED')`,
            [
                bookingId,
                room_id,
                tariff_id,
                billing_type,
                hourlyRate,
                dailyRate,
                booking.expected_checkin,
                booking.expected_checkout
            ]
        );

        await connection.commit();

        return res.status(201).json({
            success: true,
            message: "Room assigned to booking successfully.",
            data: {
                booking_room_id: result.insertId,
                booking_id: bookingId,
                room_id,
                tariff_id,
                billing_type,
                hourly_rate: hourlyRate,
                daily_rate: dailyRate,
                room_booking_status: "RESERVED"
            }
        });

    } catch (error) {
        await connection.rollback();

        console.error("Add booking room error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to assign room."
        });

    } finally {
        connection.release();
    }
};


export const removeBookingRoom = async (req, res) => {
    const connection = await pool.getConnection();

    try {
        const bookingId = Number(req.params.id);
        const bookingRoomId = Number(req.params.bookingRoomId);

        if (
            !Number.isInteger(bookingId) || bookingId <= 0 ||
            !Number.isInteger(bookingRoomId) || bookingRoomId <= 0
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid booking or booking room ID."
            });
        }

        await connection.beginTransaction();

        // Lock booking
        const [bookings] = await connection.execute(
            `SELECT id, booking_status
             FROM bookings
             WHERE id = ?
             FOR UPDATE`,
            [bookingId]
        );

        if (!bookings.length) {
            await connection.rollback();

            return res.status(404).json({
                success: false,
                message: "Booking not found."
            });
        }

        if (!["PENDING", "CONFIRMED"].includes(bookings[0].booking_status)) {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: "Rooms cannot be removed from this booking status."
            });
        }

        // Lock assigned room
        const [bookingRooms] = await connection.execute(
            `SELECT id, room_booking_status
             FROM booking_rooms
             WHERE id = ? AND booking_id = ?
             FOR UPDATE`,
            [bookingRoomId, bookingId]
        );

        if (!bookingRooms.length) {
            await connection.rollback();

            return res.status(404).json({
                success: false,
                message: "Assigned room not found in this booking."
            });
        }

        if (bookingRooms[0].room_booking_status !== "RESERVED") {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: "Only reserved rooms can be removed."
            });
        }

        // Soft remove: preserve booking history
        await connection.execute(
            `UPDATE booking_rooms
             SET room_booking_status = 'CANCELLED'
             WHERE id = ? AND booking_id = ?`,
            [bookingRoomId, bookingId]
        );

        await connection.commit();

        return res.status(200).json({
            success: true,
            message: "Room removed from booking successfully.",
            data: {
                booking_id: bookingId,
                booking_room_id: bookingRoomId,
                room_booking_status: "CANCELLED"
            }
        });

    } catch (error) {
        await connection.rollback();

        console.error("Remove booking room error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to remove room from booking."
        });

    } finally {
        connection.release();
    }
};
