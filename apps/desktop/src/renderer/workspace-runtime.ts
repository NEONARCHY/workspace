import { moduleKeys, type EffectiveModuleAccess, type WorkspaceRuntime } from "@yuksalish/contracts";

export const privateWorkspaceModules = new Set<string>([
  "assistant", "ai_referent", "ai_hisobot", "ai_monthly_reports", "survey_analytics", "telegram_access", "members",
]);
export const isSaasBuild = () => import.meta.env.VITE_WORKSPACE_SAAS === "true";
export const subscriptionReadOnlyMessage = "Подписка завершена. Доступен просмотр и скачивание существующих файлов. Изменения временно недоступны.";
export interface RuntimeSnapshot {
  readonly runtime?: WorkspaceRuntime;
  readonly receivedAt?: number;
  readonly error?: string;
  readonly boxBlocked?: boolean;
}
let snapshot: RuntimeSnapshot = {};
const listeners = new Set<() => void>();
export const getRuntimeSnapshot = () => snapshot;
export function workspaceDisplayName(): string {
  return isSaasBuild() && snapshot.runtime ? `${snapshot.runtime.branding.companyName} · ${snapshot.runtime.branding.productName}` : "Yuksalish Workspace";
}
export function clearWorkspaceRuntime(): void { publish({}); }
export const subscribeRuntime = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
function publish(next: RuntimeSnapshot): void { snapshot = next; listeners.forEach(listener => listener()); }

function object(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null; }
function text(value: unknown): value is string { return typeof value === "string" && value.trim().length > 0; }
function date(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
}

/** SaaS builds never silently adopt a standalone or a different company's server. */
export function verifyWorkspaceRuntime(value: unknown, expectedOrigin: string): WorkspaceRuntime {
  if (!object(value) || value.deploymentMode !== "saas" || !object(value.tenant) || !object(value.branding)
    || !text(value.tenant.id) || !text(value.tenant.slug) || value.tenant.origin !== expectedOrigin
    || !text(value.branding.productName) || !text(value.branding.companyName)
    || !(value.branding.logoUrl === null || text(value.branding.logoUrl))
    || !date(value.serverNow) || !(value.subscriptionExpiresAt === null || date(value.subscriptionExpiresAt))
    || (value.onlineLicenseRequired !== undefined && typeof value.onlineLicenseRequired !== "boolean")
    || typeof value.readOnly !== "boolean" || !Array.isArray(value.entitledModules)
    || !value.entitledModules.every(text) || !Number.isSafeInteger(value.revision) || Number(value.revision) < 0) {
    throw new Error("Не удалось подтвердить рабочее пространство компании. Проверьте адрес и повторите подключение.");
  }
  const origin = new URL(expectedOrigin);
  if (origin.origin !== expectedOrigin || origin.username || origin.password
    || !(origin.protocol === "https:" || (import.meta.env.DEV && ["localhost", "127.0.0.1"].includes(origin.hostname)))) {
    throw new Error("Рабочее пространство компании требует защищённый адрес сервера.");
  }
  if (value.branding.logoUrl !== null) {
    const logo = new URL(value.branding.logoUrl as string, expectedOrigin);
    if (logo.origin !== expectedOrigin || logo.username || logo.password) throw new Error("Сервер вернул неподтверждённый логотип компании.");
  }
  return value as unknown as WorkspaceRuntime;
}

export function acceptWorkspaceRuntime(runtime: WorkspaceRuntime, receivedAt = Date.now()): void {
  if (snapshot.runtime && (snapshot.runtime.tenant?.id !== runtime.tenant?.id || runtime.revision < snapshot.runtime.revision)) return;
  publish({ runtime, receivedAt });
}
export function failWorkspaceRuntime(error: unknown): void {
  const boxBlocked = error instanceof WorkspaceRuntimeError
    && (error.code === "box_access_suspended" || error.code === "box_license_unavailable");
  publish({ ...snapshot, boxBlocked, error: error instanceof Error ? error.message : "Не удалось проверить подписку компании." });
}
export function runtimeReadOnly(state = snapshot, now = Date.now()): boolean {
  if (!isSaasBuild()) return false;
  if (!state.runtime || state.error || state.runtime.readOnly) return true;
  const expires = state.runtime.subscriptionExpiresAt;
  return expires !== null && Date.parse(expires) <= Date.parse(state.runtime.serverNow) + Math.max(0, now - (state.receivedAt ?? now));
}
export function markRuntimeReadOnly(): void {
  if (snapshot.runtime) publish({ ...snapshot, runtime: { ...snapshot.runtime, readOnly: true } });
}
export function expireWorkspaceRuntime(): void {
  if (snapshot.runtime && !snapshot.runtime.readOnly && runtimeReadOnly()) markRuntimeReadOnly();
}
export function effectiveRuntimeModules(access: readonly EffectiveModuleAccess[], state = snapshot): readonly EffectiveModuleAccess[] {
  if (!isSaasBuild()) return access;
  const byKey = new Map(access.map(item => [item.moduleKey, item.permissions]));
  const entitled = new Set(state.runtime?.entitledModules ?? []);
  const readOnly = runtimeReadOnly(state);
  return moduleKeys.map(moduleKey => {
    const permissions = byKey.get(moduleKey);
    const view = Boolean(permissions?.view && entitled.has(moduleKey) && !privateWorkspaceModules.has(moduleKey));
    return { moduleKey, permissions: { view, create: view && !readOnly && Boolean(permissions?.create),
      edit: view && !readOnly && Boolean(permissions?.edit), approve: view && !readOnly && Boolean(permissions?.approve),
      admin: view && !readOnly && Boolean(permissions?.admin) } };
  });
}

export class WorkspaceRuntimeError extends Error {
  constructor(
    readonly code: "subscription_read_only" | "runtime_unverified" | "box_access_suspended" | "box_license_unavailable",
    message: string,
  ) {
    super(message);
    this.name = "WorkspaceRuntimeError";
  }
}
/** Keep account security available; invitations and managed employee actions remain business writes. */
export function isRuntimeSecurityMutation(path: string, method: string): boolean {
  if (method === "POST" && /^\/auth\/(?:web\/)?(?:login|refresh|logout|password-resets\/complete)$/.test(path)) return true;
  if (method === "PUT" && ["/auth/password", "/auth/admin-mode"].includes(path)) return true;
  if (method === "POST" && ["/auth/totp/setup", "/auth/totp/confirm"].includes(path)) return true;
  return method === "DELETE" && (path === "/auth/totp" || /^\/auth\/sessions\/[^/]+$/.test(path));
}
export function assertRuntimeMutationAllowed(url: string, method: string): void {
  if (!isSaasBuild() || ["GET", "HEAD", "OPTIONS"].includes(method)) return;
  const path = new URL(url).pathname.replace(/^\/api\/v1/, "");
  if (method === "POST" && path === "/hr/talent-pool/search") return;
  if (isRuntimeSecurityMutation(path, method) && snapshot.runtime) return;
  if (!snapshot.runtime) throw new WorkspaceRuntimeError("runtime_unverified", "Сначала подтвердите рабочее пространство компании.");
  if (runtimeReadOnly()) throw new WorkspaceRuntimeError("subscription_read_only", subscriptionReadOnlyMessage);
}
