// @ts-check
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

/**
 * Local-disk storage driver. Keys are generated server-side and confined to the root directory.
 * @param {string} dir
 * @returns {import("../../types.js").StorageDriver & { root: string }}
 */
export function createLocalDriver(dir) {
    const root = path.resolve(dir);
    /** @param {string} key */
    const resolve = (key) => {
        if (!/^[a-z0-9/_-]+\.[a-z0-9]+$/i.test(key)) throw new Error("Invalid storage key");
        const full = path.resolve(root, key);
        if (!full.startsWith(root + path.sep)) throw new Error("Invalid storage key");
        return full;
    };
    return {
        root,
        async put(/** @type {string} */ key, /** @type {Buffer} */ buffer) {
            const full = resolve(key);
            await fsp.mkdir(path.dirname(full), { recursive: true });
            await fsp.writeFile(full, buffer, { flag: "wx" }); // never overwrite
        },
        stream(/** @type {string} */ key) {
            return fs.createReadStream(resolve(key));
        },
        async remove(/** @type {string} */ key) {
            await fsp.rm(resolve(key), { force: true });
        },
    };
}
