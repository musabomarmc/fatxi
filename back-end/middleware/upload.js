import multer from "multer";
import { badRequest } from "../utils/AppError.js";

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

/**
 * Single-file upload held in memory (never written to disk as uploaded).
 * The MIME check here is only a first filter — services must validate the actual bytes
 * (saveImage() decodes every image).
 *
 *   router.post("/x", uploadSingle({ field: "file", maxBytes: 5 * 1024 * 1024, types: IMAGE_TYPES }), handler)
 */
export const uploadSingle = ({ field = "file", maxBytes = 5 * 1024 * 1024, types = IMAGE_TYPES } = {}) =>
    multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: maxBytes, files: 1, fields: 5 },
        fileFilter: (req, file, cb) => (types.includes(file.mimetype) ? cb(null, true) : cb(badRequest(`Allowed file types: ${types.map((t) => t.split("/")[1]).join(", ")}`))),
    }).single(field);
