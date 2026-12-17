
import express from "express";

import {
    createInvoice,
    getAllInvoices,
    getInvoiceById
} from "../controllers/invoiceController.js";

import protect from "../middleware/authMiddleware.js";

const router = express.Router();

// All invoice routes require authentication
router.use(protect);

// Create Invoice
router.post("/", createInvoice);

// Get All Invoices
router.get("/", getAllInvoices);

// Get Invoice Details
router.get("/:id", getInvoiceById);

export default router;
