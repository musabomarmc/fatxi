import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const API = process.env.VITE_API_TARGET || "http://localhost:4000";
// Code shared with the API (single source of truth), e.g. shared/preferences.js.
const SHARED = fileURLToPath(new URL("../shared", import.meta.url));

export default defineConfig({
    plugins: [react(), tailwindcss()],
    resolve: { alias: { "@shared": SHARED } },
    server: {
        fs: { allow: [".", SHARED] },
        // Same-origin in development too, so httpOnly cookies and CSRF work exactly like production.
        proxy: {
            "/api": { target: API, changeOrigin: false },
            "/uploads": { target: API, changeOrigin: false },
        },
    },
    build: {
        target: "es2022",
        sourcemap: false,
        chunkSizeWarningLimit: 600,
    },
    test: {
        environment: "jsdom",
        pool: "threads", // the default forks pool starts slowly on Windows and can time out
        globals: true,
        setupFiles: ["./src/test/setup.js"],
        css: false,
    },
});
