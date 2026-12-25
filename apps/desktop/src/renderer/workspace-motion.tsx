import { createPresenceComponent, Menu as FluentMenu, Popover as FluentPopover, type DialogProps, type MenuProps, type PopoverProps } from "@fluentui/react-components";
import { usePresence } from "framer-motion";
import { useEffect, useRef } from "react";

/* One motion language for everything that opens: it arrives fast, settles softly
   and leaves in half the time. Only opacity and `translate` move, so the compositor
   does the work, text is never scaled and Fluent keeps its own positioning transform. */
const settle = "cubic-bezier(.16, 1, .3, 1)";
const leave = "cubic-bezier(.4, 0, 1, 1)";
export const exitDuration = 130;

const fadeIn = (duration: number) => ({ keyframes: [{ opacity: 0 }, { opacity: 1 }], duration, easing: "ease-out" });
// A surface that is leaving must not catch a click meant for the page under it.
const fadeOut = { keyframes: [{ opacity: 1, pointerEvents: "none" }, { opacity: 0, pointerEvents: "none" }], duration: exitDuration, easing: "ease-out" };
const moveIn = (from: string, duration: number) => ({ keyframes: [{ translate: from }, { translate: "none" }], duration, easing: settle });
const moveOut = (to: string) => ({ keyframes: [{ translate: "none" }, { translate: to }], duration: exitDuration, easing: leave });

/** Popups grow out of their trigger: Fluent reports which side they opened on. */
const fromTrigger = (distance: number) =>
  `calc(var(--fui-positioning-slide-direction-x, 0px) * ${distance}) calc(var(--fui-positioning-slide-direction-y, 0px) * ${distance})`;
const PopupPresence = createPresenceComponent({
  enter: [fadeIn(130), moveIn(fromTrigger(10), 260)],
  exit: [fadeOut, moveOut(fromTrigger(4))],
});
// A closing window is only a picture: a second Enter must not repeat its action.
const DialogPresence = createPresenceComponent<{ leaving: boolean }>(({ element, leaving }) => {
  element.inert = leaving;
  return { enter: [fadeIn(170), moveIn("0 14px", 320)], exit: [fadeOut, moveOut("0 6px")] };
});
// Weather and exchange rates unroll behind a mask; the mask reaches past the shadow.
const CurtainPresence = createPresenceComponent({
  enter: { keyframes: [{ clipPath: "inset(-128px -128px 100%)" }, { clipPath: "inset(-128px)" }], duration: 300, easing: settle },
  exit: [fadeOut, moveOut("0 -6px")],
});

export const popupMotion: NonNullable<PopoverProps["surfaceMotion"]> = { children: (_, props) => <PopupPresence {...props} /> };
export const curtainMotion: NonNullable<PopoverProps["surfaceMotion"]> = { children: (_, props) => <CurtainPresence {...props} /> };
type DialogMotion = Exclude<NonNullable<DialogProps["surfaceMotion"]>, string>;
export const dialogPresence: DialogMotion = { children: (_, props) => <DialogPresence {...props} leaving={!props.visible} /> };

export function Popover(props: PopoverProps) {
  return <FluentPopover surfaceMotion={popupMotion} {...props} />;
}

export function Menu(props: MenuProps) {
  return <FluentMenu surfaceMotion={popupMotion} {...props} />;
}

export function motionAllowed() {
  return document.visibilityState !== "hidden"
    && !window.matchMedia?.("(prefers-reduced-motion: reduce), (forced-colors: active)").matches;
}

/** The way out for a hand-made surface. Render it inside the surface, and the surface inside
    AnimatePresence. `panel` picks the moving part when the surface is a scrim around it. */
export function SurfaceExit({ to = "0 6px", panel }: { readonly to?: string; readonly panel?: string }) {
  const marker = useRef<HTMLElement>(null);
  const [present, remove] = usePresence();
  // Not a layout effect: AnimatePresence starts listening for the end only after those.
  useEffect(() => {
    if (present) return;
    const surface = marker.current?.parentElement;
    const moving = panel ? surface?.querySelector(panel) : surface;
    if (!surface?.animate || !moving || !motionAllowed()) { remove(); return; }
    const timing = { duration: exitDuration, fill: "forwards" as const };
    const fade = surface.animate([{ opacity: 1 }, { opacity: 0 }], { ...timing, easing: "ease-out" });
    const slide = moving.animate([{ translate: "none" }, { translate: to }], { ...timing, easing: leave });
    surface.inert = true;
    fade.onfinish = remove;
    // Opened again before it was gone: give the same surface back as it was.
    return () => { fade.onfinish = null; fade.cancel(); slide.cancel(); surface.inert = false; };
  }, [present, remove, to, panel]);
  return <i ref={marker} hidden />;
}
