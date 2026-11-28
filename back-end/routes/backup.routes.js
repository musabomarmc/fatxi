import { Router } from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { requireAuth, requirePermission, requireRecentAuth } from "../middleware/auth.js";
import { limits } from "../middleware/security.js";
import { validate } from "../middleware/validate.js";
import { audit } from "../services/audit.service.js";
import { backupExists, backupStatus, backupStream, createBackup, deleteBackup, isValidName, listBackups, nextAutomaticAt, pruneAutomatic, restoreFromFile } from "../services/backup.service.js";
import { displayNameOf } from "../services/backup.helpers.js";
import { AppError, notFound } from "../utils/AppError.js";
import path from "node:path";

/**
 * /api/admin/backups — super admin only (system:backup). Backups hold everything, including
 * password hashes, so they are never available to anyone else.
 */
const router = Router();
router.use(requireAuth, requirePermission("system:backup"));
const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });
const nameParam = z.object({ name: z.string().refine(isValidName, "Unknown backup") });
const wrap = (err) => (err?.status ? new AppError(err.status, err.code ?? "BACKUP_ERROR", err.message) : err);

router.get("/", async (req, res) => {
    ok(res, {
        items: await listBackups(),
        running: backupStatus(),
        settings: { automatic: env.backup.auto, keep: env.backup.keep, folder: path.resolve(env.backup.dir), nextAutomaticAt: await nextAutomaticAt() },
    });
});

router.post("/", limits.write, async (req, res) => {
    try {
        const meta = await createBackup({ kind: "manual", by: displayNameOf(req.user) });
        await audit(req, "system.backup.create", { meta: { backup: meta.name, sizeBytes: meta.sizeBytes, documents: meta.documents, files: meta.files } });
        ok(res, { backup: meta }, 201);
    } catch (err) {
        throw wrap(err);
    }
});

router.get("/:name/download", requireRecentAuth, validate({ params: nameParam }), async (req, res) => {
    const { name } = req.valid.params;
    if (!(await backupExists(name))) throw notFound("Backup not found");
    await audit(req, "system.backup.download", { meta: { backup: name } });
    res.setHeader("Content-Type", "application/gzip");
    res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
    backupStream(name).pipe(res);
});

router.delete("/:name", limits.write, requireRecentAuth, validate({ params: nameParam }), async (req, res) => {
    const { name } = req.valid.params;
    if (!(await backupExists(name))) throw notFound("Backup not found");
    await deleteBackup(name);
    await audit(req, "system.backup.delete", { meta: { backup: name } });
    ok(res, { deleted: name });
});

/**
 * Restore: a safety backup of the CURRENT data is made first, then the chosen backup replaces it.
 * Requires typing RESTORE. Everyone (including you) signs in again afterwards.
 */
router.post("/:name/restore", limits.write, requireRecentAuth, validate({ params: nameParam, body: z.object({ confirm: z.literal("RESTORE", { message: "Type RESTORE to confirm" }) }) }), async (req, res) => {
    const { name } = req.valid.params;
    if (!(await backupExists(name))) throw notFound("Backup not found");
    try {
        const safety = await createBackup({ kind: "before-restore", by: displayNameOf(req.user) });
        const result = await restoreFromFile(path.join(path.resolve(env.backup.dir), name));
        await audit(req, "system.backup.restore", { meta: { backup: name, safetyBackup: safety.name, documents: result.documents, files: result.files } }).catch(() => {});
        ok(res, { ...result, safetyBackup: safety.name });
    } catch (err) {
        throw wrap(err);
    }
});

/** Apply the retention rule now (also runs after every automatic backup). */
router.post("/prune", limits.write, async (req, res) => {
    await pruneAutomatic();
    ok(res, { items: await listBackups() });
});

export default router;
