import mongoose from "mongoose";
import { ACCOUNT_STATUSES, DEFAULT_ROLE, ROLES } from "../config/permissions.js";
import { DEFAULT_PREFERENCES as D, OPTIONS } from "../../shared/preferences.js";

export { ROLES };

// Per-category channel choices. Only categories the user changed are stored; defaults come
// from the registry (core/registry.js), so modules can add categories without a migration.
const channelSchema = new mongoose.Schema({ inApp: Boolean, email: Boolean, push: Boolean }, { _id: false });

const preferencesSchema = new mongoose.Schema(
    {
        // Appearance
        // Options and defaults come from shared/preferences.js (shared with the web app).
        // Appearance
        theme: { type: String, enum: OPTIONS.theme, default: D.theme },
        accent: { type: String, enum: OPTIONS.accent, default: D.accent },
        density: { type: String, enum: OPTIONS.density, default: D.density },
        motion: { type: String, enum: OPTIONS.motion, default: D.motion },
        sidebarCollapsed: { type: Boolean, default: D.sidebarCollapsed },
        // General / regional
        language: { type: String, enum: OPTIONS.language, default: D.language },
        timezone: { type: String, default: D.timezone },
        resolvedTimezone: { type: String, default: "UTC" }, // last device timezone, used for quiet hours
        dateFormat: { type: String, enum: OPTIONS.dateFormat, default: D.dateFormat },
        timeFormat: { type: String, enum: OPTIONS.timeFormat, default: D.timeFormat },
        weekStart: { type: String, enum: OPTIONS.weekStart, default: D.weekStart },
        // Notifications
        notifications: {
            inApp: { type: Boolean, default: D.notifications.inApp },
            email: { type: Boolean, default: D.notifications.email },
            push: { type: Boolean, default: D.notifications.push },
            sound: { type: Boolean, default: D.notifications.sound },
            dnd: {
                enabled: { type: Boolean, default: D.notifications.dnd.enabled },
                start: { type: String, default: D.notifications.dnd.start },
                end: { type: String, default: D.notifications.dnd.end },
            },
            categories: { type: Map, of: channelSchema, default: () => new Map() },
        },
        // Privacy — enforced by services/privacy.service.js wherever a profile is shown to others
        privacy: {
            profileVisibility: { type: String, enum: OPTIONS.profileVisibility, default: D.privacy.profileVisibility },
            showEmail: { type: Boolean, default: D.privacy.showEmail },
            activityStatus: { type: Boolean, default: D.privacy.activityStatus },
        },
        // Accessibility
        accessibility: {
            fontScale: { type: String, enum: OPTIONS.fontScale, default: D.accessibility.fontScale },
            underlineLinks: { type: Boolean, default: D.accessibility.underlineLinks },
            highContrast: { type: Boolean, default: D.accessibility.highContrast },
        },
    },
    { _id: false }
);

const codeSchema = new mongoose.Schema(
    { hash: String, expiresAt: Date, attempts: { type: Number, default: 0 } },
    { _id: false }
);

const userSchema = new mongoose.Schema(
    {
        firstName: { type: String, required: true, trim: true, maxlength: 60 },
        lastName: { type: String, trim: true, maxlength: 60, default: "" }, // optional: some customers have one name
        username: { type: String, trim: true, lowercase: true, maxlength: 30 },
        email: { type: String, required: true, unique: true, trim: true, lowercase: true },
        password: { type: String, required: true, select: false },
        // false for accounts created through Google with a random password
        passwordSet: { type: Boolean, default: true },
        passwordChangedAt: { type: Date },
        // Set for accounts given a starting password by staff: they must choose their own before anything else.
        mustChangePassword: { type: Boolean, default: false },
        role: { type: String, enum: ROLES, default: DEFAULT_ROLE },
        permissions: { type: [String], default: [] }, // granular extras, "resource:action"
        status: { type: String, enum: ACCOUNT_STATUSES, default: "active" }, // only "active" may sign in

        emailVerified: { type: Boolean, default: false }, // required before any sign-in
        emailVerifiedAt: { type: Date, default: null },
        // Email change in progress: the current email stays active until the new one is confirmed.
        pendingEmail: { type: String, trim: true, lowercase: true, default: null },
        emailChange: { type: codeSchema, select: false },
        emailVerification: { type: codeSchema, select: false }, // hashed single-use link token
        invitation: { type: codeSchema, select: false }, // hashed single-use invite token (staff accounts)
        invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: "users", default: null },
        passwordReset: { type: codeSchema, select: false },

        avatarFile: { type: mongoose.Schema.Types.ObjectId, ref: "files", default: null },
        bio: { type: String, maxlength: 280, default: "" },
        phone: { type: String, maxlength: 30, default: "" },
        location: { type: String, maxlength: 80, default: "" },
        website: { type: String, maxlength: 200, default: "" },

        googleId: { type: String, select: false },

        twoFactor: {
            enabled: { type: Boolean, default: false },
            secret: { type: String, select: false }, // AES-GCM encrypted
            pendingSecret: { type: String, select: false },
            recoveryCodes: { type: [String], select: false }, // HMAC hashes
            enabledAt: Date,
            lastStep: { type: Number, select: false }, // last accepted TOTP time step (replay protection)
        },

        // Devices this account has signed in from (hash of a random httpOnly device cookie). A sign-in from
        // any other device must be confirmed with an emailed code (or the 2FA code).
        trustedDevices: {
            type: [new mongoose.Schema({ hash: String, label: String, addedAt: Date, lastUsedAt: Date }, { _id: false })],
            default: [],
            select: false,
        },
        deviceCode: { type: codeSchema, select: false }, // "is this you?" code for a new device

        failedLogins: { type: Number, default: 0, select: false },
        lockUntil: { type: Date, select: false },
        lastLoginAt: Date,

        preferences: { type: preferencesSchema, default: () => ({}) },
    },
    { timestamps: true }
);

userSchema.index({ username: 1 }, { unique: true, partialFilterExpression: { username: { $type: "string" } } });
userSchema.index({ googleId: 1 }, { unique: true, partialFilterExpression: { googleId: { $type: "string" } } });
userSchema.index({ createdAt: -1 });
userSchema.index({ role: 1, status: 1 });

userSchema.virtual("fullName").get(function () {
    return `${this.firstName} ${this.lastName}`.trim();
});

// Collection name "users" is kept so existing data from the original project still works.
export const User = mongoose.model("users", userSchema);
