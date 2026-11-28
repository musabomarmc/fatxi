import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import { defineConfig, globalIgnores } from "eslint/config";

export default defineConfig([
    globalIgnores(["dist", "coverage"]),
    {
        files: ["**/*.{js,jsx}"],
        extends: [js.configs.recommended, reactHooks.configs.flat.recommended, reactRefresh.configs.vite],
        languageOptions: {
            ecmaVersion: "latest",
            globals: globals.browser,
            parserOptions: { ecmaFeatures: { jsx: true } },
        },
        rules: {
            "no-unused-vars": ["error", { varsIgnorePattern: "^_", argsIgnorePattern: "^_", ignoreRestSiblings: true }],
            // Provider/hook pairs intentionally live in one file; this rule only affects HMR granularity.
            "react-refresh/only-export-components": "off",
        },
    },
    { files: ["public/sw.js"], languageOptions: { globals: globals.serviceworker } },
    { files: ["vite.config.js"], languageOptions: { globals: globals.node } },
    { files: ["src/**/*.test.{js,jsx}", "src/test/**"], languageOptions: { globals: { ...globals.browser, ...globals.node, ...globals.vitest } } },
]);
