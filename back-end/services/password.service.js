import bcrypt from "bcrypt";
import { env } from "../config/env.js";

export const BCRYPT_COST = env.isTest ? 4 : 12;
export const hashPassword = (pw) => bcrypt.hash(pw, BCRYPT_COST);
export const verifyPassword = (pw, hash) => bcrypt.compare(pw, hash);
export const needsRehash = (hash) => bcrypt.getRounds(hash) < BCRYPT_COST;

// Compared against when an email doesn't exist, so response time doesn't reveal which emails are registered.
const DUMMY_HASH = bcrypt.hashSync("dummy-password-for-timing", BCRYPT_COST);
export const burnTime = (pw) => bcrypt.compare(pw, DUMMY_HASH);
