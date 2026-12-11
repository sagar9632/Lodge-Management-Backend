
import pool from "../config/database.js";

export const getDashboardSummary = async (req, res) => {
    try {
        const [
            [roomStats],
            [arrivalStats],
            [departureStats],
            [todayRevenue],
            [monthlyRevenue],
            [pendingInvoices],
            [bookingStats]
        ] = await Promise.all([

            // Room statistics
            pool.execute(`
                SELECT
                    COUNT(*) AS total_rooms,

                    COALESCE(SUM(
                        operational_status = 'CLEAN'
                    ), 0) AS clean_rooms,

                    COALESCE(SUM(
                        operational_status = 'DIRTY'
                    ), 0) AS dirty_rooms,

                    COALESCE(SUM(
                        operational_status = 'MAINTENANCE'
                    ), 0) AS maintenance_rooms,

                    COALESCE(SUM(
                        operational_status = 'INACTIVE'
                    ), 0) AS inactive_rooms,

                    COALESCE(SUM(
                        operational_status != 'INACTIVE'
                        AND EXISTS (
                            SELECT 1
                            FROM booking_rooms br
                            WHERE br.room_id = rooms.id
                            AND br.room_booking_status = 'CHECKED_IN'
                        )
                    ), 0) AS occupied_rooms,

                    COALESCE(SUM(
                        operational_status = 'CLEAN'
                        AND NOT EXISTS (
                            SELECT 1
                            FROM booking_rooms br
                            WHERE br.room_id = rooms.id
                            AND br.room_booking_status = 'CHECKED_IN'
                        )
                    ), 0) AS available_rooms

                FROM rooms
            `),

            // Today's check-ins
            pool.execute(`
                SELECT COUNT(DISTINCT br.booking_id) AS total_checkins
                FROM booking_rooms br
                INNER JOIN bookings b ON b.id = br.booking_id
                WHERE br.expected_checkin >= CURDATE()
                  AND br.expected_checkin < CURDATE() + INTERVAL 1 DAY
                  AND br.room_booking_status IN ('RESERVED', 'CHECKED_IN')
                  AND b.booking_status NOT IN ('CANCELLED', 'NO_SHOW')
            `),

            // Today's check-outs
            pool.execute(`
                SELECT COUNT(DISTINCT br.booking_id) AS total_checkouts
                FROM booking_rooms br
                INNER JOIN bookings b ON b.id = br.booking_id
                WHERE br.expected_checkout >= CURDATE()
                  AND br.expected_checkout < CURDATE() + INTERVAL 1 DAY
                  AND br.room_booking_status IN ('CHECKED_IN', 'CHECKED_OUT')
                  AND b.booking_status NOT IN ('CANCELLED', 'NO_SHOW')
            `),

            // Today's successful payments
            pool.execute(`
                SELECT COALESCE(SUM(amount), 0) AS revenue
                FROM payments
                WHERE payment_status = 'SUCCESS'
                  AND payment_date >= CURDATE()
                  AND payment_date < CURDATE() + INTERVAL 1 DAY
            `),

            // Current month's successful payments
            pool.execute(`
                SELECT COALESCE(SUM(amount), 0) AS revenue
                FROM payments
                WHERE payment_status = 'SUCCESS'
                  AND payment_date >= DATE_FORMAT(CURDATE(), '%Y-%m-01')
                  AND payment_date < DATE_ADD(
                      DATE_FORMAT(CURDATE(), '%Y-%m-01'),
                      INTERVAL 1 MONTH
                  )
            `),

            // Outstanding balance of finalized invoices
            pool.execute(`
                SELECT COALESCE(SUM(
                    GREATEST(
                        i.grand_total - COALESCE(p.paid_amount, 0),
                        0
                    )
                ), 0) AS pending_amount

                FROM invoices i

                LEFT JOIN (
                    SELECT
                        invoice_id,
                        SUM(amount) AS paid_amount
                    FROM payments
                    WHERE payment_status = 'SUCCESS'
                    GROUP BY invoice_id
                ) p ON p.invoice_id = i.id

                WHERE i.invoice_status = 'FINALIZED'
            `),

            // Booking statistics
            pool.execute(`
                SELECT
                    COUNT(*) AS total_bookings,

                    COALESCE(SUM(
                        booking_status = 'PENDING'
                    ), 0) AS pending_bookings,

                    COALESCE(SUM(
                        booking_status = 'CONFIRMED'
                    ), 0) AS confirmed_bookings,

                    COALESCE(SUM(
                        booking_status = 'CHECKED_IN'
                    ), 0) AS active_bookings

                FROM bookings
                WHERE booking_status NOT IN ('CANCELLED', 'NO_SHOW')
            `)
        ]);

        return res.status(200).json({
            success: true,
            message: "Dashboard summary fetched successfully",
            data: {
                rooms: {
                    total: Number(roomStats.total_rooms),
                    occupied: Number(roomStats.occupied_rooms),
                    available: Number(roomStats.available_rooms),
                    clean: Number(roomStats.clean_rooms),
                    dirty: Number(roomStats.dirty_rooms),
                    maintenance: Number(roomStats.maintenance_rooms),
                    inactive: Number(roomStats.inactive_rooms)
                },

                checkins: {
                    today: Number(arrivalStats.total_checkins)
                },

                checkouts: {
                    today: Number(departureStats.total_checkouts)
                },

                revenue: {
                    today: Number(todayRevenue.revenue),
                    this_month: Number(monthlyRevenue.revenue)
                },

                invoices: {
                    pending_amount: Number(
                        pendingInvoices.pending_amount
                    )
                },

                bookings: {
                    total: Number(bookingStats.total_bookings),
                    pending: Number(bookingStats.pending_bookings),
                    confirmed: Number(bookingStats.confirmed_bookings),
                    active: Number(bookingStats.active_bookings)
                }
            }
        });

    } catch (error) {
        console.error("Dashboard summary error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch dashboard summary"
        });
    }
};


// Recent bookings
export const getRecentBookings = async (req, res) => {
    try {
        const limit = Math.min(
            Math.max(Number(req.query.limit) || 10, 1),
            50
        );

        const [bookings] = await pool.execute(`
            SELECT
                b.id,
                b.booking_no,
                b.booking_source,
                b.booking_date,
                b.expected_checkin,
                b.expected_checkout,
                b.booking_status,
                b.adults,
                b.children,
                g.full_name AS guest_name,
                g.mobile AS guest_mobile,

                (
                    SELECT GROUP_CONCAT(r.room_number ORDER BY r.room_number)
                    FROM booking_rooms br
                    INNER JOIN rooms r ON r.id = br.room_id
                    WHERE br.booking_id = b.id
                ) AS room_numbers

            FROM bookings b
            INNER JOIN guests g ON g.id = b.primary_guest_id
            ORDER BY b.created_at DESC
            LIMIT ?
        `, [limit]);

        return res.status(200).json({
            success: true,
            message: "Recent bookings fetched successfully",
            data: bookings
        });

    } catch (error) {
        console.error("Recent bookings error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch recent bookings"
        });
    }
};
