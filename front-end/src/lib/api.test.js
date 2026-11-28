import { beforeEach, describe, expect, test, vi } from "vitest";

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("API client", () => {
    let api, ApiError, onSessionExpired;
    beforeEach(async () => {
        vi.resetModules();
        document.cookie = "csrf_token=tok123";
        ({ api, ApiError, onSessionExpired } = await import("./api.js"));
    });

    test("sends the CSRF header and same-origin credentials on unsafe requests", async () => {
        const fetchMock = vi.fn().mockResolvedValue(json(200, { success: true, data: { ok: 1 } }));
        vi.stubGlobal("fetch", fetchMock);
        await expect(api.post("/x", { a: 1 })).resolves.toEqual({ ok: 1 });
        const [, init] = fetchMock.mock.calls[0];
        expect(init.headers["X-CSRF-Token"]).toBe("tok123");
        expect(init.credentials).toBe("same-origin");
        expect(init.body).toBe('{"a":1}');
    });

    test("refreshes once on 401 and retries the original request", async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(json(401, { success: false, error: { code: "UNAUTHORIZED", message: "x" } }))
            .mockResolvedValueOnce(json(200, { success: true, data: {} })) // /auth/refresh
            .mockResolvedValueOnce(json(200, { success: true, data: { me: 1 } }));
        vi.stubGlobal("fetch", fetchMock);
        await expect(api.get("/me/overview")).resolves.toEqual({ me: 1 });
        expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(["/api/me/overview", "/api/auth/refresh", "/api/me/overview"]);
    });

    test("notifies listeners when the session can't be refreshed", async () => {
        const fetchMock = vi.fn().mockResolvedValue(json(401, { success: false, error: { code: "UNAUTHORIZED", message: "Authentication required" } }));
        vi.stubGlobal("fetch", fetchMock);
        const expired = vi.fn();
        onSessionExpired(expired);
        await expect(api.get("/me/sessions")).rejects.toBeInstanceOf(ApiError);
        expect(expired).toHaveBeenCalledOnce();
    });

    test("exposes server field errors and a safe message", async () => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(400, { success: false, error: { code: "VALIDATION_ERROR", message: "Check fields", fields: { email: "Bad" } }, requestId: "r1" })));
        const err = await api.post("/auth/register", {}).catch((e) => e);
        expect(err.fields).toEqual({ email: "Bad" });
        expect(err.requestId).toBe("r1");
    });

    test("network failures become a friendly ApiError", async () => {
        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
        const err = await api.get("/health").catch((e) => e);
        expect(err.code).toBe("NETWORK");
    });

    test("withRetry retries transient failures but treats 401 as final", async () => {
        const { withRetry } = await import("./api.js");
        let calls = 0;
        const flaky = () => (++calls < 3 ? Promise.reject(new ApiError(429, "RATE_LIMITED", "busy")) : Promise.resolve("ok"));
        await expect(withRetry(flaky, { baseMs: 1 })).resolves.toBe("ok");
        expect(calls).toBe(3);
        calls = 0;
        const unauth = () => (++calls, Promise.reject(new ApiError(401, "UNAUTHORIZED", "no")));
        await expect(withRetry(unauth, { baseMs: 1 })).rejects.toMatchObject({ status: 401 });
        expect(calls).toBe(1);
    });
});
