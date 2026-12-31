
import express from "express";

import {
    createInvoice,
    getAllInvoices,
    getInvoiceById,
    addInvoiceItem,
    removeInvoiceItem,
    updateInvoiceDiscount,
    getGSTSettings,
    updateGSTSettings,
    cancelInvoice
} from "../controllers/invoiceController.js";

import protect from "../middleware/authMiddleware.js";

const router = express.Router();

// All invoice routes require authentication
router.use(protect);

// Create Invoice
router.post("/", createInvoice);

// Get All Invoices
router.get("/", getAllInvoices);
// Get GST Settings
router.get("/gst-settings", getGSTSettings);
router.put("/gst-settings", updateGSTSettings);
// Get Invoice Details
router.get("/:id", getInvoiceById);

// Add Invoice Item
router.post("/:id/items", addInvoiceItem);

// Remove Invoice Item
router.delete("/:id/items/:itemId", removeInvoiceItem);

// Update Invoice Discount
router.put("/:id/discount", updateInvoiceDiscount);

// Cancel Invoice
router.put("/:id/cancel", cancelInvoice);


export default router;
