import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EffectiveModuleAccess, WorkspaceRuntime } from "@yuksalish/contracts";

const descriptor = (patch: Partial<WorkspaceRuntime> = {}): WorkspaceRuntime => ({
  deploymentMode: "saas", tenant: { id: "company-a", slug: "company-a", origin: "https://company-a.example.test" },
  branding: { companyName: "Company A", productName: "Workspace", logoUrl: null },
  serverNow: "2026-12-14T09:00:00Z", subscriptionExpiresAt: "2026-12-14T10:00:00Z", readOnly: false,
  entitledModules: ["tasks", "messenger", "assistant", "ai_referent", "ai_hisobot", "ai_monthly_reports", "survey_analytics", "telegram_access", "members"], revision: 1, ...patch,
});
const allPermissions = { view: true, create: true, edit: true, approve: true, admin: true };
beforeEach(() => { vi.resetModules(); vi.stubEnv("VITE_WORKSPACE_SAAS", "true"); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("company runtime policy", () => {
  it("requires an exact company origin, complete policy and local logo", async () => {
    const { verifyWorkspaceRuntime } = await import("./workspace-runtime");
    expect(verifyWorkspaceRuntime(descriptor(), "https://company-a.example.test")).toEqual(descriptor());
    expect(() => verifyWorkspaceRuntime(descriptor(), "https://company-b.example.test")).toThrow();
    expect(() => verifyWorkspaceRuntime(descriptor({ deploymentMode: "standalone", tenant: null }), "https://company-a.example.test")).toThrow();
    expect(() => verifyWorkspaceRuntime(descriptor({ branding: { companyName: "A", productName: "Workspace", logoUrl: "https://other.example.test/logo" } }), "https://company-a.example.test")).toThrow();
    expect(() => verifyWorkspaceRuntime(descriptor({ revision: -1 }), "https://company-a.example.test")).toThrow();
    expect(() => verifyWorkspaceRuntime(descriptor({ serverNow: "invalid" }), "https://company-a.example.test")).toThrow();
  });
  it("intersects complete administrator permissions and excludes private Yuksalish modules", async () => {
    const runtime = await import("./workspace-runtime");
    runtime.acceptWorkspaceRuntime(descriptor());
    const access = ["tasks", "messenger", "projects", ...runtime.privateWorkspaceModules].map(moduleKey => ({ moduleKey, permissions: allPermissions })) as EffectiveModuleAccess[];
    const effective = runtime.effectiveRuntimeModules(access);
    expect(effective.find(item => item.moduleKey === "tasks")?.permissions).toEqual(allPermissions);
    expect(effective.filter(item => item.permissions.view).map(item => item.moduleKey).sort()).toEqual(["messenger", "tasks"]);
    runtime.acceptWorkspaceRuntime(descriptor({ readOnly: true, revision: 2 }));
    expect(runtime.effectiveRuntimeModules(access).find(item => item.moduleKey === "tasks")?.permissions).toEqual({ ...allPermissions, create: false, edit: false, approve: false, admin: false });
  });
  it("expires using server time despite a different local clock, and accepts renewal", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
    const runtime = await import("./workspace-runtime");
    runtime.acceptWorkspaceRuntime(descriptor({ subscriptionExpiresAt: "2026-12-14T09:01:00Z" }));
    expect(runtime.runtimeReadOnly()).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(runtime.runtimeReadOnly()).toBe(true);
    runtime.expireWorkspaceRuntime();
    expect(runtime.getRuntimeSnapshot().runtime?.readOnly).toBe(true);
    runtime.acceptWorkspaceRuntime(descriptor({ revision: 2, serverNow: "2026-12-14T09:01:00Z" }));
    expect(runtime.runtimeReadOnly()).toBe(false);
    runtime.acceptWorkspaceRuntime(descriptor({ revision: 1, readOnly: true }));
    expect(runtime.runtimeReadOnly()).toBe(false);
  });
  it("blocks unverified/domain writes, permits existing-file reads and account security", async () => {
    const runtime = await import("./workspace-runtime");
    const endpoint = (path: string) => `https://company-a.example.test/api/v1${path}`;
    expect(() => runtime.assertRuntimeMutationAllowed(endpoint("/auth/login"), "POST")).toThrow("Сначала подтвердите");
    runtime.acceptWorkspaceRuntime(descriptor({ readOnly: true }));
    for (const [method, path] of [["GET", "/attachments/file/content"], ["POST", "/auth/web/refresh"], ["POST", "/auth/logout"], ["PUT", "/auth/password"], ["POST", "/auth/totp/setup"], ["DELETE", "/auth/sessions/own-device"]]) {
      expect(() => runtime.assertRuntimeMutationAllowed(endpoint(path!), method!)).not.toThrow();
    }
    for (const path of ["/tasks", "/runtime/branding", "/auth/invitations/accept", "/auth/web/invitations/accept", "/auth/invitations", "/auth/password-resets"]) {
      expect(() => runtime.assertRuntimeMutationAllowed(endpoint(path), "POST")).toThrow(runtime.subscriptionReadOnlyMessage);
    }
  });
  it("preserves legacy permissions and makes no policy mandatory without the build opt-in", async () => {
    vi.stubEnv("VITE_WORKSPACE_SAAS", "false");
    const runtime = await import("./workspace-runtime");
    const access: EffectiveModuleAccess[] = [{ moduleKey: "assistant", permissions: allPermissions }];
    expect(runtime.effectiveRuntimeModules(access)).toBe(access);
    expect(runtime.runtimeReadOnly()).toBe(false);
    expect(() => runtime.assertRuntimeMutationAllowed("https://standalone.example.test/api/v1/tasks", "POST")).not.toThrow();
  });
  it("retains structured subscription errors without treating them as authentication failures", async () => {
    const runtime = await import("./workspace-runtime");
    runtime.acceptWorkspaceRuntime(descriptor());
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ detail: { code: "subscription_read_only", message: "Подписка завершена" } }, { status: 403 })));
    const api = await import("./workspace-api");
    let failure: unknown;
    try { await api.updateOrganizationBranding("token", "New name"); } catch (error) { failure = error; }
    expect(failure).toMatchObject({ status: 403, code: "subscription_read_only", message: "Подписка завершена" });
    expect(runtime.runtimeReadOnly()).toBe(true);
    expect(api.isAuthenticationRejection(failure)).toBe(false);
    expect(api.isAuthenticationRejection(new api.ApiHttpError(403, "Disabled", "feature_disabled"))).toBe(false);
    expect(api.isAuthenticationRejection(new api.ApiHttpError(401, "Expired"))).toBe(true);
    expect(api.isAuthenticationRejection(new api.ApiHttpError(403, "Revoked"))).toBe(true);
  });
  it("enforces readonly at the request helper while existing files and refresh remain available", async () => {
    const runtime = await import("./workspace-runtime");
    runtime.acceptWorkspaceRuntime(descriptor({ readOnly: true }));
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => String(input).includes("/attachments/")
      ? new Response("existing file", { headers: { "Content-Type": "application/octet-stream" } }) : Response.json({ accessToken: "renewed" }));
    vi.stubGlobal("fetch", fetchMock);
    const api = await import("./workspace-api");
    await expect(api.updateOrganizationBranding("token", "Blocked")).rejects.toMatchObject({ code: "subscription_read_only" });
    expect(fetchMock).not.toHaveBeenCalled();
    const download = await api.downloadWorkspaceAttachment("token", "existing-file");
    expect(download).toBeInstanceOf(Blob);
    expect(download.size).toBe(13);
    await expect(api.refreshAuthentication("refresh-token")).resolves.toMatchObject({ accessToken: "renewed" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
