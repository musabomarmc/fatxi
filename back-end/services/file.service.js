import sharp from "sharp";
import { can } from "../config/permissions.js";
import { File } from "../models/file.model.js";
import { badRequest } from "../utils/AppError.js";
import { randomToken } from "../utils/crypto.js";
import { logger } from "../utils/logger.js";
import { storage } from "./storage/index.js";

// libvips' file cache keeps handles open (blocks deletes on Windows) and adds memory pressure.
sharp.cache(false);

export const publicFileUrl = (fileId) => (fileId ? `/api/files/${fileId}` : null);

/**
 * Store an uploaded image. It is decoded and re-encoded (rejecting anything that isn't really
 * an image regardless of its claimed type), auto-rotated, stripped of metadata (EXIF/GPS),
 * resized and saved as WebP under a random key. The original bytes are never stored.
 */
export async function saveImage(buffer, { owner, purpose, width, height, visibility = "private", fit = "cover" }) {
    let meta;
    try {
        meta = await sharp(buffer).metadata();
    } catch {
        throw badRequest("That file isn't a valid image");
    }
    if (!meta.width || !meta.height || meta.width * meta.height > 40_000_000) throw badRequest("Image dimensions are not supported");

    const out = await sharp(buffer, { animated: false })
        .rotate()
        .resize(width, height, { fit, position: "attention", withoutEnlargement: fit !== "cover" })
        .webp({ quality: 85 })
        .toBuffer({ resolveWithObject: true });

    const key = `${purpose}/${randomToken(18)}.webp`;
    await storage.put(key, out.data);
    return File.create({ owner, purpose, key, mimeType: "image/webp", size: out.info.size, width: out.info.width, height: out.info.height, visibility });
}

/** Delete metadata and bytes. Safe to call with null. */
export async function deleteFile(fileId) {
    if (!fileId) return;
    const file = await File.findById(fileId);
    if (!file) return;
    await storage.remove(file.key).catch((err) => logger.warn("Failed to remove stored file", { err }));
    await file.deleteOne();
}

export async function deleteFilesOwnedBy(userId) {
    const files = await File.find({ owner: userId });
    await Promise.all(files.map((f) => deleteFile(f._id)));
}

/** Read access rule (see models/file.model.js). */
export const canReadFile = (file, user) => file.visibility === "public" || (user && (String(file.owner) === String(user._id) || can(user, "files:read-any")));
