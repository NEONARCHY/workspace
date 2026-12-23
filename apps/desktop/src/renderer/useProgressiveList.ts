import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export const PROGRESSIVE_BATCH_SIZE = 15;

type ProgressiveListOptions = {
  readonly retainedIndex?: number;
  readonly useAncestorScroll?: boolean;
};

function getScrollRail(stream: HTMLDivElement, useAncestorScroll: boolean): HTMLElement | null {
  for (let node: HTMLElement | null = stream; node && node !== document.body; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
    if (!useAncestorScroll || node.matches(".workspace-view, [role='dialog']")) break;
  }
  return null;
}

/** Mount batches in the real scroll rail; filter changes and unmount release the window. */
export function useProgressiveList(
  itemCount: number, resetKey: string, focusSelector: string, batchSize = PROGRESSIVE_BATCH_SIZE,
  { retainedIndex = -1, useAncestorScroll = false }: ProgressiveListOptions = {},
) {
  const [page, setPage] = useState({ key: resetKey, limit: batchSize });
  if (page.key !== resetKey) setPage({ key: resetKey, limit: batchSize });
  const stream = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const requestedAt = useRef<{ key: string; shown: number } | null>(null);
  const manualFocus = useRef<{ key: string; index: number } | null>(null);
  const shown = Math.min(page.key === resetKey ? page.limit : batchSize, itemCount);
  const hasMore = shown < itemCount;
  const loadMore = useCallback((manual = false) => {
    if (!hasMore || requestedAt.current?.key === resetKey && requestedAt.current.shown === shown) return;
    requestedAt.current = { key: resetKey, shown };
    if (manual) manualFocus.current = { key: resetKey, index: shown };
    setPage(current => current.key === resetKey ? { ...current, limit: current.limit + batchSize } : current);
  }, [hasMore, shown, resetKey, batchSize]);

  useLayoutEffect(() => {
    requestedAt.current = null;
    manualFocus.current = null;
    if (stream.current) {
      const scrollArea = useAncestorScroll ? getScrollRail(stream.current, true) ?? stream.current : stream.current;
      scrollArea.scrollTop = 0;
    }
  }, [resetKey, useAncestorScroll]);
  useEffect(() => {
    const target = manualFocus.current;
    // A mount effect can flush after a click but before its new batch commits.
    if (!target || target.key !== resetKey || target.index >= shown) return;
    manualFocus.current = null;
    stream.current?.querySelectorAll<HTMLElement>(focusSelector)[target.index]?.focus();
  }, [shown, resetKey, focusSelector]);
  useEffect(() => {
    const node = sentinel.current, scrollArea = stream.current;
    // An individually retained card can be much farther down than this batch.
    // Keeping keyboard focus on it must not chase it by mounting every batch.
    if (!hasMore || retainedIndex >= shown || !node || !scrollArea || !window.IntersectionObserver) return;
    let active = true, requested = false;
    const root = getScrollRail(scrollArea, useAncestorScroll);
    const observer = new IntersectionObserver(entries => {
      if (!active || requested || !entries.some(entry => entry.isIntersecting)) return;
      requested = true;
      observer.disconnect();
      loadMore();
    }, { root, rootMargin: "160px 0px" });
    observer.observe(node);
    return () => { active = false; observer.disconnect(); };
  }, [hasMore, shown, loadMore, retainedIndex, useAncestorScroll]);
  return { stream, sentinel, shown, hasMore, loadMore };
}
