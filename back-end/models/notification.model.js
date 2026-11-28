import mongoose from "mongoose";
import { isNotificationCategory } from "../core/registry.js";

const notificationSchema = new mongoose.Schema(
    {
        user: { type: mongoose.Schema.Types.ObjectId, ref: "users", required: true },
        category: { type: String, required: true, validate: { validator: isNotificationCategory, message: "Unknown notification category" } },
        title: { type: String, required: true, maxlength: 140 },
        body: { type: String, maxlength: 500, default: "" },
        link: { type: String, maxlength: 300, default: null }, // in-app path only, e.g. "/settings/security"
        level: { type: String, enum: ["info", "success", "warning", "danger"], default: "info" },
        readAt: { type: Date, default: null },
    },
    { timestamps: true }
);

notificationSchema.index({ user: 1, createdAt: -1 });
notificationSchema.index({ user: 1, readAt: 1 });
// Keep notification history for 90 days.
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 });

export const Notification = mongoose.model("notifications", notificationSchema);
