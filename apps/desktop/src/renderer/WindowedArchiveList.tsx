import { useInterfaceMessages } from "./useInterfaceLocale";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@fluentui/react-components";
import type { ArchivePage } from "@yuksalish/contracts";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { WorkspaceNotice } from "./WorkspaceNotice";
import "./windowed-archive.css";

export const ARCHIVE_PAGE_SIZE = 15;
export const ARCHIVE_WINDOW_SIZE = 30;
type Direction = "previous" | "next";
interface WindowState<T> {
  readonly key: string;
  readonly items: readonly T[];
  readonly offset: number;
  readonly total: number;
  readonly ready: boolean;
  readonly error: string;
}

/** Owns only the current data window, with no cache of evicted pages. */
export function WindowedArchiveList<T>({ ariaLabel, resetKey, loadPage, getKey, renderItem,
  emptyTitle = "Заявки не найдены" }: {
  readonly ariaLabel: string;
  readonly resetKey: string;
  readonly loadPage: (offset: number, signal: AbortSignal) => Promise<ArchivePage<T>>;
  readonly getKey: (item: T) => string;
  readonly renderItem: (item: T) => ReactNode;
  readonly emptyTitle?: string;
}) {
  const interfaceMessage = useInterfaceMessages();
  const [state, setState] = useState<WindowState<T>>({ key: resetKey, items: [], offset: 0, total: 0, ready: false, error: "" });
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const stream = useRef<HTMLDivElement>(null);
  const current = useRef(state);
  const request = useRef<AbortController | undefined>(undefined);
  const generation = useRef(0);
  const busy = useRef(false);
  const retryDirection = useRef<Direction | undefined>(undefined);
  const scrollTop = useRef(0);
  const restoring = useRef(false);
  const frame = useRef<number | undefined>(undefined);
  const anchor = useRef<{ id: string; top: number; restoreFocus: boolean } | undefined>(undefined);
  useLayoutEffect(() => { current.current = state; }, [state]);

  useEffect(() => {
    const epoch = ++generation.current;
    const controller = new AbortController();
    request.current = controller;
    busy.current = true;
    retryDirection.current = undefined;
    anchor.current = undefined;
    restoring.current = false;
    scrollTop.current = 0;
    if (stream.current) stream.current.scrollTop = 0;
    setLoading(true);
    setState({ key: resetKey, items: [], offset: 0, total: 0, ready: false, error: "" });
    void loadPage(0, controller.signal).then(page => {
      if (controller.signal.aborted || epoch !== generation.current) return;
      setState({ key: resetKey, items: page.items.slice(0, ARCHIVE_PAGE_SIZE), offset: page.offset, total: page.total, ready: true, error: "" });
    }).catch(error => {
      if (controller.signal.aborted || epoch !== generation.current) return;
      setState({ key: resetKey, items: [], offset: 0, total: 0, ready: false,
        error: error instanceof Error ? error.message : "Не удалось загрузить список" });
    }).finally(() => {
      if (epoch !== generation.current) return;
      busy.current = false;
      setLoading(false);
    });
    return () => {
      generation.current = epoch + 1;
      controller.abort();
      request.current?.abort();
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    };
  }, [loadPage, resetKey, retry]);

  const move = useCallback(async (direction: Direction) => {
    const before = current.current;
    if (busy.current || !before.ready || before.key !== resetKey) return;
    const offset = direction === "previous" ? Math.max(0, before.offset - ARCHIVE_PAGE_SIZE) : before.offset + before.items.length;
    if (direction === "previous" ? before.offset === 0 : offset >= before.total) return;
    busy.current = true;
    setLoading(true);
    retryDirection.current = direction;
    const epoch = generation.current;
    const controller = new AbortController();
    request.current = controller;
    try {
      const page = await loadPage(offset, controller.signal);
      if (controller.signal.aborted || epoch !== generation.current) return;
      const incoming = page.items.slice(0, ARCHIVE_PAGE_SIZE);
      const combined = direction === "previous" ? [...incoming, ...before.items] : [...before.items, ...incoming];
      const seen = new Set<string>();
      const unique = combined.filter(item => { const id = getKey(item); if (seen.has(id)) return false; seen.add(id); return true; });
      const trimmed = Math.max(0, unique.length - ARCHIVE_WINDOW_SIZE);
      const items = direction === "previous" ? unique.slice(0, ARCHIVE_WINDOW_SIZE) : unique.slice(-ARCHIVE_WINDOW_SIZE);
      const nextOffset = direction === "previous" ? page.offset : before.offset + trimmed;
      const rail = stream.current;
      if (rail) {
        const kept = new Set(items.map(getKey));
        const top = rail.getBoundingClientRect().top;
        const rows = [...rail.querySelectorAll<HTMLElement>("[data-archive-record]")];
        const target = rows.find(row => kept.has(row.dataset.archiveRecord ?? "") && row.getBoundingClientRect().bottom > top);
        const focused = document.activeElement;
        const focusedRow = focused instanceof Element ? focused.closest<HTMLElement>("[data-archive-record]") : null;
        if (target) anchor.current = { id: target.dataset.archiveRecord ?? "", top: target.getBoundingClientRect().top,
          restoreFocus: Boolean(focusedRow && !kept.has(focusedRow.dataset.archiveRecord ?? "")) };
      }
      setState({ key: resetKey, items, offset: nextOffset, total: page.total, ready: true, error: "" });
    } catch (error) {
      if (controller.signal.aborted || epoch !== generation.current) return;
      setState(value => ({ ...value, error: error instanceof Error ? error.message : "Не удалось загрузить список" }));
    } finally {
      if (epoch === generation.current) { busy.current = false; setLoading(false); }
    }
  }, [getKey, loadPage, resetKey]);

  useLayoutEffect(() => {
    const rail = stream.current, position = anchor.current;
    anchor.current = undefined;
    if (!rail || !position) return;
    const target = [...rail.querySelectorAll<HTMLElement>("[data-archive-record]")].find(row => row.dataset.archiveRecord === position.id);
    if (target) {
      restoring.current = true;
      rail.scrollTop += target.getBoundingClientRect().top - position.top;
      if (position.restoreFocus) rail.focus({ preventScroll: true });
      scrollTop.current = rail.scrollTop;
      frame.current = requestAnimationFrame(() => { restoring.current = false; });
    }
  }, [state.items, state.offset]);

  const nearEdge = (direction: Direction) => {
    const rail = stream.current;
    if (!rail || restoring.current) return;
    if (direction === "previous" ? rail.scrollTop <= 120 : rail.scrollHeight - rail.clientHeight - rail.scrollTop <= 120) void move(direction);
  };
  const visible = state.key === resetKey ? state : { ...state, items: [], ready: false, error: "" };
  const previous = visible.offset > 0;
  const next = visible.offset + visible.items.length < visible.total;
  return <section className="windowed-archive" aria-label={ariaLabel} aria-busy={loading || !visible.ready && !visible.error}>
    {visible.error ? <WorkspaceNotice tone="error" role="alert">{visible.error}<Button onClick={() => {
      if (retryDirection.current) void move(retryDirection.current);
      else setRetry(value => value + 1);
    }}>Повторить</Button></WorkspaceNotice> : null}
    {!visible.ready && !visible.error ? <LoadingSkeleton className="archive-loading" layout="rows" rows={8} delayed={false} label="Загрузка архива" /> : null}
    <div className="windowed-archive-scroll process-record-list" ref={stream} role="list" tabIndex={0} aria-label={interfaceMessage("{0}: записи", [ariaLabel])}
      onScroll={event => { const top = event.currentTarget.scrollTop; const direction = top < scrollTop.current ? "previous" : "next"; const changed = top !== scrollTop.current; scrollTop.current = top; if (changed) nearEdge(direction); }}
      onWheel={event => { if (event.deltaY !== 0) nearEdge(event.deltaY < 0 ? "previous" : "next"); }}
      onKeyDown={event => { if (["PageUp", "Home", "ArrowUp"].includes(event.key)) nearEdge("previous"); else if (["PageDown", "End", "ArrowDown"].includes(event.key)) nearEdge("next"); }}>
      {previous ? <Button className="archive-page-control" disabled={loading} onClick={() => void move("previous")}>Предыдущие 15</Button> : null}
      {visible.items.map(item => <div role="listitem" data-archive-record={getKey(item)} key={getKey(item)}>{renderItem(item)}</div>)}
      {visible.ready && !visible.items.length ? <div className="process-record-empty"><strong>{emptyTitle}</strong><span>Измените поиск или фильтр.</span></div> : null}
      {next ? <Button className="archive-page-control" disabled={loading} onClick={() => void move("next")}>{loading ? "Загружаем…" : "Следующие 15"}</Button> : null}
    </div>
    {visible.ready ? <div className="archive-window-range" role="status" aria-live="polite">{visible.items.length ? interfaceMessage("{0}–{1} из {2}", [visible.offset + 1, visible.offset + visible.items.length, visible.total]) : interfaceMessage("Найдено: {0}", [visible.total])}</div> : null}
  </section>;
}
