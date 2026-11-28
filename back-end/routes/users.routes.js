import { Router } from "express";
import { z } from "zod";
import { User } from "../models/user.model.js";
import { optionalAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { toProfileView } from "../services/privacy.service.js";
import { notFound } from "../utils/AppError.js";

const router = Router();

/**
 * View another user's profile by username or id, filtered by their privacy settings.
 * Profiles the viewer may not see return 404 (indistinguishable from "doesn't exist").
 */
router.get(
    "/:handle",
    optionalAuth,
    validate({ params: z.object({ handle: z.string().trim().toLowerCase().regex(/^[a-z0-9_.]{3,30}$|^[a-f0-9]{24}$/, "Invalid user") }) }),
    async (req, res) => {
        const { handle } = req.valid.params;
        const target = await User.findOne(/^[a-f0-9]{24}$/.test(handle) ? { _id: handle } : { username: handle });
        const view = target && toProfileView(target, req.user);
        if (!view) throw notFound("User not found");
        res.json({ success: true, data: { profile: view } });
    }
);

export default router;
