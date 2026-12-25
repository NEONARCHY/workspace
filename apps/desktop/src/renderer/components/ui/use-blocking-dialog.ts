import { useSyncExternalStore } from "react";

const selector = '[role="dialog"]:not(.assistant-panel):not(.floating-messenger-panel), [role="alertdialog"], dialog[open], .account-scrim, .record-composer-backdrop, .fui-DialogSurface__backdrop';

export function hasBlockingDialog() {
  return Array.from(document.querySelectorAll<HTMLElement>(selector))
    .some((element) => !element.closest('.assistant-owned-dialog, [hidden], [aria-hidden="true"]')
      && element.style.display !== "none" && element.style.visibility !== "hidden");
}

function subscribe(onChange: () => void) {
  // A section switch emits many DOM batches; check for dialogs once per frame.
  let frame = 0;
  const observer = new MutationObserver(() => {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; onChange(); });
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true,
    attributeFilter: ["role", "aria-hidden", "class", "hidden", "open"] });
  return () => { observer.disconnect(); cancelAnimationFrame(frame); };
}

export function useBlockingDialog() {
  return useSyncExternalStore(subscribe, hasBlockingDialog, () => false);
}
