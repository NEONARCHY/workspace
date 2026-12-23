import type { WorkspaceRuntime } from "@yuksalish/contracts";
import { getApiBaseUrl, initializeApiOrigin } from "./api-origin";
import { workspacePlatform } from "./platform-adapter";
import { acceptWorkspaceRuntime, failWorkspaceRuntime, verifyWorkspaceRuntime, WorkspaceRuntimeError } from "./workspace-runtime";

let pending: Promise<WorkspaceRuntime> | undefined;
export function reloadWorkspaceRuntime(): Promise<WorkspaceRuntime> {
  if (pending) return pending;
  pending = (async () => {
    await initializeApiOrigin();
    const origin = getApiBaseUrl();
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(`${origin}/api/v1/runtime`, { cache: "no-store", signal: controller.signal,
        credentials: workspacePlatform.kind === "web" ? "same-origin" : "omit", headers: { Accept: "application/json" } });
      if (!response.ok) {
        const result: { detail?: { code?: string } } | null = await response.json().catch(() => null);
        if (result?.detail?.code === "box_access_suspended") {
          throw new WorkspaceRuntimeError("box_access_suspended", "Доступ к Spacy приостановлен владельцем платформы.");
        }
        if (result?.detail?.code === "box_license_unavailable") {
          throw new WorkspaceRuntimeError("box_license_unavailable", "Для работы Spacy нужно подключение к серверу лицензий.");
        }
        throw new Error("Не удалось проверить рабочее пространство компании. Повторите подключение.");
      }
      const runtime = verifyWorkspaceRuntime(await response.json(), origin);
      if (getApiBaseUrl() !== origin) throw new Error("Адрес компании изменился. Повторите подключение.");
      acceptWorkspaceRuntime(runtime);
      return runtime;
    } finally { window.clearTimeout(timer); }
  })().catch((error: unknown) => { failWorkspaceRuntime(error); throw error; }).finally(() => { pending = undefined; });
  return pending;
}
