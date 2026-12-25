/** Native scrolling is interruptible and has no React render or custom RAF per frame. */
export function scrollToLatest(pane: HTMLElement, animate: boolean): void {
  const distance = pane.scrollHeight - pane.clientHeight - pane.scrollTop;
  if (distance <= 1) return;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce), (forced-colors: active)").matches;
  // Opening a chat / returning from distant history should land at the end, not
  // travel through hundreds of messages. Only nearby newly-arrived messages glide.
  if (animate && !reduced && !document.hidden && distance <= pane.clientHeight && typeof pane.scrollTo === "function") {
    pane.scrollTo({ top: pane.scrollHeight, behavior: "smooth" });
  } else {
    pane.scrollTop = pane.scrollHeight;
  }
}

export interface MessageScrollAnchor {
  readonly id: string;
  readonly offset: number;
}

function messageAnchorElement(row: HTMLElement): HTMLElement {
  return row.querySelector<HTMLElement>("[data-message-id]") ?? row;
}

/** Record a visible surviving message before the window evicts either edge. */
export function captureMessageAnchor(pane: HTMLElement, retainedIds?: ReadonlySet<string>): MessageScrollAnchor | undefined {
  const bounds = pane.getBoundingClientRect();
  let partial: MessageScrollAnchor | undefined;
  let nearest: MessageScrollAnchor | undefined;
  for (const row of pane.querySelectorAll<HTMLElement>("[data-message-row-id]:not([data-message-pending])")) {
    const id = row.dataset.messageRowId;
    if (!id || (retainedIds && !retainedIds.has(id))) continue;
    const rect = messageAnchorElement(row).getBoundingClientRect();
    const anchor = { id, offset: rect.top - bounds.top };
    if (rect.top >= bounds.top && rect.bottom <= bounds.bottom) return anchor;
    if (rect.bottom > bounds.top && rect.top < bounds.bottom) partial ??= anchor;
    if (!nearest || Math.abs(anchor.offset) < Math.abs(nearest.offset)) nearest = anchor;
  }
  return partial ?? nearest;
}

export function restoreMessageAnchor(pane: HTMLElement, anchor: MessageScrollAnchor): boolean {
  const row = pane.querySelector<HTMLElement>(`[data-message-row-id="${CSS.escape(anchor.id)}"]`);
  if (!row) return false;
  const offset = messageAnchorElement(row).getBoundingClientRect().top - pane.getBoundingClientRect().top;
  pane.scrollTop += offset - anchor.offset;
  return true;
}
