import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@fluentui/react-components";
import { WorkspaceFluentProvider } from "./WorkspaceFluentProvider";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { reloadWorkspaceRuntime } from "./workspace-runtime-api";
import { expireWorkspaceRuntime, failWorkspaceRuntime, getRuntimeSnapshot, isSaasBuild, subscribeRuntime } from "./workspace-runtime";

export function useWorkspaceRuntime() { return useSyncExternalStore(subscribeRuntime, getRuntimeSnapshot); }
export function WorkspaceRuntimeProvider({ children }: { readonly children: ReactNode }) {
  const state = useWorkspaceRuntime();
  const requiresLicense = Boolean(state.runtime?.onlineLicenseRequired || state.boxBlocked);
  useEffect(() => {
    if (!isSaasBuild()) return;
    const reload = () => { void reloadWorkspaceRuntime().catch(() => undefined); };
    reload();
    const interval = window.setInterval(reload, requiresLicense ? 5_000 : 60_000);
    const visible = () => { if (document.visibilityState === "visible") { expireWorkspaceRuntime(); reload(); } };
    const offline = () => {
      if (requiresLicense) failWorkspaceRuntime(new Error("Для работы Spacy нужно подключение к интернету."));
    };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", reload);
    window.addEventListener("offline", offline);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("online", reload);
      window.removeEventListener("offline", offline);
    };
  }, [requiresLicense]);
  useEffect(() => {
    if (!isSaasBuild() || !state.runtime?.subscriptionExpiresAt || state.runtime.readOnly) return;
    const remaining = Date.parse(state.runtime.subscriptionExpiresAt) - Date.parse(state.runtime.serverNow)
      - Math.max(0, Date.now() - (state.receivedAt ?? Date.now()));
    const timer = window.setTimeout(expireWorkspaceRuntime, Math.max(0, Math.min(remaining, 2_147_483_647)));
    return () => window.clearTimeout(timer);
  }, [state]);
  useEffect(() => { if (isSaasBuild() && state.runtime) document.title = `${state.runtime.branding.companyName} · ${state.runtime.branding.productName}`; }, [state.runtime]);
  if (isSaasBuild() && (!state.runtime || (requiresLicense && state.error))) return <WorkspaceFluentProvider><main className="workspace-runtime-gate" aria-busy={!state.error}>
    <WorkspaceNotice tone={state.error ? "error" : "info"} actions={state.error ? <Button onClick={() => void reloadWorkspaceRuntime().catch(() => undefined)}>Повторить подключение</Button> : undefined}>
      {state.error ?? "Подключаем рабочее пространство компании…"}
    </WorkspaceNotice></main></WorkspaceFluentProvider>;
  return children;
}
