
import { randomBytes } from "crypto";
import { z } from "zod";
import pool from "../config/database.js";

const createInvoiceSchema = z.object({
    booking_id: z.coerce.number().int().positive(),
    discount_type: z.enum(["FIXED", "PERCENTAGE"]).default("FIXED"),
    discount_value: z.coerce.number().min(0).default(0),
    notes: z.string().max(5000).optional().nullable()
});

const roundMoney = (value) => {
    return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
};

const generateInvoiceNo = () => {
    const date = new Date().toISOString().slice(0, 10).replaceAll("-", "");
    const random = randomBytes(4).toString("hex").toUpperCase();

    return `INV-${date}-${random}`;
};

// CREATE INVOICE
export const createInvoice = async (req, res) => {
    const parsed = createInvoiceSchema.safeParse(req.body);

    if (!parsed.success) {
        return res.status(400).json({
            success: false,
            message: "Invalid invoice data.",
            errors: parsed.error.flatten()
        });
    }

    const {
        booking_id,
        discount_type,
        discount_value,
        notes
    } = parsed.data;

    const connection = await pool.getConnection();

    try {
        await connection.beginTransaction();

        // 1. Verify booking and lock the record
        const [bookings] = await connection.execute(
            `SELECT id, booking_no, booking_status
             FROM bookings
             WHERE id = ?
             FOR UPDATE`,
            [booking_id]
        );

        if (bookings.length === 0) {
            await connection.rollback();

            return res.status(404).json({
                success: false,
                message: "Booking not found."
            });
        }

        const booking = bookings[0];

        // Invoice only after checkout
        if (booking.booking_status !== "CHECKED_OUT") {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: "Invoice can only be generated after checkout."
            });
        }

        // 2. Prevent duplicate invoice
        const [existingInvoices] = await connection.execute(
            `SELECT id, invoice_no
             FROM invoices
             WHERE booking_id = ?
             LIMIT 1`,
            [booking_id]
        );

        if (existingInvoices.length > 0) {
            await connection.rollback();

            return res.status(409).json({
                success: false,
                message: "Invoice already exists for this booking.",
                data: existingInvoices[0]
            });
        }

        // 3. Fetch checked-out rooms and calculate actual stay duration
        const [rooms] = await connection.execute(
            `SELECT
                br.id AS booking_room_id,
                br.room_id,
                br.billing_type,
                br.hourly_rate,
                br.daily_rate,
                br.actual_checkin,
                br.actual_checkout,
                TIMESTAMPDIFF(
                    SECOND,
                    br.actual_checkin,
                    br.actual_checkout
                ) AS stay_seconds,
                r.room_number
             FROM booking_rooms br
             INNER JOIN rooms r ON r.id = br.room_id
             WHERE br.booking_id = ?
               AND br.room_booking_status = 'CHECKED_OUT'
               AND br.actual_checkin IS NOT NULL
               AND br.actual_checkout IS NOT NULL`,
            [booking_id]
        );

        if (rooms.length === 0) {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: "No checked-out rooms found for this booking."
            });
        }

        let subtotal = 0;
        const invoiceItems = [];

        // 4. Calculate room-wise charges
        for (const room of rooms) {
            const staySeconds = Number(room.stay_seconds);

            if (!Number.isFinite(staySeconds) || staySeconds <= 0) {
                throw new Error(
                    `Invalid stay duration for room ${room.room_number}.`
                );
            }

            let quantity;
            let unitPrice;

            if (room.billing_type === "HOURLY") {
                quantity = Math.ceil(staySeconds / 3600);
                unitPrice = Number(room.hourly_rate);
            } else if (room.billing_type === "DAILY") {
                quantity = Math.ceil(staySeconds / 86400);
                unitPrice = Number(room.daily_rate);
            } else {
                throw new Error(
                    `Invalid billing type for room ${room.room_number}.`
                );
            }

            if (!Number.isFinite(unitPrice) || unitPrice < 0) {
                throw new Error(
                    `Invalid room rate for room ${room.room_number}.`
                );
            }

            const totalAmount = roundMoney(quantity * unitPrice);

            subtotal = roundMoney(subtotal + totalAmount);

            invoiceItems.push({
                booking_room_id: room.booking_room_id,
                item_type: "ROOM_RENT",
                description: `Room ${room.room_number} - ${room.billing_type}`,
                quantity,
                unit_price: unitPrice,
                discount_amount: 0,
                tax_rate: 0,
                tax_amount: 0,
                total_amount: totalAmount
            });
        }

        // 5. Calculate invoice discount
        if (
            discount_type === "PERCENTAGE" &&
            discount_value > 100
        ) {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: "Percentage discount cannot exceed 100."
            });
        }

        let discountAmount = 0;

        if (discount_type === "PERCENTAGE") {
            discountAmount = roundMoney(
                subtotal * discount_value / 100
            );
        } else {
            discountAmount = roundMoney(discount_value);
        }

        if (discountAmount > subtotal) {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: "Discount cannot exceed subtotal."
            });
        }

        // GST is 0% until a GST setting is configured
        const taxRate = 0;
        const taxableAmount = roundMoney(subtotal - discountAmount);
        const taxAmount = roundMoney(taxableAmount * taxRate / 100);
        const grandTotal = roundMoney(taxableAmount + taxAmount);

        // 6. Create invoice
        const invoiceNo = generateInvoiceNo();

        const [invoiceResult] = await connection.execute(
            `INSERT INTO invoices (
                invoice_no,
                booking_id,
                invoice_date,
                subtotal,
                discount_type,
                discount_value,
                discount_amount,
                tax_rate,
                tax_amount,
                grand_total,
                invoice_status,
                notes,
                created_by
            ) VALUES (?, ?, NOW(), ?, ?, ?, ?, ?, ?, ?, 'FINALIZED', ?, ?)`,
            [
                invoiceNo,
                booking_id,
                subtotal,
                discount_type,
                discount_value,
                discountAmount,
                taxRate,
                taxAmount,
                grandTotal,
                notes || null,
                req.user.id
            ]
        );

        const invoiceId = invoiceResult.insertId;

        // 7. Insert invoice items
        for (const item of invoiceItems) {
            await connection.execute(
                `INSERT INTO invoice_items (
                    invoice_id,
                    booking_room_id,
                    item_type,
                    description,
                    quantity,
                    unit_price,
                    discount_amount,
                    tax_rate,
                    tax_amount,
                    total_amount
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    invoiceId,
                    item.booking_room_id,
                    item.item_type,
                    item.description,
                    item.quantity,
                    item.unit_price,
                    item.discount_amount,
                    item.tax_rate,
                    item.tax_amount,
                    item.total_amount
                ]
            );
        }

        await connection.commit();

        return res.status(201).json({
            success: true,
            message: "Invoice generated successfully.",
            data: {
                id: invoiceId,
                invoice_no: invoiceNo,
                booking_id,
                booking_no: booking.booking_no,
                subtotal,
                discount_type,
                discount_value,
                discount_amount: discountAmount,
                tax_rate: taxRate,
                tax_amount: taxAmount,
                grand_total: grandTotal,
                invoice_status: "FINALIZED",
                items: invoiceItems
            }
        });

    } catch (error) {
        await connection.rollback();

        console.error("Create Invoice Error:", error);

        return res.status(500).json({
            success: false,
            message: error.message || "Failed to generate invoice."
        });

    } finally {
        connection.release();
    }
};


/* =========================================
   GET ALL INVOICES
========================================= */

export const getAllInvoices = async (req, res) => {
    try {
        const [invoices] = await pool.execute(
            `SELECT
                i.id,
                i.invoice_no,
                i.booking_id,
                b.booking_no,
                b.booking_status,
                g.full_name AS guest_name,
                g.mobile AS guest_mobile,
                i.invoice_date,
                i.subtotal,
                i.discount_type,
                i.discount_value,
                i.discount_amount,
                i.tax_rate,
                i.tax_amount,
                i.grand_total,
                i.invoice_status,
                COALESCE(p.paid_amount, 0) AS paid_amount,
                GREATEST(
                    i.grand_total - COALESCE(p.paid_amount, 0),
                    0
                ) AS balance_amount
             FROM invoices i
             INNER JOIN bookings b ON b.id = i.booking_id
             LEFT JOIN guests g ON g.id = b.primary_guest_id
             LEFT JOIN (
                SELECT
                    invoice_id,
                    SUM(amount) AS paid_amount
                FROM payments
                WHERE payment_status = 'SUCCESS'
                GROUP BY invoice_id
             ) p ON p.invoice_id = i.id
             ORDER BY i.id DESC`
        );

        return res.status(200).json({
            success: true,
            message: "Invoices fetched successfully.",
            data: invoices
        });

    } catch (error) {
        console.error("Get All Invoices Error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch invoices."
        });
    }
};


/* =========================================
   GET INVOICE DETAILS
========================================= */

export const getInvoiceById = async (req, res) => {
    try {
        const invoiceId = Number(req.params.id);

        if (!Number.isInteger(invoiceId) || invoiceId <= 0) {
            return res.status(400).json({
                success: false,
                message: "Invalid invoice ID."
            });
        }

        // 1. Fetch invoice details
        const [invoices] = await pool.execute(
            `SELECT
                i.*,
                b.booking_no,
                b.booking_status,
                g.full_name AS guest_name,
                g.mobile AS guest_mobile,
                g.email AS guest_email
             FROM invoices i
             INNER JOIN bookings b ON b.id = i.booking_id
             LEFT JOIN guests g ON g.id = b.primary_guest_id
             WHERE i.id = ?
             LIMIT 1`,
            [invoiceId]
        );

        if (invoices.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Invoice not found."
            });
        }

        const invoice = invoices[0];

        // 2. Fetch invoice items
        const [items] = await pool.execute(
            `SELECT
                ii.id,
                ii.booking_room_id,
                ii.item_type,
                ii.description,
                ii.quantity,
                ii.unit_price,
                ii.discount_amount,
                ii.tax_rate,
                ii.tax_amount,
                ii.total_amount,
                r.room_number
             FROM invoice_items ii
             LEFT JOIN booking_rooms br
                ON br.id = ii.booking_room_id
             LEFT JOIN rooms r
                ON r.id = br.room_id
             WHERE ii.invoice_id = ?
             ORDER BY ii.id ASC`,
            [invoiceId]
        );

        // 3. Fetch successful payments
        const [payments] = await pool.execute(
            `SELECT
                id,
                receipt_no,
                payment_date,
                payment_method,
                transaction_reference,
                amount,
                payment_status,
                notes
             FROM payments
             WHERE invoice_id = ?
             ORDER BY id DESC`,
            [invoiceId]
        );

        // 4. Calculate payment summary
        const paidAmount = payments.reduce(
            (total, payment) => {
                if (payment.payment_status === "SUCCESS") {
                    return total + Number(payment.amount);
                }

                return total;
            },
            0
        );

        const balanceAmount = Math.max(
            Number(invoice.grand_total) - paidAmount,
            0
        );

        return res.status(200).json({
            success: true,
            message: "Invoice details fetched successfully.",
            data: {
                ...invoice,
                items,
                payments,
                payment_summary: {
                    grand_total: Number(invoice.grand_total),
                    paid_amount: Math.round(paidAmount * 100) / 100,
                    balance_amount:
                        Math.round(balanceAmount * 100) / 100
                }
            }
        });

    } catch (error) {
        console.error("Get Invoice Details Error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch invoice details."
        });
    }
};
