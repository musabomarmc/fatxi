import mongoose from "mongoose";
import { deviceSchema } from "./session.model.js";

const pushSubscriptionSchema = new mongoose.Schema(
    {
        user: { type: mongoose.Schema.Types.ObjectId, ref: "users", required: true, index: true },
        endpoint: { type: String, required: true, unique: true },
        keys: { p256dh: { type: String, required: true }, auth: { type: String, required: true } },
        device: deviceSchema,
        lastSuccessAt: Date,
    },
    { timestamps: true }
);

export const PushSubscription = mongoose.model("push_subscriptions", pushSubscriptionSchema);
