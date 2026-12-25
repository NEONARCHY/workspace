import { createContext, useCallback, useContext, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { EmployeeAvatar as Avatar } from "./EmployeeAvatar";
import { motion, useMotionValue, useReducedMotion, useSpring, AnimatePresence } from "framer-motion";
import type { WorkspacePerson } from "@yuksalish/contracts";
import { EmployeeProfileLink } from "./EmployeeProfileLink";
import { ProfileAvatar } from "./ProfileAvatar";
import { SurfaceExit } from "./workspace-motion";

let closeActiveParticipantPopover: (() => void) | undefined;
export const WorkingUserIdsContext = createContext<readonly string[]>([]);
type ParticipantRole = "Постановщик" | "Исполнитель" | "Соисполнитель" | "Наблюдатель";

export function TaskParticipantAvatar({ person, fallbackName, role, token }: {
  readonly person?: WorkspacePerson;
  readonly fallbackName?: string;
  readonly role: ParticipantRole;
  readonly token?: string;
}) {
  const workingUserIds = useContext(WorkingUserIdsContext);
  const isWorking = person !== undefined && workingUserIds.includes(person.id);
  const [opening, setOpening] = useState<{ pointerX: number | null }>();
  const anchorRef = useRef<HTMLSpanElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const movePopoverRef = useRef<((clientX: number) => void) | null>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  const suppressFocus = useRef(false);
  const name = person?.name ?? fallbackName ?? "Сотрудник";
  const cancelClose = () => window.clearTimeout(closeTimer.current);
  const close = useCallback(function closePopover() {
    window.clearTimeout(closeTimer.current);
    if (closeActiveParticipantPopover === closePopover) closeActiveParticipantPopover = undefined;
    setOpening(undefined);
  }, []);
  const show = (pointerX: number | null) => {
    if (suppressFocus.current || !anchorRef.current) return;
    cancelClose();
    if (closeActiveParticipantPopover !== close) closeActiveParticipantPopover?.();
    closeActiveParticipantPopover = close;
    setOpening({ pointerX });
  };
  const hideSoon = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(close, 140);
  };
  useLayoutEffect(() => {
    if (!opening) return;
    const anchor = anchorRef.current?.getBoundingClientRect();
    const popover = popoverRef.current;
    if (!anchor || !popover) return;
    const width = popover.offsetWidth;
    const height = popover.offsetHeight;
    const above = anchor.top >= height + 21;
    const left = Math.max(12, Math.min(anchor.left + anchor.width / 2 - width / 2, window.innerWidth - width - 12));
    popover.style.left = `${left}px`;
    popover.style.top = `${above ? anchor.top - height - 9 : anchor.bottom + 9}px`;
    popover.style.transformOrigin = `${Math.max(0, Math.min(width, anchor.left + anchor.width / 2 - left))}px ${above ? "100%" : "0%"}`;
  }, [opening, name, role]);
  const open = opening !== undefined;
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      close();
      suppressFocus.current = true;
      anchorRef.current?.querySelector<HTMLElement>(".employee-profile-link")?.focus();
      suppressFocus.current = false;
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (!anchorRef.current?.contains(event.target) && !popoverRef.current?.contains(event.target)) close();
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [close, open]);
  useEffect(() => () => {
    window.clearTimeout(closeTimer.current);
    if (closeActiveParticipantPopover === close) closeActiveParticipantPopover = undefined;
  }, [close]);
  const avatar = () => person && token
    ? <ProfileAvatar person={person} token={token} size={28} />
    : <Avatar name={name} size={28} color="colorful" />;

  return <>
    <span ref={anchorRef} data-working={isWorking || undefined} className={`task-participant-anchor task-participant-${role === "Исполнитель" ? "primary" : role === "Соисполнитель" ? "co" : role === "Наблюдатель" ? "observer" : "author"}`}
      onPointerEnter={(event) => show(event.clientX)} onPointerMove={(event) => movePopoverRef.current?.(event.clientX)}
      onPointerLeave={hideSoon} onFocus={() => show(null)} onBlur={hideSoon} onClickCapture={close}
      onKeyDown={(event) => {
        if (event.key !== "ArrowDown" || !open) return;
        event.preventDefault();
        popoverRef.current?.querySelector<HTMLElement>(".employee-profile-link")?.focus();
      }}>
      <EmployeeProfileLink userId={person?.id} personName={name} className="task-participant-avatar">
        {avatar()}
      </EmployeeProfileLink>
    </span>
    {createPortal(<AnimatePresence>{opening ? <ParticipantPopover
      anchorRef={anchorRef} popoverRef={popoverRef} movePopoverRef={movePopoverRef} opening={opening}
      userId={person?.id} role={role} name={name} cancelClose={cancelClose} hideSoon={hideSoon} close={close}
    /> : null}</AnimatePresence>, document.body)}
  </>;
}

function ParticipantPopover({ anchorRef, popoverRef, movePopoverRef, opening, userId, role, name, cancelClose, hideSoon, close }: {
  readonly anchorRef: RefObject<HTMLSpanElement | null>;
  readonly popoverRef: RefObject<HTMLDivElement | null>;
  readonly movePopoverRef: RefObject<((clientX: number) => void) | null>;
  readonly opening: { pointerX: number | null };
  readonly userId?: string;
  readonly role: ParticipantRole;
  readonly name: string;
  readonly cancelClose: () => void;
  readonly hideSoon: () => void;
  readonly close: () => void;
}) {
  const reduceMotion = useReducedMotion();
  const cursorX = useMotionValue(0);
  const cursorTilt = useMotionValue(0);
  const springX = useSpring(cursorX, { stiffness: 130, damping: 16 });
  const springTilt = useSpring(cursorTilt, { stiffness: 130, damping: 16 });
  const pointerFrame = useRef<number | undefined>(undefined);
  const followPointer = useCallback((clientX: number) => {
    if (reduceMotion) return;
    window.cancelAnimationFrame(pointerFrame.current ?? 0);
    pointerFrame.current = window.requestAnimationFrame(() => {
      const rect = anchorRef.current?.getBoundingClientRect();
      if (!rect?.width) return;
      const offset = Math.max(-1, Math.min(1, (clientX - rect.left - rect.width / 2) / (rect.width / 2)));
      cursorX.set(offset * 9);
      cursorTilt.set(offset * 6);
    });
  }, [anchorRef, cursorTilt, cursorX, reduceMotion]);
  useImperativeHandle(movePopoverRef, () => followPointer, [followPointer]);
  useLayoutEffect(() => {
    cursorX.set(0);
    cursorTilt.set(0);
    if (opening.pointerX !== null) followPointer(opening.pointerX);
    return () => window.cancelAnimationFrame(pointerFrame.current ?? 0);
  }, [cursorX, cursorTilt, followPointer, opening]);

  return <motion.div ref={popoverRef} className="task-participant-popover" role="dialog" aria-label={`${role}: ${name}`}
      initial={reduceMotion || opening.pointerX === null ? false : { opacity: 0, y: 7 }}
      animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 360, damping: 29 }}
      style={{ x: springX, rotate: springTilt }}
      onPointerEnter={() => { cancelClose(); cursorX.set(0); cursorTilt.set(0); }} onPointerLeave={hideSoon}
      onFocus={cancelClose} onBlur={hideSoon} onClickCapture={close}>
      <EmployeeProfileLink userId={userId} personName={name} className="task-participant-profile">
        <small>{role}</small><strong>{name}</strong>
      </EmployeeProfileLink>
      <SurfaceExit to="0 4px" />
    </motion.div>;
}
