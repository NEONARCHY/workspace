import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Tooltip } from "@fluentui/react-components";

const tooltipDelay = 250;
const labelableSelector = [
  "button", "a[href]", "summary", "input:not([type=hidden])", "select", "textarea",
  "img:not([alt=''])", "[role=button]", "[role=link]", "[role=tab]", "[role=img]",
  "[role=menuitem]", "[role=menuitemcheckbox]", "[role=menuitemradio]",
].join(",");
const nameFromContentsSelector = "button,a[href],summary,[role=button],[role=link],[role=tab],[role^=menuitem]";
const ignoredNameContent = "[hidden],[aria-hidden=true],[inert]";

type Source = "hovered" | "focused";

type AccessibleHint = {
  attribute: "aria-label" | "aria-description";
  previous: string | null;
  value: string;
};

interface ActiveTitle {
  target: HTMLElement;
  originalTitle: string;
  hovered?: Element;
  focused?: Element;
  dismissed: boolean;
  visible: boolean;
  managedByTooltip: boolean;
  accessibleHint?: AccessibleHint;
}

interface Presentation {
  target: HTMLElement;
  text: string;
}

function findTitleTarget(start: EventTarget | null, active?: ActiveTitle): HTMLElement | undefined {
  for (let element = start instanceof Element ? start : null; element; element = element.parentElement) {
    if (element instanceof HTMLIFrameElement) return undefined;
    if (element === active?.target) return active.target;
    if (element instanceof HTMLElement && element.hasAttribute("title")) {
      // An authored empty title blocks the inherited title of its ancestors.
      return element.getAttribute("title")?.trim() ? element : undefined;
    }
  }
}

function referencedElements(element: Element, attribute: string): Element[] {
  return (element.getAttribute(attribute) ?? "").split(/\s+/).flatMap((id) => {
    const referenced = id && element.ownerDocument.getElementById(id);
    return referenced ? [referenced] : [];
  });
}

function hasNamedContent(element: Element): boolean {
  if (element.matches(ignoredNameContent)) return false;
  const style = element.ownerDocument.defaultView?.getComputedStyle(element);
  if (style?.display === "none") return false;
  const visible = style?.visibility !== "hidden" && style?.visibility !== "collapse";
  if (visible && (element.getAttribute("aria-label")?.trim()
      || referencedElements(element, "aria-labelledby").length)) return true;
  if (element instanceof HTMLImageElement) return visible && Boolean(element.alt.trim());
  if (element instanceof SVGElement) {
    return visible && Boolean(element.querySelector("title")?.textContent?.trim());
  }
  return Array.from(element.childNodes).some((child) =>
    child instanceof Element
      ? hasNamedContent(child)
      : visible && child.nodeType === Node.TEXT_NODE && Boolean(child.textContent?.trim()),
  );
}

function hasAccessibleName(target: HTMLElement): boolean {
  if (target.getAttribute("aria-label")?.trim() || referencedElements(target, "aria-labelledby").length) {
    return true;
  }
  if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement
      || target instanceof HTMLTextAreaElement || target instanceof HTMLButtonElement) {
    if (target.labels?.length) return true;
  }
  if (target instanceof HTMLInputElement) {
    if (target.type === "image") return Boolean(target.alt.trim());
    if (target.type === "button") return Boolean(target.value.trim());
    if (target.type === "submit" || target.type === "reset") return true;
  }
  if (target instanceof HTMLImageElement) return Boolean(target.alt.trim());
  return target.matches(nameFromContentsSelector) && hasNamedContent(target);
}

function setAccessibleHint(target: HTMLElement, text: string): AccessibleHint | undefined {
  if (target.closest(ignoredNameContent) || target.matches("img[alt='']")) return undefined;
  const needsLabel = target.matches(labelableSelector) && !hasAccessibleName(target);
  if (!needsLabel && (target.getAttribute("aria-description")?.trim()
      || referencedElements(target, "aria-describedby").length)) {
    return undefined;
  }
  const attribute = needsLabel ? "aria-label" : "aria-description";
  const previous = target.getAttribute(attribute);
  target.setAttribute(attribute, text);
  return { attribute, previous, value: text };
}

function restoreAccessibleHint(target: HTMLElement, hint: AccessibleHint) {
  if (target.getAttribute(hint.attribute) !== hint.value) return;
  if (hint.previous === null) target.removeAttribute(hint.attribute);
  else target.setAttribute(hint.attribute, hint.previous);
}

function usesExistingTooltip(target: HTMLElement): boolean {
  return ["aria-describedby", "aria-labelledby"].some((attribute) =>
    referencedElements(target, attribute).some((element) => element.getAttribute("role") === "tooltip"),
  );
}

function changedAttributes(records: MutationRecord[], target: HTMLElement): Set<string> {
  return new Set(records.flatMap((record) =>
    record.target === target && record.attributeName ? [record.attributeName] : [],
  ));
}

export function WorkspaceTitleTooltips() {
  const tooltipId = useId();
  const [presentation, setPresentation] = useState<Presentation | undefined>();
  const onDismiss = useRef<(() => void) | null>(null);

  useEffect(() => {
    const view = window;
    const targetDocument = view.document;
    let active: ActiveTitle | undefined;
    let observer: MutationObserver | undefined;
    let discovery: { target: Element; source: Source; observer: MutationObserver } | undefined;
    let showTimer: number | undefined;
    let hideTimer: number | undefined;
    let keyboardNavigation = true;

    function clearTimers() {
      view.clearTimeout(showTimer);
      view.clearTimeout(hideTimer);
      showTimer = undefined;
      hideTimer = undefined;
    }

    function release(changed = new Set<string>(), updatePresentation = true) {
      clearTimers();
      if (!active) return;
      const { target, originalTitle, accessibleHint } = active;
      const pending = observer?.takeRecords() ?? [];
      for (const attribute of changedAttributes(pending, target)) changed.add(attribute);
      observer?.disconnect();
      observer = undefined;
      active = undefined;
      if (discovery && !discovery.target.isConnected) stopDiscovery();
      if (!changed.has("title") && target.getAttribute("title") === "") {
        target.setAttribute("title", originalTitle);
      }
      if (accessibleHint && !changed.has(accessibleHint.attribute)) {
        restoreAccessibleHint(target, accessibleHint);
      }
      if (updatePresentation) setPresentation(undefined);
    }

    function show(current: ActiveTitle) {
      if (active !== current || current.dismissed || current.managedByTooltip) return;
      if (!current.target.isConnected) {
        release();
        return;
      }
      current.visible = true;
      setPresentation({ target: current.target, text: current.originalTitle.trim() });
    }

    function scheduleShow(current: ActiveTitle, immediate = false) {
      if (current.visible || showTimer !== undefined || current.dismissed || current.managedByTooltip) return;
      if (immediate) {
        show(current);
        return;
      }
      showTimer = view.setTimeout(() => {
        showTimer = undefined;
        show(current);
      }, tooltipDelay);
    }

    function observeTarget(current: ActiveTitle) {
      const target = current.target;
      const observeTree = (targetObserver: MutationObserver) => {
        targetObserver.observe(target, {
          attributes: true,
          attributeFilter: ["title", "aria-label", "aria-labelledby", "aria-description", "aria-describedby"],
          childList: true,
        });
        // Check detachment on the anchor's ancestor chain while it is active.
        for (let parent = target.parentNode; parent; parent = parent.parentNode) {
          targetObserver.observe(parent, { childList: true });
        }
      };
      const targetObserver = new MutationObserver((records) => {
        if (active !== current) return;
        const changed = changedAttributes(records, target);
        if (!target.isConnected) {
          release(changed);
          return;
        }
        if (changed.has("title")) {
          const value = target.getAttribute("title");
          if (!value?.trim()) {
            const interaction = current.hovered ?? current.focused;
            const source = current.hovered ? "hovered" : "focused";
            release(changed);
            if (interaction?.isConnected && !current.dismissed) resolveTitle(interaction, source);
            return;
          }
          current.originalTitle = value;
          target.setAttribute("title", "");
        }
        if (changed.size || records.some((record) => record.target === target)) {
          const hint = current.accessibleHint;
          if (hint && !changed.has(hint.attribute)) restoreAccessibleHint(target, hint);
          current.managedByTooltip = usesExistingTooltip(target);
          current.accessibleHint = current.managedByTooltip
            ? undefined
            : setAccessibleHint(target, current.originalTitle.trim());
          // Consume only our own writes. Authored records were delivered above.
          targetObserver.takeRecords();
          if (current.managedByTooltip) {
            clearTimers();
            current.visible = false;
            setPresentation(undefined);
          } else if (current.visible) {
            show(current);
          } else if (current.hovered || current.focused) {
            scheduleShow(current);
          }
        }
        if (records.some((record) => record.type === "childList" && record.removedNodes.length)) {
          targetObserver.disconnect();
          observeTree(targetObserver);
        }
      });
      observeTree(targetObserver);
      return targetObserver;
    }

    function stopDiscovery() {
      discovery?.observer.disconnect();
      discovery = undefined;
    }

    function watchForTitle(target: Element, source: Source, owner?: HTMLElement) {
      if (target instanceof HTMLIFrameElement || target === owner) return;
      if (discovery?.target === target && discovery.source === source) return;
      stopDiscovery();
      const pendingObserver = new MutationObserver(() => {
        if (!target.isConnected) {
          stopDiscovery();
          if (active?.[source] === target) leave(source);
          return;
        }
        const found = findTitleTarget(target, active);
        if (found && found !== owner) {
          enter(found, source, target);
        } else if (!found && owner && active?.target === owner) {
          release();
          stopDiscovery();
          watchForTitle(target, source);
        }
      });
      // A title added between the event target and the current owner takes precedence.
      for (let element: Element | null = target; element; element = element.parentElement) {
        if (element === owner) {
          pendingObserver.observe(element, { childList: true });
          break;
        }
        pendingObserver.observe(element, { attributes: true, attributeFilter: ["title"], childList: true });
      }
      discovery = { target, source, observer: pendingObserver };
    }

    function resolveTitle(interaction: Element, source: Source) {
      const target = findTitleTarget(interaction, active);
      if (target) enter(target, source, interaction);
      else watchForTitle(interaction, source);
    }

    function enter(target: HTMLElement, source: Source, interaction: Element) {
      stopDiscovery();
      const previousVisible = Boolean(active?.visible);
      if (active?.target !== target) {
        release();
        const originalTitle = target.getAttribute("title");
        if (!originalTitle?.trim()) return;
        const managedByTooltip = usesExistingTooltip(target);
        const accessibleHint = managedByTooltip ? undefined : setAccessibleHint(target, originalTitle.trim());
        target.setAttribute("title", "");
        active = {
          target, originalTitle, accessibleHint, managedByTooltip,
          visible: false, dismissed: false,
        };
        observer = observeTarget(active);
      }
      if (!active) return;
      view.clearTimeout(hideTimer);
      hideTimer = undefined;
      active[source] = interaction;
      if (!active.dismissed) watchForTitle(interaction, source, target);
      scheduleShow(active, previousVisible);
    }

    function leave(source: Source) {
      if (!active) return;
      active[source] = undefined;
      if (active.hovered || active.focused) return;
      if (source === "focused" || !active.visible) {
        release();
      } else {
        clearTimers();
        hideTimer = view.setTimeout(release, tooltipDelay);
      }
    }

    function isTooltipContent(target: EventTarget | null) {
      return target instanceof Node && Boolean(targetDocument.getElementById(tooltipId)?.contains(target));
    }

    function pointerOver(event: PointerEvent) {
      if (event.pointerType === "touch" || !(event.target instanceof Element)) return;
      if (active && isTooltipContent(event.target)) {
        enter(active.target, "hovered", active.hovered ?? active.target);
      } else {
        resolveTitle(event.target, "hovered");
      }
    }

    function pointerOut(event: PointerEvent) {
      if (event.pointerType === "touch") return;
      if (discovery?.source === "hovered" && discovery.target === event.target) stopDiscovery();
      if (!active) return;
      const origin = isTooltipContent(event.target) ? active.target : findTitleTarget(event.target, active);
      if (origin === active.target && !isTooltipContent(event.relatedTarget)
          && findTitleTarget(event.relatedTarget, active) !== origin) {
        leave("hovered");
      }
    }

    function focusIn(event: FocusEvent) {
      if (!keyboardNavigation || !(event.target instanceof Element) || !event.target.matches(":focus-visible")) return;
      resolveTitle(event.target, "focused");
    }

    function focusOut(event: FocusEvent) {
      if (discovery?.source === "focused") stopDiscovery();
      if (active?.focused && findTitleTarget(event.relatedTarget, active) !== active.target) {
        leave("focused");
      }
    }

    function dismiss() {
      stopDiscovery();
      clearTimers();
      if (!active) return;
      if (!active.hovered && !active.focused) {
        release();
        return;
      }
      // Keep the native title suppressed until the active interaction ends.
      active.dismissed = true;
      if (active.visible) setPresentation(undefined);
      active.visible = false;
    }

    function pointerDown() {
      keyboardNavigation = false;
      dismiss();
    }

    function pointerCancel() {
      dismiss();
      leave("hovered");
    }

    function keyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        dismiss();
      } else if (!["Shift", "Control", "Alt", "Meta"].includes(event.key)) {
        keyboardNavigation = true;
      }
    }

    function reset() {
      stopDiscovery();
      release();
    }

    function visibilityChange() {
      if (targetDocument.visibilityState === "hidden") reset();
    }

    onDismiss.current = dismiss;
    targetDocument.addEventListener("pointerover", pointerOver, true);
    targetDocument.addEventListener("pointerout", pointerOut, true);
    targetDocument.addEventListener("pointerdown", pointerDown, true);
    targetDocument.addEventListener("pointercancel", pointerCancel, true);
    targetDocument.addEventListener("focusin", focusIn, true);
    targetDocument.addEventListener("focusout", focusOut, true);
    targetDocument.addEventListener("click", dismiss, true);
    targetDocument.addEventListener("scroll", dismiss, true);
    targetDocument.addEventListener("keydown", keyDown, true);
    targetDocument.addEventListener("visibilitychange", visibilityChange);
    view.addEventListener("blur", reset);
    return () => {
      onDismiss.current = null;
      targetDocument.removeEventListener("pointerover", pointerOver, true);
      targetDocument.removeEventListener("pointerout", pointerOut, true);
      targetDocument.removeEventListener("pointerdown", pointerDown, true);
      targetDocument.removeEventListener("pointercancel", pointerCancel, true);
      targetDocument.removeEventListener("focusin", focusIn, true);
      targetDocument.removeEventListener("focusout", focusOut, true);
      targetDocument.removeEventListener("click", dismiss, true);
      targetDocument.removeEventListener("scroll", dismiss, true);
      targetDocument.removeEventListener("keydown", keyDown, true);
      targetDocument.removeEventListener("visibilitychange", visibilityChange);
      view.removeEventListener("blur", reset);
      stopDiscovery();
      release(undefined, false);
    };
  }, [tooltipId]);

  const onVisibleChange = useCallback((_event: unknown, data: { visible: boolean }) => {
    if (!data.visible) onDismiss.current?.();
  }, []);

  return (
    <Tooltip
      content={{ id: tooltipId, className: "workspace-title-tooltip", children: presentation?.text ?? "" }}
      onVisibleChange={onVisibleChange}
      positioning={{ target: presentation?.target ?? null }}
      relationship="inaccessible"
      visible={Boolean(presentation)}
    />
  );
}
