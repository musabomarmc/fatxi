import mongoose from "mongoose";

const deviceSchema = { browser: String, os: String, type: { type: String }, label: String };

/** One row per signed-in device. Refresh tokens are stored only as SHA-256 hashes. */
const sessionSchema = new mongoose.Schema(
    {
        user: { type: mongoose.Schema.Types.ObjectId, ref: "users", required: true, index: true },
        tokenHash: { type: String, required: true },
        previousTokenHash: { type: String },
        rotatedAt: { type: Date }, // when previousTokenHash was superseded (reuse grace window)
        persistent: { type: Boolean, default: false },
        ip: String,
        userAgent: String,
        device: deviceSchema,
        method: { type: String, enum: ["password", "google"], default: "password" },
        lastUsedAt: { type: Date, default: Date.now },
        // Step-up: when the password (or a 2FA code) was last re-entered on this device. Sensitive actions
        // need it to be recent (REAUTH_MINUTES); being signed in alone is not enough.
        reauthAt: { type: Date, default: null },
        expiresAt: { type: Date, required: true },
        revokedAt: { type: Date, default: null },
        revokedReason: String,
    },
    { timestamps: true }
);

// MongoDB removes expired sessions automatically.
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Session = mongoose.model("sessions", sessionSchema);
export { deviceSchema };
