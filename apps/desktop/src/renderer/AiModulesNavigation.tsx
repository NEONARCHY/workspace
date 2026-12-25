import { SurfaceExit } from "./workspace-motion";
import { AnimatePresence } from "framer-motion";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Apps24Regular, ChevronRight20Regular } from "@fluentui/react-icons";
import type { NavigationKey } from "@yuksalish/contracts";
import { moveBefore } from "./personal-organization";
import { defaultSidebarTheme, type SidebarTheme } from "./sidebar-theme";

export interface AiModuleNavigationItem {
  readonly key: NavigationKey;
  readonly label: string;
  readonly icon: ReactNode;
}

export interface AiModuleGroup<T extends AiModuleNavigationItem> {
  readonly key: "ai_modules";
  readonly label: "ИИ-модули";
  readonly modules: readonly T[];
}

export function groupAiNavigation<T extends AiModuleNavigationItem>(items: readonly T[]): readonly (T | AiModuleGroup<T>)[] {
  const modules = items.filter((item) => item.key.startsWith("ai_"));
  if (!modules.length) return items;
  const result: (T | AiModuleGroup<T>)[] = [];
  let added = false;
  for (const item of items) {
    if (item.key.startsWith("ai_")) {
      if (!added) {
        result.push({ key: "ai_modules", label: "ИИ-модули", modules });
        added = true;
      }
    } else {
      result.push(item);
    }
  }
  return result;
}

export function moveAiNavigationGroup(order: readonly NavigationKey[], source: string, target: string): NavigationKey[] {
  const groups = groupAiNavigation(order.map((key) => ({ key, label: key, icon: null })));
  return moveBefore(groups.map((item) => item.key), source, target).flatMap((key) => {
    const item = groups.find((group) => group.key === key)!;
    return item.key === "ai_modules" ? item.modules.map((module) => module.key) : [item.key];
  });
}

export function AiModulesNavigation({ modules, activeKey, inOverflow = false, inline = false, sidebarTheme = defaultSidebarTheme, open: controlledOpen, onOpenChange, onSelect }: {
  readonly modules: readonly AiModuleNavigationItem[];
  readonly activeKey: NavigationKey;
  readonly inOverflow?: boolean;
  readonly inline?: boolean;
  readonly sidebarTheme?: SidebarTheme;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly onSelect: (key: NavigationKey) => void;
  readonly onCloseOverflow?: () => void;
}) {
  const [localOpen, setLocalOpen] = useState(false);
  const open = controlledOpen ?? localOpen;
  const setOpen = useCallback((next: boolean) => { setLocalOpen(next); onOpenChange?.(next); }, [onOpenChange]);
  const inlinePanel = inline || inOverflow;
  const [position, setPosition] = useState({ left: 0, top: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const active = modules.some((item) => item.key === activeKey);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (inlinePanel) return;
      if (!(event.target instanceof Node)) return;
      if (!triggerRef.current?.contains(event.target) && !panelRef.current?.contains(event.target)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target instanceof Element ? event.target : document.activeElement;
      // A foreground menu/dialog owns Escape, even when this sidebar group is open.
      if (target?.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .fui-PopoverSurface')
        && !panelRef.current?.contains(target)) return;
      if (!triggerRef.current?.contains(target) && !panelRef.current?.contains(target)
        && [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .fui-PopoverSurface')]
          .some(surface => !surface.contains(panelRef.current) && !panelRef.current?.contains(surface) && surface.getClientRects().length > 0)) return;
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    const onViewportChange = () => setOpen(false);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onViewportChange);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onViewportChange);
    };
  }, [open, inlinePanel, setOpen]);

  const toggle = () => {
    if (open) { setOpen(false); return; }
    if (!inlinePanel && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const panelWidth = 244;
      const panelHeight = Math.min(360, 42 + modules.length * 46);
      const right = rect.right + 9;
      const left = right + panelWidth + 12 <= window.innerWidth ? right : Math.max(12, rect.left - panelWidth - 9);
      setPosition({ left, top: Math.max(12, Math.min(rect.top, window.innerHeight - panelHeight - 12)) });
    }
    setOpen(true);
  };
  const links = <nav className="rail-ai-links" aria-label="Выбор ИИ-модуля">
    {modules.map((item) => <button className={`rail-ai-link${activeKey === item.key ? " active" : ""}`}
      type="button" key={item.key} aria-current={activeKey === item.key ? "page" : undefined}
      onClick={() => onSelect(item.key)}>
      <span className="rail-ai-link-icon" aria-hidden="true">{item.icon}</span>
      <span>{item.label}</span>
    </button>)}
  </nav>;

  return <>
    <button ref={triggerRef} className={`rail-action rail-ai-trigger${active ? " has-active-module" : ""}`} type="button"
      aria-label="ИИ-модули" title={inlinePanel ? undefined : "ИИ-модули"} aria-expanded={open} aria-haspopup={inlinePanel ? undefined : "dialog"}
      aria-controls={inlinePanel || open ? "rail-ai-modules" : undefined} onClick={toggle}>
      <span className="rail-icon"><Apps24Regular /></span>
      <span className="rail-label">ИИ-модули</span>
      <ChevronRight20Regular className="rail-ai-chevron" aria-hidden="true" />
    </button>
    {inlinePanel ? <div id="rail-ai-modules" className={`rail-ai-disclosure${open ? " is-open" : ""}`}
      aria-hidden={!open} inert={!open} ref={panelRef}><div className="rail-ai-inline">{links}</div></div> : null}
    {inlinePanel ? null : createPortal(<AnimatePresence>{open ? <div id="rail-ai-modules" className="rail-ai-popover sidebar-palette" data-sidebar-theme={sidebarTheme} role="dialog" aria-label="ИИ-модули"
      ref={panelRef} style={position} onPointerDown={(event) => event.stopPropagation()}>{links}<SurfaceExit to="-6px 0" /></div> : null}</AnimatePresence>, document.body)}
  </>;
}
