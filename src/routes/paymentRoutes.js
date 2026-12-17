
import express from "express";

import {
    createPayment,
     getAllPayments,
    getPaymentsByInvoice
} from "../controllers/paymentController.js";

import protect from "../middleware/authMiddleware.js";

const router = express.Router();

// Authentication required
router.use(protect);

// Create Payment
router.post("/", createPayment);

// Get All Payments
router.get("/", getAllPayments);

// Get Invoice Payment History
router.get("/invoice/:invoiceId", getPaymentsByInvoice);

export default router;
