import { Router } from "express";
import { z } from "zod";
import { File } from "../models/file.model.js";
import { optionalAuth } from "../middleware/auth.js";
import { fields, validate } from "../middleware/validate.js";
import { canReadFile } from "../services/file.service.js";
import { storage } from "../services/storage/index.js";
import { notFound } from "../utils/AppError.js";
import { logger } from "../utils/logger.js";

const router = Router();

/** Serve a stored file after checking its visibility. Unauthorized reads look like 404s. */
router.get("/:id", optionalAuth, validate({ params: z.object({ id: fields.objectId }) }), async (req, res) => {
    const file = await File.findById(req.valid.params.id).lean();
    if (!file || !canReadFile(file, req.user)) throw notFound("File not found");

    res.setHeader("Content-Type", file.mimeType);
    res.setHeader("Content-Length", file.size);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    res.setHeader("Cache-Control", file.visibility === "public" ? "public, max-age=31536000, immutable" : "private, max-age=300");
    if (file.filename) res.setHeader("Content-Disposition", `inline; filename="${file.filename.replace(/[^\w.-]/g, "_")}"`);

    const stream = storage.stream(file.key);
    stream.on("error", (err) => {
        logger.error("Stored file missing", { file: String(file._id), err });
        if (!res.headersSent) res.status(404).end();
        else res.destroy();
    });
    stream.pipe(res);
});

export default router;
