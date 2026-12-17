
import { randomBytes } from "crypto";
import { z } from "zod";
import pool from "../config/database.js";

/* =========================================
   VALIDATION
========================================= */

const createPaymentSchema = z.object({
    invoice_id: z.coerce.number().int().positive(),

    payment_method: z.enum([
        "CASH",
        "UPI",
        "CARD",
        "BANK_TRANSFER",
        "OTHER"
    ]),

    amount: z.coerce.number().positive(),

    transaction_reference: z
        .string()
        .max(150)
        .optional()
        .nullable(),

    notes: z.string().optional().nullable()
});

const roundMoney = (value) => {
    return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
};

const generateReceiptNo = () => {
    const date = new Date()
        .toISOString()
        .slice(0, 10)
        .replaceAll("-", "");

    const random = randomBytes(4)
        .toString("hex")
        .toUpperCase();

    return `PAY-${date}-${random}`;
};


/* =========================================
   CREATE PAYMENT
========================================= */

export const createPayment = async (req, res) => {
    const parsed = createPaymentSchema.safeParse(req.body);

    if (!parsed.success) {
        return res.status(400).json({
            success: false,
            message: "Invalid payment data.",
            errors: parsed.error.flatten()
        });
    }

    const {
        invoice_id,
        payment_method,
        amount,
        transaction_reference,
        notes
    } = parsed.data;

    const paymentAmount = roundMoney(amount);

    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
        return res.status(400).json({
            success: false,
            message: "Payment amount must be greater than zero."
        });
    }

    const connection = await pool.getConnection();

    let transactionStarted = false;

    try {
        await connection.beginTransaction();
        transactionStarted = true;

        // 1. Fetch and lock invoice
        const [invoices] = await connection.execute(
            `SELECT
                id,
                invoice_no,
                grand_total,
                invoice_status
             FROM invoices
             WHERE id = ?
             FOR UPDATE`,
            [invoice_id]
        );

        if (invoices.length === 0) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(404).json({
                success: false,
                message: "Invoice not found."
            });
        }

        const invoice = invoices[0];

        // 2. Check invoice status
        if (invoice.invoice_status !== "FINALIZED") {
            await connection.rollback();
            transactionStarted = false;

            return res.status(400).json({
                success: false,
                message: "Payment is allowed only for finalized invoices."
            });
        }

        // 3. Calculate already received successful payments
        const [paymentSummary] = await connection.execute(
            `SELECT
                COALESCE(SUM(amount), 0) AS paid_amount
             FROM payments
             WHERE invoice_id = ?
               AND payment_status = 'SUCCESS'`,
            [invoice_id]
        );

        const grandTotal = roundMoney(invoice.grand_total);
        const paidAmount = roundMoney(paymentSummary[0].paid_amount);

        const balanceAmount = roundMoney(
            grandTotal - paidAmount
        );

        // 4. Prevent excess payment
        if (balanceAmount <= 0) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(400).json({
                success: false,
                message: "This invoice is already fully paid.",
                data: {
                    grand_total: grandTotal,
                    paid_amount: paidAmount,
                    balance_amount: 0
                }
            });
        }

        if (paymentAmount > balanceAmount) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(400).json({
                success: false,
                message: "Payment amount cannot exceed the outstanding balance.",
                data: {
                    grand_total: grandTotal,
                    paid_amount: paidAmount,
                    balance_amount: balanceAmount
                }
            });
        }

        // 5. Generate receipt number
        const receiptNo = generateReceiptNo();

        // 6. Insert payment
        const [paymentResult] = await connection.execute(
            `INSERT INTO payments (
                receipt_no,
                invoice_id,
                payment_method,
                transaction_reference,
                amount,
                payment_status,
                notes,
                received_by
            ) VALUES (?, ?, ?, ?, ?, 'SUCCESS', ?, ?)`,
            [
                receiptNo,
                invoice_id,
                payment_method,
                transaction_reference || null,
                paymentAmount,
                notes || null,
                req.user.id
            ]
        );

        // 7. Calculate updated balance
        const newPaidAmount = roundMoney(
            paidAmount + paymentAmount
        );

        const newBalanceAmount = roundMoney(
            grandTotal - newPaidAmount
        );

        await connection.commit();
        transactionStarted = false;

        return res.status(201).json({
            success: true,
            message: "Payment recorded successfully.",
            data: {
                id: paymentResult.insertId,
                receipt_no: receiptNo,
                invoice_id,
                invoice_no: invoice.invoice_no,
                payment_method,
                transaction_reference: transaction_reference || null,
                amount: paymentAmount,
                payment_status: "SUCCESS",
                grand_total: grandTotal,
                paid_amount: newPaidAmount,
                balance_amount: newBalanceAmount,
                payment_summary_status:
                    newBalanceAmount === 0
                        ? "PAID"
                        : "PARTIALLY_PAID"
            }
        });

    } catch (error) {
        if (transactionStarted) {
            await connection.rollback();
        }

        console.error("Create Payment Error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to record payment."
        });

    } finally {
        connection.release();
    }
};

/* =========================================
   GET ALL PAYMENTS
========================================= */

export const getAllPayments = async (req, res) => {
    try {
        const [payments] = await pool.execute(
            `SELECT
                p.id,
                p.receipt_no,
                p.invoice_id,
                i.invoice_no,
                b.booking_no,
                g.full_name AS guest_name,
                p.payment_date,
                p.payment_method,
                p.transaction_reference,
                p.amount,
                p.payment_status,
                p.notes,
                u.full_name AS received_by_name
             FROM payments p
             INNER JOIN invoices i ON i.id = p.invoice_id
             INNER JOIN bookings b ON b.id = i.booking_id
             LEFT JOIN guests g ON g.id = b.primary_guest_id
             LEFT JOIN users u ON u.id = p.received_by
             ORDER BY p.id DESC`
        );

        return res.status(200).json({
            success: true,
            message: "Payments fetched successfully.",
            data: payments
        });

    } catch (error) {
        console.error("Get All Payments Error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch payments."
        });
    }
};


/* =========================================
   GET PAYMENTS BY INVOICE
========================================= */

export const getPaymentsByInvoice = async (req, res) => {
    try {
        const invoiceId = Number(req.params.invoiceId);

        if (!Number.isInteger(invoiceId) || invoiceId <= 0) {
            return res.status(400).json({
                success: false,
                message: "Invalid invoice ID."
            });
        }

        const [invoices] = await pool.execute(
            `SELECT id, invoice_no, grand_total
             FROM invoices
             WHERE id = ?
             LIMIT 1`,
            [invoiceId]
        );

        if (invoices.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Invoice not found."
            });
        }

        const [payments] = await pool.execute(
            `SELECT
                p.id,
                p.receipt_no,
                p.invoice_id,
                p.payment_date,
                p.payment_method,
                p.transaction_reference,
                p.amount,
                p.payment_status,
                p.notes,
                u.full_name AS received_by_name
             FROM payments p
             LEFT JOIN users u ON u.id = p.received_by
             WHERE p.invoice_id = ?
             ORDER BY p.id DESC`,
            [invoiceId]
        );

        const paidAmount = payments.reduce(
            (total, payment) => {
                if (payment.payment_status === "SUCCESS") {
                    return total + Number(payment.amount);
                }

                return total;
            },
            0
        );

        const grandTotal = Number(invoices[0].grand_total);

        const balanceAmount = Math.max(
            grandTotal - paidAmount,
            0
        );

        return res.status(200).json({
            success: true,
            message: "Invoice payment history fetched successfully.",
            data: {
                invoice_id: invoices[0].id,
                invoice_no: invoices[0].invoice_no,
                grand_total: grandTotal,
                paid_amount: roundMoney(paidAmount),
                balance_amount: roundMoney(balanceAmount),
                payment_summary_status:
                    balanceAmount === 0
                        ? "PAID"
                        : paidAmount > 0
                            ? "PARTIALLY_PAID"
                            : "UNPAID",
                payments
            }
        });

    } catch (error) {
        console.error("Get Payments By Invoice Error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch invoice payment history."
        });
    }
};
