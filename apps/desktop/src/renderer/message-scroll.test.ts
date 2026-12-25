import { afterEach, describe, expect, it, vi } from "vitest";
import { captureMessageAnchor, restoreMessageAnchor, scrollToLatest } from "./message-scroll";

function pane(distance = 60) {
  return { scrollHeight: 1000, clientHeight: 400, scrollTop: 600 - distance, scrollTo: vi.fn() } as unknown as HTMLElement;
}

describe("Message scroll policy", () => {
  afterEach(() => vi.restoreAllMocks());
  it("opens at the end without animating through history", () => {
    const node = pane(); scrollToLatest(node, false);
    expect(node.scrollTop).toBe(1000); expect(node.scrollTo).not.toHaveBeenCalled();
  });
  it("uses interruptible native smooth scrolling for a nearby new message", () => {
    const node = pane(); scrollToLatest(node, true);
    expect(node.scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: "smooth" });
  });
  it("does not animate a long journey from older history", () => {
    const node = pane(500); scrollToLatest(node, true);
    expect(node.scrollTop).toBe(1000); expect(node.scrollTo).not.toHaveBeenCalled();
  });
  it("does not restart scrolling when already at the end", () => {
    const node = pane(0); scrollToLatest(node, true);
    expect(node.scrollTo).not.toHaveBeenCalled(); expect(node.scrollTop).toBe(600);
  });
  it("honours reduced motion / forced colours", () => {
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true })));
    try {
      const node = pane(); scrollToLatest(node, true);
      expect(node.scrollTop).toBe(1000); expect(node.scrollTo).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
  it("does not run animation in a hidden window", () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const node = pane(); scrollToLatest(node, true);
    expect(node.scrollTo).not.toHaveBeenCalled(); expect(node.scrollTop).toBe(1000);
  });
  it("falls back without scrollTo support", () => {
    const node = pane(); Object.defineProperty(node, "scrollTo", { value: undefined });
    scrollToLatest(node, true); expect(node.scrollTop).toBe(1000);
  });
});

it("restores the pixel offset of a visible surviving bubble after either edge is evicted", () => {
  const scroll = document.createElement("div");
  scroll.scrollTop = 500;
  const rect = (top: number, bottom: number) => ({ top, bottom, height: bottom - top } as DOMRect);
  vi.spyOn(scroll, "getBoundingClientRect").mockReturnValue(rect(100, 500));
  scroll.innerHTML = '<div data-message-row-id="trimmed"><div data-message-id="trimmed"></div></div>'
    + '<div data-message-row-id="survives"><div data-message-id="survives"></div></div>';
  const [trimmed, survives] = scroll.querySelectorAll<HTMLElement>("[data-message-id]");
  vi.spyOn(trimmed!, "getBoundingClientRect").mockReturnValue(rect(98, 140));
  const survivingRect = vi.spyOn(survives!, "getBoundingClientRect").mockReturnValue(rect(135, 190));
  expect(captureMessageAnchor(scroll)).toEqual({ id: "survives", offset: 35 });
  expect(captureMessageAnchor(scroll, new Set(["trimmed"]))).toEqual({ id: "trimmed", offset: -2 });
  const anchor = captureMessageAnchor(scroll, new Set(["survives"]));
  expect(anchor).toEqual({ id: "survives", offset: 35 });
  trimmed?.parentElement?.remove();
  survivingRect.mockReturnValue(rect(280, 335));
  expect(restoreMessageAnchor(scroll, anchor!)).toBe(true);
  expect(scroll.scrollTop).toBe(645);
  survivingRect.mockReturnValue(rect(73, 128));
  expect(restoreMessageAnchor(scroll, anchor!)).toBe(true);
  expect(scroll.scrollTop).toBe(583);
});
