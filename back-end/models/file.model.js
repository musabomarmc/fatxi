import mongoose from "mongoose";

/**
 * Metadata for every stored file. The bytes live in the storage driver (services/storage);
 * this record decides who may read them.
 *   visibility "public"  → anyone with the id (ids are unguessable ObjectIds) — e.g. avatars
 *   visibility "private" → the owner, or users with the "files:read-any" permission
 */
const fileSchema = new mongoose.Schema(
    {
        owner: { type: mongoose.Schema.Types.ObjectId, ref: "users", required: true, index: true },
        purpose: { type: String, required: true, maxlength: 40 }, // e.g. "avatar", "attachment"
        key: { type: String, required: true, unique: true }, // storage key, never shown to clients
        filename: { type: String, maxlength: 200, default: "" }, // sanitized original name, for downloads
        mimeType: { type: String, required: true },
        size: { type: Number, required: true },
        width: Number,
        height: Number,
        visibility: { type: String, enum: ["public", "private"], default: "private" },
    },
    { timestamps: true }
);

export const File = mongoose.model("files", fileSchema);
