/**
 * Support module: the contact-form ticket model and its categories/statuses.
 */
import mongoose from "mongoose";

export const TICKET_CATEGORIES = ["account", "technical", "billing", "feedback", "other"];
export const TICKET_STATUSES = ["open", "in_progress", "resolved"];

const supportTicketSchema = new mongoose.Schema(
    {
        user: { type: mongoose.Schema.Types.ObjectId, ref: "users", default: null },
        name: { type: String, maxlength: 120 },
        email: { type: String, required: true, maxlength: 200 },
        subject: { type: String, required: true, maxlength: 160 },
        category: { type: String, enum: TICKET_CATEGORIES, default: "other" },
        message: { type: String, required: true, maxlength: 5000 },
        status: { type: String, enum: TICKET_STATUSES, default: "open" },
    },
    { timestamps: true }
);

supportTicketSchema.index({ status: 1, createdAt: -1 });
supportTicketSchema.index({ user: 1 });

export const SupportTicket = mongoose.model("support_tickets", supportTicketSchema);
