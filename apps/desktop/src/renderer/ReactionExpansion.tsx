import { usePresence } from "framer-motion";
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { motionAllowed } from "./workspace-motion";

const edge = 8;
// Past the panel's own edge, so its shadow shows once the mask has opened.
const open = "inset(-48px round 64px)";

/** The quick-reaction strip grows into the full catalog where it lies: the first row of the
    catalog covers the strip and a mask opens from the strip's outline. Near a screen edge
    the panel glides to where it fits. */
export function ReactionExpansion({ children, onCollapse }: { readonly children: ReactNode; readonly onCollapse: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  const start = useRef({ clipPath: open, translate: "none" });
  const [present, remove] = usePresence();
  useLayoutEffect(() => {
    const node = panel.current, strip = node?.parentElement?.querySelector<HTMLElement>(".reaction-context-strip");
    if (!node || !strip) return;
    node.style.top = "0px";
    const outline = strip.getBoundingClientRect();
    const scale = strip.offsetWidth ? outline.width / strip.offsetWidth : 1;
    const middle = (element: Element | null) => {
      const box = element?.getBoundingClientRect();
      return box ? box.top + box.height / 2 : 0;
    };
    const top = (middle(strip.querySelector("button")) - middle(node.querySelector(".reaction-picker-cells > button"))) / scale;
    const stripTop = outline.top / scale, height = node.offsetHeight;
    const placed = Math.max(edge, Math.min(stripTop + top, window.innerHeight / scale - height - edge)) - stripTop;
    node.style.top = `${placed}px`;
    start.current = {
      clipPath: `inset(${-top}px 0px ${height + top - strip.offsetHeight}px round 28px)`,
      translate: `0 ${top - placed}px`,
    };
    // A touch keyboard would cover the catalog, so there the panel itself takes focus.
    const touch = window.matchMedia?.("(pointer: coarse)").matches;
    (touch ? node : node.querySelector("input") ?? node).focus({ preventScroll: true });
    if (!node.animate || !motionAllowed()) return;
    const grow = node.animate([start.current, { clipPath: open, translate: "none" }], { duration: 340, easing: "cubic-bezier(.16, 1, .3, 1)" });
    return () => grow.cancel();
  }, []);
  useEffect(() => {
    if (present) return;
    const node = panel.current;
    if (!node?.animate || !motionAllowed()) { remove(); return; }
    node.inert = true;
    const shrink = node.animate([
      { clipPath: open, translate: "none", opacity: 1 }, { opacity: 1, offset: .6 }, { ...start.current, opacity: 0 },
    ], { duration: 200, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" });
    shrink.onfinish = remove;
    return () => { shrink.onfinish = null; shrink.cancel(); node.inert = false; };
  }, [present, remove]);

  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onCollapse(); return; }
    if (event.key !== "Tab") return;
    // The panel covers part of the menu: Tab must not reach the actions behind it.
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), input")];
    const next = event.shiftKey ? stops.at(-1) : stops[0];
    if (document.activeElement !== (event.shiftKey ? stops[0] : stops.at(-1)) && document.activeElement !== event.currentTarget) return;
    event.preventDefault();
    next?.focus();
  };
  return <div ref={panel} className="reaction-picker-context-popover" role="dialog" aria-label="Выберите реакцию" tabIndex={-1}
    onPointerDown={(event) => event.stopPropagation()} onKeyDown={keyDown}>{children}</div>;
}
