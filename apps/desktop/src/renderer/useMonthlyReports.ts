import { useCallback, useEffect, useRef, useState } from "react";
import { loadAnnualReport, loadMonthlyReports } from "./workspace-api";

function useReportResource<T>(token: string | undefined, enabled: boolean, load: (token: string, signal: AbortSignal) => Promise<T>) {
  const [state, setState] = useState<{ token: string; data?: T; error?: string }>();
  const requests = useRef<{ generation: number; controller?: AbortController }>({ generation: 0 });
  const refresh = useCallback(async () => {
    if (!token || !enabled) return;
    requests.current.controller?.abort();
    const controller = new AbortController();
    requests.current.controller = controller;
    const current = ++requests.current.generation;
    try {
      const data = await load(token, controller.signal);
      if (!controller.signal.aborted && requests.current.generation === current) setState({ token, data });
    } catch (error) {
      if (!controller.signal.aborted && requests.current.generation === current) setState(previous => ({ token,
        data: previous?.token === token ? previous.data : undefined,
        error: error instanceof Error ? error.message : "Не удалось загрузить отчёты" }));
    } finally { if (requests.current.controller === controller) requests.current.controller = undefined; }
  }, [token, enabled, load]);
  useEffect(() => {
    if (!enabled || !token) return;
    const pending = requests.current;
    const visible = () => { if (document.visibilityState !== "hidden" && !pending.controller) void refresh(); };
    visible();
    const timer = window.setInterval(visible, 30_000);
    window.addEventListener("focus", visible);
    document.addEventListener("visibilitychange", visible);
    return () => { ++pending.generation; pending.controller?.abort(); pending.controller = undefined; window.clearInterval(timer); window.removeEventListener("focus", visible); document.removeEventListener("visibilitychange", visible); };
  }, [token, enabled, refresh]);
  const current = enabled && state?.token === token ? state : undefined;
  return { data: current?.data, error: current?.error, loading: enabled && !current, refresh };
}
export const useMonthlyReports = (token: string | undefined, enabled: boolean) =>
  useReportResource(token, enabled, loadMonthlyReports);
export const useAnnualReport = (token: string, enabled: boolean) =>
  useReportResource(token, enabled, loadAnnualReport);

export type MonthlyReportsResource = ReturnType<typeof useMonthlyReports>;

export function useMonthlyReportWindow(userId: string | undefined) {
  const [owner, setOwner] = useState<string>();
  const target = useRef<HTMLElement | null>(null);
  const frame = useRef<number | undefined>(undefined);
  const show = useCallback((launcher?: HTMLElement) => {
    if (frame.current !== undefined) window.cancelAnimationFrame(frame.current);
    target.current = launcher ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setOwner(userId);
  }, [userId]);
  const hide = useCallback(() => setOwner(undefined), []);
  const afterClose = useCallback((closedSurface?: HTMLElement | null) => {
    if (frame.current !== undefined) window.cancelAnimationFrame(frame.current);
    let attempts = 0;
    const restore = () => {
      // Fluent finishes exit motion before React/Tabster remove the old modal.
      // Wait for that surface to detach; another open dialog keeps its own focus.
      if (closedSurface?.isConnected && attempts++ < 20) {
        frame.current = window.requestAnimationFrame(restore);
        return;
      }
      frame.current = undefined;
      if (target.current?.isConnected && !document.querySelector('[role="dialog"]')) target.current.focus({ preventScroll: true });
    };
    frame.current = window.requestAnimationFrame(restore);
  }, []);
  useEffect(() => () => { if (frame.current !== undefined) window.cancelAnimationFrame(frame.current); }, [userId]);
  return { open: Boolean(userId && owner === userId), show, hide, afterClose };
}
