import { Dialog, type DialogProps } from "@fluentui/react-components";
import { usePresence } from "framer-motion";
import { Children, memo, useEffect, useRef, type ReactElement, type ReactNode } from "react";
import { dialogPresence } from "./workspace-motion";

/** Activate a lazy surface after Tabster registers it; preserve input/document focus. */
export function focusWorkspaceDialog(surface: HTMLElement | null) {
  if (!surface) return;
  const active = surface.ownerDocument.activeElement;
  const activeDialog = active?.closest('[role="dialog"]');
  if (activeDialog && activeDialog !== surface) return;
  if (active && surface.contains(active) && active !== surface
    && surface.getAttribute("aria-hidden") !== "true") return;
  const target = surface.querySelector<HTMLElement>('button:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), a[href], [tabindex="0"]:not([data-tabster-dummy])');
  if (active === target) surface.focus({ preventScroll: true });
  target?.focus({ preventScroll: true });
}

/** Owners clear the record as they close. The window keeps its last content while it leaves. */
const HeldContent = memo(function HeldContent({ children }: { readonly open: boolean; readonly children: ReactNode }) {
  return children;
}, (_, next) => !next.open);

/** Keep Fluent's presence/focus lifecycle, but never scale text during a transition.
    Inside AnimatePresence a dialog that its parent stops rendering still closes softly. */
export function WorkspaceDialog({ onAfterClose, onAfterOpen, children, ...props }: DialogProps & {
  readonly onAfterClose?: () => void;
  readonly onAfterOpen?: () => void;
}) {
  const [present, removePresence] = usePresence();
  const lifecycle = useRef({
    open: Boolean(props.open ?? props.defaultOpen),
    opened: Boolean(props.open ?? props.defaultOpen),
    onAfterClose, onAfterOpen,
  });
  useEffect(() => {
    const current = lifecycle.current;
    if (props.open !== undefined) current.open = props.open;
    if (current.open) current.opened = true;
    current.onAfterClose = onAfterClose;
    current.onAfterOpen = onAfterOpen;
  }, [props.open, onAfterClose, onAfterOpen]);
  // Already closed when the parent leaves: there is no exit motion to wait for.
  useEffect(() => {
    if (!present && !lifecycle.current.opened) removePresence();
  }, [present, removePresence]);
  const open = present ? props.open : false;
  const parts = Children.toArray(children);
  const content = <HeldContent key="content" open={open ?? true}>{parts.at(-1)}</HeldContent>;
  return <Dialog
    surfaceMotion={{ ...dialogPresence, onMotionFinish: (_, { direction }) => {
        const current = lifecycle.current;
        if (direction === "exit") {
          if (!present) { removePresence(); return; }
          if (current.opened && (props.open === undefined || !current.open)) {
            current.opened = false;
            if (props.open === undefined) current.open = false;
            current.onAfterClose?.();
          }
        } else {
          if (props.open === undefined) current.open = true;
          if (current.open) { current.opened = true; current.onAfterOpen?.(); }
        }
      } }}
    {...props}
    {...(present ? {} : { open: false })}
  >
    {parts.length > 1 ? [parts[0] as ReactElement, content] : content}
  </Dialog>;
}
