import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router-dom";
import "./index.css";
import "./i18n/index.js";
import { ToastProvider } from "./providers/ToastProvider.jsx";
import { ConfigProvider } from "./providers/ConfigProvider.jsx";
import { AuthProvider } from "./providers/AuthProvider.jsx";
import { PreferencesProvider } from "./providers/PreferencesProvider.jsx";
import { createRouter } from "./App.jsx";

const router = createRouter();

createRoot(document.getElementById("root")).render(
    <StrictMode>
        <ToastProvider>
            <ConfigProvider>
            <AuthProvider>
                <PreferencesProvider>
                    <RouterProvider router={router} />
                </PreferencesProvider>
            </AuthProvider>
            </ConfigProvider>
        </ToastProvider>
    </StrictMode>
);
