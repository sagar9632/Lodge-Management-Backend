import pool from "../config/database.js";

const isValidDateTime = (value) => {
    if (typeof value !== "string") return false;

    // Accept YYYY-MM-DDTHH:mm, YYYY-MM-DDTHH:mm:ss
    // and MySQL-style YYYY-MM-DD HH:mm:ss
    const match = value.match(
        /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/
    );

    if (!match) return false;

    const [, year, month, day, hour, minute, second = "00"] = match;

    const date = new Date(
        Number(year),
        Number(month) - 1,
        Number(day),
        Number(hour),
        Number(minute),
        Number(second)
    );

    return (
        date.getFullYear() === Number(year) &&
        date.getMonth() === Number(month) - 1 &&
        date.getDate() === Number(day) &&
        date.getHours() === Number(hour) &&
        date.getMinutes() === Number(minute) &&
        date.getSeconds() === Number(second)
    );
};

const normalizeDateTime = (value) => {
    const normalized = value.replace("T", " ");
    return normalized.length === 16
        ? `${normalized}:00`
        : normalized;
};

export const getRoomAvailability = async (req, res) => {
    try {
        const {
            check_in,
            check_out,
            billing_type,
            room_type_id
        } = req.query;

        // Required field validation
        if (!check_in || !check_out || !billing_type) {
            return res.status(400).json({
                success: false,
                message: "check_in, check_out and billing_type are required"
            });
        }

        // Date-time validation
        if (
            !isValidDateTime(check_in) ||
            !isValidDateTime(check_out)
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid date-time format. Use YYYY-MM-DDTHH:mm:ss"
            });
        }

        const checkInDate = new Date(normalizeDateTime(check_in));
        const checkOutDate = new Date(normalizeDateTime(check_out));

        if (checkOutDate <= checkInDate) {
            return res.status(400).json({
                success: false,
                message: "check_out must be later than check_in"
            });
        }

        // Billing type validation
        const normalizedBillingType = String(billing_type).toUpperCase();

        if (!["HOURLY", "DAILY"].includes(normalizedBillingType)) {
            return res.status(400).json({
                success: false,
                message: "billing_type must be HOURLY or DAILY"
            });
        }

        // Optional room type validation
        let roomTypeFilter = "";

       const queryParams = [
            normalizeDateTime(check_out),
            normalizeDateTime(check_in)
        ];

        if (room_type_id !== undefined) {
            const roomTypeId = Number(room_type_id);

            if (!Number.isInteger(roomTypeId) || roomTypeId <= 0) {
                return res.status(400).json({
                    success: false,
                    message: "room_type_id must be a valid positive integer"
                });
            }

            roomTypeFilter = "AND r.room_type_id = ?";
            queryParams.push(roomTypeId);
        }

        const [rooms] = await pool.query(
            `
            SELECT
                r.id,
                r.room_number,
                r.room_type_id,
                rt.type_name AS room_type,
                r.floor_number,
                r.operational_status,
                r.notes,

                CASE
                    WHEN r.operational_status <> 'CLEAN'
                        THEN 0
                    WHEN EXISTS (
                        SELECT 1
                        FROM booking_rooms br
                        INNER JOIN bookings b
                            ON b.id = br.booking_id
                        WHERE
                            br.room_id = r.id

                            AND br.room_booking_status IN (
                                'RESERVED',
                                'CHECKED_IN'
                            )

                            AND b.booking_status IN (
                                'PENDING',
                                'CONFIRMED',
                                'CHECKED_IN'
                            )

                            AND (
                                (
                                    br.room_booking_status = 'CHECKED_IN'
                                    AND br.actual_checkout IS NULL
                                )
                                OR
                                (
                                    COALESCE(
                                        br.actual_checkin,
                                        br.expected_checkin
                                    ) < ?

                                    AND COALESCE(
                                        br.actual_checkout,
                                        br.expected_checkout
                                    ) > ?
                                )
                            )
                    )
                        THEN 0
                    ELSE 1
                END AS is_available

            FROM rooms r

            INNER JOIN room_types rt
                ON rt.id = r.room_type_id

            WHERE
                rt.is_active = 1
                ${roomTypeFilter}

            ORDER BY
                r.room_number ASC
            `,
            queryParams
        );

        const availableRooms = [];
        const unavailableRooms = [];

        for (const room of rooms) {
            const formattedRoom = {
                ...room,
                is_available: Boolean(room.is_available),
                availability_status: room.is_available
                    ? "AVAILABLE"
                    : "UNAVAILABLE",
                unavailable_reason: null
            };

            if (room.is_available) {
                availableRooms.push(formattedRoom);
            } else {
                if (room.operational_status !== "CLEAN") {
                    formattedRoom.unavailable_reason =
                        room.operational_status;
                } else {
                    formattedRoom.unavailable_reason =
                        "BOOKING_OVERLAP";
                }

                unavailableRooms.push(formattedRoom);
            }
        }

        return res.status(200).json({
            success: true,
            message: "Room availability fetched successfully",

            request: {
                check_in: normalizeDateTime(check_in),
                check_out: normalizeDateTime(check_out),
                billing_type: normalizedBillingType,
                room_type_id: room_type_id
                    ? Number(room_type_id)
                    : null
            },

            summary: {
                total_rooms: rooms.length,
                available_rooms: availableRooms.length,
                unavailable_rooms: unavailableRooms.length
            },

            available_rooms: availableRooms,
            unavailable_rooms: unavailableRooms
        });

    } catch (error) {
        console.error("Room Availability Error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch room availability",
            error: error.message
        });
    }
};