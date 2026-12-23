import { useEffect, useState } from "react";
import type { ApprovalArchiveCounts, ApprovalArchiveScope } from "@yuksalish/contracts";
import { loadPaymentArchiveCounts, loadTripArchiveCounts } from "./workspace-api";

export function useApprovalArchiveCounts(token: string | undefined, kind: "payments" | "trips", query: string,
  scope: ApprovalArchiveScope, fallback?: ApprovalArchiveCounts | null, revision = 0) {
  const key = JSON.stringify([token, kind, query.trim(), scope, revision]);
  const [loaded, setLoaded] = useState<{ key: string; counts: ApprovalArchiveCounts }>();
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const loader = kind === "payments" ? loadPaymentArchiveCounts : loadTripArchiveCounts;
      void loader(token, { q: query.trim(), scope }, controller.signal).then(counts => {
        if (!controller.signal.aborted) setLoaded({ key, counts });
      }).catch(() => { if (!controller.signal.aborted) setFailed(key); });
    }, query.trim() ? 200 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [key, kind, query, scope, token, revision]);
  const counts = loaded?.key === key ? loaded.counts : !query.trim() ? fallback ?? undefined : undefined;
  return { counts, loading: Boolean(token && loaded?.key !== key && failed !== key) };
}
