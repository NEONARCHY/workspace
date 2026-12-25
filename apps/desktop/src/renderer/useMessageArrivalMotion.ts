import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { ChatMessage } from "@yuksalish/contracts";

const preferences = "(prefers-reduced-motion: reduce), (forced-colors: active)";
const transition = { duration: 320, easing: "cubic-bezier(.22,1,.36,1)", fill: "both" as const };

export function appendedMessageIds(previous: readonly string[], next: readonly string[]): string[] {
  const known = new Set(previous);
  let lastKnown = -1;
  next.forEach((id, index) => { if (known.has(id)) lastKnown = index; });
  return next.slice(lastKnown + 1).filter(id => !known.has(id));
}

function offset(element: HTMLElement): number {
  const transform = getComputedStyle(element).transform;
  const values = transform.match(/^matrix(?:3d)?\((.+)\)$/u)?.[1]?.split(",").map(Number);
  return values?.length === 16 ? values[13] ?? 0 : values?.[5] ?? 0;
}

// Chat reads are atomic. Unread can start before the retained page, so place
// the divider at the earliest incoming message available in this opening.
export function firstUnreadMessageId(messages: readonly ChatMessage[], unread: number, currentUserId: string): string | undefined {
  if (unread <= 0) return undefined;
  const incoming = messages.filter(message => message.authorId !== currentUserId && !message.deletedAt);
  return incoming[Math.max(0, incoming.length - unread)]?.id;
}

export function useMessageArrivalMotion({ paneRef, messages, scope, followLatest: followLatestRef, currentUserId, active = true, opened = true, ready = true, unread = 0, movingWindow = false, hasNewer = false, unreadAnchorId, settledIds }: {
  readonly paneRef: RefObject<HTMLDivElement | null>;
  readonly messages: readonly ChatMessage[];
  readonly scope: string;
  readonly followLatest: RefObject<boolean>;
  readonly currentUserId: string;
  readonly active?: boolean;
  readonly opened?: boolean;
  readonly ready?: boolean;
  readonly unread?: number;
  readonly movingWindow?: boolean;
  readonly hasNewer?: boolean;
  readonly unreadAnchorId?: string;
  /** Confirmed sends replace a bubble that is already on screen: no second entrance. */
  readonly settledIds?: ReadonlySet<string>;
}) {
  const [disabled, setDisabled] = useState(() => document.hidden || Boolean(window.matchMedia?.(preferences).matches));
  const [arrivingIds, setArrivingIds] = useState<ReadonlySet<string>>(new Set());
  const [unreadMessageId, setUnreadMessageId] = useState<string>();
  const [previousOpened, setPreviousOpened] = useState(opened);
  if (previousOpened !== opened) {
    setPreviousOpened(opened);
    if (!opened) {
      setUnreadMessageId(undefined);
      setArrivingIds(current => current.size ? new Set() : current);
    }
  }
  const previous = useRef<{ scope: string; ids: string[]; tops: Map<string, number>; scrollTop: number } | undefined>(undefined);
  const animations = useRef(new Map<HTMLElement, Animation>());
  const entry = useRef<{ scope: string; unread: number; anchorId?: string; positioned: boolean } | undefined>(undefined);
  const [layoutRevision, setLayoutRevision] = useState(0);
  useEffect(() => {
    const pane = paneRef.current;
    if (!pane || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (active && !entry.current?.positioned && pane.clientHeight > 0 && pane.getClientRects().length) setLayoutRevision(revision => revision + 1);
    });
    observer.observe(pane);
    return () => observer.disconnect();
  }, [paneRef, active]);
  const cancel = useCallback(() => {
    for (const animation of animations.current.values()) animation.cancel();
    animations.current.clear();
  }, []);
  useEffect(() => {
    const media = window.matchMedia?.(preferences);
    const changed = () => {
      const off = document.hidden || Boolean(media?.matches);
      setDisabled(off);
      if (off) cancel();
    };
    media?.addEventListener?.("change", changed);
    document.addEventListener("visibilitychange", changed);
    return () => { media?.removeEventListener?.("change", changed); document.removeEventListener("visibilitychange", changed); cancel(); };
  }, [cancel]);
  useLayoutEffect(() => {
    const pane = paneRef.current;
    if (!pane) return;
    if (!opened) {
      // A display:none mini conversation has no scroll geometry. Do not consume
      // its first positioning pass, or animate history when it becomes visible.
      entry.current = undefined;
      previous.current = undefined;
      cancel();
      return;
    }
    if (entry.current?.scope !== scope) entry.current = { scope, unread, anchorId: unreadAnchorId, positioned: false };
    entry.current.anchorId ??= firstUnreadMessageId(messages, entry.current.unread, currentUserId);
    // Freeze unread before onMarkRead clears the summary, even if history arrives later.
    // Temporary invisibility (mini/full handoff, modal or hidden document) is not
    // a new chat entry. Keep its cursor; only closing the conversation resets it.
    if (!active || !ready || !pane.clientHeight || !pane.getClientRects().length) { cancel(); return; }
    const ids = messages.map(message => message.id);
    const prior = previous.current;
    const sameScope = prior?.scope === scope;
    const additions = sameScope && !movingWindow && !hasNewer ? appendedMessageIds(prior.ids, ids).filter(id => !settledIds?.has(id)) : [];
    const rows = [...pane.querySelectorAll<HTMLElement>("[data-message-row-id]")];
    for (const [row, animation] of animations.current) {
      if (!pane.contains(row)) { animation.cancel(); animations.current.delete(row); }
    }
    const shifts = new Map(rows.map(row => [row, animations.current.has(row) ? offset(row) : 0]));
    if (!sameScope || movingWindow || additions.length) cancel();
    const beforeScroll = pane.scrollTop;
    const latest = messages.at(-1);
    const changedTail = prior?.ids.at(-1) !== latest?.id;
    const following = followLatestRef.current;
    const initial = !entry.current.positioned && rows.length > 0;
    if (initial) {
      const anchorId = entry.current.anchorId;
      // Render the boundary before measuring it, in the same pre-paint entry.
      // Keep it for this opening even after the read acknowledgement clears unread.
      if (unreadMessageId !== anchorId) { setUnreadMessageId(anchorId); return; }
      const anchor = rows.find(row => row.dataset.messageRowId === anchorId);
      const target = anchor?.querySelector<HTMLElement>(".message-unread-divider") ?? anchor;
      pane.scrollTop = target
        ? pane.scrollTop + target.getBoundingClientRect().top - pane.getBoundingClientRect().top
        : pane.scrollHeight;
      followLatestRef.current = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 80;
      entry.current.positioned = true;
    } else if (!movingWindow && !hasNewer && changedTail && following) {
      // Move the logical viewport before paint, then compensate with FLIP.
      // No native smooth-scroll events can accidentally disable followLatest.
      pane.scrollTop = pane.scrollHeight;
    }
    const tops = new Map<string, number>();
    const canAnimate = !initial && !disabled && sameScope && additions.length > 0;
    const bounds = pane.getBoundingClientRect();
    for (const row of rows) {
      const id = row.dataset.messageRowId!;
      const shift = shifts.get(row) ?? 0;
      const rect = row.getBoundingClientRect();
      const top = rect.top - (additions.length || !sameScope ? 0 : shift);
      tops.set(id, top);
      if (!canAnimate || typeof row.animate !== "function" || row.classList.contains("is-removing")) continue;
      let animation: Animation | undefined;
      if (additions.includes(id)) {
        animation = row.animate([{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "translateY(0)" }], transition);
      } else if (prior.tops.has(id)) {
        const delta = prior.tops.get(id)! + shift - (beforeScroll - prior.scrollTop) - top;
        const visibleNow = rect.bottom > bounds.top && top < bounds.bottom;
        const visibleBefore = rect.bottom + delta > bounds.top && top + delta < bounds.bottom;
        if (following && Math.abs(delta) > 1 && (visibleNow || visibleBefore)) {
          animation = row.animate([{ transform: `translateY(${delta}px)` }, { transform: "translateY(0)" }], transition);
        }
      }
      if (animation) {
        animations.current.set(row, animation);
        animation.onfinish = () => { if (animations.current.get(row) === animation) { animation.cancel(); animations.current.delete(row); } };
      }
    }
    previous.current = { scope, ids, tops, scrollTop: pane.scrollTop };
    if (!sameScope) setArrivingIds(current => current.size ? new Set() : current);
    else setArrivingIds(current => {
      const currentIds = new Set(ids);
      const retained = [...current].filter(id => currentIds.has(id));
      if (retained.length === current.size && !canAnimate) return current;
      return new Set(canAnimate ? [...retained, ...additions] : retained);
    });
  }, [messages, scope, paneRef, followLatestRef, currentUserId, active, opened, ready, unread, unreadMessageId, layoutRevision, disabled, cancel, movingWindow, hasNewer, unreadAnchorId, settledIds]);
  const revealMessage = useCallback((id: string) => {
    const pane = paneRef.current;
    const target = pane?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
    if (!pane || !target) return;
    cancel();
    // Explicit navigation owns the viewport, including when clearing search has
    // queued an unread-divider render but not finished automatic entry positioning.
    if (entry.current) entry.current.positioned = true;
    followLatestRef.current = false;
    const bounds = pane.getBoundingClientRect();
    const row = target.getBoundingClientRect();
    pane.scrollTo({ top: pane.scrollTop + row.top - bounds.top - Math.max(0, (pane.clientHeight - row.height) / 2), behavior: "instant" });
    target.focus({ preventScroll: true });
  }, [paneRef, followLatestRef, cancel]);
  return { arrivingIds, unreadMessageId: opened ? unreadMessageId : undefined, motionDisabled: disabled, cancelArrivalMotion: cancel, revealMessage };
}
