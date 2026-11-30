import { useEffect, useState } from "react";
import { searchChatMessageIds } from "./workspace-api";

// Search returns chat identities, never another cache of message bodies.
export function useChatMessageSearch(token: string | undefined, query: string, enabled: boolean) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ token: string; query: string; ids: ReadonlySet<string>; pending: boolean; error: string }>();
  useEffect(() => {
    if (!enabled || !token || !query) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setResult({ token, query, ids: new Set(), pending: true, error: "" });
      void searchChatMessageIds(token, query, controller.signal).then(data => {
        if (!controller.signal.aborted) setResult({ token, query, ids: new Set(data.chatIds), pending: false, error: "" });
      }, cause => {
        if (!controller.signal.aborted) setResult({ token, query, ids: new Set(), pending: false,
          error: cause instanceof Error ? cause.message : "Не удалось выполнить поиск по сообщениям." });
      });
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [token, query, enabled, attempt]);
  const current = enabled && token && query && result?.token === token && result.query === query ? result : undefined;
  return { ids: current?.ids, pending: current?.pending ?? false, error: current?.error ?? "", retry: () => setAttempt(value => value + 1) };
}
