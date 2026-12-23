import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { SpatialBoard, SpatialCard, SpatialLane } from "./SpatialBoard";
import { dropSpatialCard, installSpatialGeometry, startSpatialDrag } from "./spatial-test-helpers";

beforeEach(() => { installSpatialGeometry(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function setup(allowed = true, onMove = vi.fn(async () => undefined)) {
  render(<SpatialBoard interactionMode="payment" canDrop={(_, lane) => allowed && lane === "next"} onMove={onMove}>
    <SpatialLane id="start"><SpatialCard id="one" lane="start" label="План" disabled={!allowed}><button>План</button></SpatialCard></SpatialLane>
    <SpatialLane id="next">Согласование</SpatialLane><SpatialLane id="closed">Архив</SpatialLane>
  </SpatialBoard>);
  return { onMove, card: document.querySelector('[data-spatial-card="one"]')!, next: document.querySelector('[data-spatial-lane="next"]')! };
}
describe("Spatial object transfer", () => {
  it("keeps cards stationary when a render follows board or lane scrolling", () => {
    let top = 160;
    let left = 340;
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
      const boardRail = this.closest<HTMLElement>("[data-test-board-rail]");
      const laneRail = this.closest<HTMLElement>("[data-test-lane-rail]");
      return new DOMRect(left - (boardRail?.scrollLeft ?? 0), top - (laneRail?.scrollTop ?? 0), 280, 110);
    });
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(function (this: HTMLElement) {
      return this.parentElement;
    });
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-spatial-card") ? left : 0;
    });
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-spatial-card") ? top : 0;
    });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(280);

    const content = (lane = "start") => <SpatialBoard canDrop={() => true} onMove={() => {}}>
      <div data-test-board-rail role="region" aria-label="Доска">
        <SpatialLane id={lane}>
          <div data-test-lane-rail role="region" aria-label="Колонка">
            <SpatialCard id="one" lane={lane} label="План"><button>План</button></SpatialCard>
          </div>
        </SpatialLane>
      </div>
    </SpatialBoard>;
    const view = render(content());
    const card = document.querySelector('[data-spatial-card="one"]')!;
    const cancel = vi.fn();
    const animate = vi.fn(() => ({ cancel }));
    Object.defineProperty(card, "animate", { value: animate });

    screen.getByRole("region", { name: "Доска" }).scrollLeft = 240;
    screen.getByRole("region", { name: "Колонка" }).scrollTop = 80;
    view.rerender(content());
    expect(animate).not.toHaveBeenCalled();

    left += 50;
    top += 70;
    view.rerender(content());
    expect(animate).toHaveBeenCalledExactlyOnceWith(
      [{ transform: "translate(-50px, -70px)" }, { transform: "translate(0, 0)" }],
      expect.objectContaining({ duration: 240 }),
    );

    view.rerender(content());
    expect(animate).toHaveBeenCalledTimes(1);
    expect(cancel).not.toHaveBeenCalled();

    view.rerender(content("next"));
    expect(screen.getByRole("button", { name: "План" }).closest("[data-spatial-card]")).toBe(card);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it.each([200, 0])("settles an external lane change with a source scroll position of %i after removal", remainingScroll => {
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-spatial-card")
        ? this.closest<HTMLElement>("[data-spatial-lane]") : this.parentElement;
    });
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) {
      return this.dataset.spatialLane === "next" ? 320 : 0;
    });
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockReturnValue(0);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(280);
    const animate = vi.fn();
    const content = (lane: string) => <SpatialBoard canDrop={() => true} onMove={() => {}}>
      <div role="region" aria-label="Доска">
        {["start", "next"].map(column => <SpatialLane id={column} key={column}>
          <div role="region" aria-label={column}>
            {lane === column && <SpatialCard id="one" lane={column} label="План">
              <button ref={button => {
                const card = button?.closest("[data-spatial-card]");
                if (card) Object.defineProperty(card, "animate", { configurable: true, value: animate });
              }}>План</button>
            </SpatialCard>}
          </div>
        </SpatialLane>)}
      </div>
    </SpatialBoard>;
    const view = render(content("start"));
    screen.getByRole("region", { name: "Доска" }).scrollLeft = 170;
    const source = screen.getByRole("region", { name: "start" });
    Object.defineProperty(source, "scrollTop", {
      get: () => source.querySelector("[data-spatial-card]") ? 200 : remainingScroll,
    });
    expect(source.scrollTop).toBe(200);
    screen.getByRole("region", { name: "next" }).scrollTop = 35;

    view.rerender(content("next"));
    expect(source.scrollTop).toBe(remainingScroll);
    expect(screen.getByRole("button", { name: "План" }).closest("[data-spatial-lane]"))
      .toHaveAttribute("data-spatial-lane", "next");
    expect(animate).not.toHaveBeenCalled();
  });

  it("lets a finger scroll the card body but retains explicit grip transfer", async () => {
    class TouchPointer extends MouseEvent {
      readonly pointerType = "touch";
      readonly pointerId = 1;
      readonly isPrimary = true;
    }
    vi.stubGlobal("PointerEvent", TouchPointer);
    const { card, next, onMove } = setup();
    fireEvent.pointerDown(card, { clientX: 30, clientY: 120, button: 0 });
    await act(async () => { fireEvent.pointerMove(document, { clientX: 150, clientY: 160 }); });
    expect(document.querySelector(".spatial-drag-preview")).toBeNull();
    fireEvent.pointerUp(document);
    expect(onMove).not.toHaveBeenCalled();
    await dropSpatialCard(card, next);
    await waitFor(() => expect(onMove).toHaveBeenCalledExactlyOnceWith("one", "next"));
  });
  it("lifts a real overlay, preserves the source and highlights only allowed destinations", async () => {
    const { card, next, onMove } = setup();
    await startSpatialDrag(card, next);
    expect(document.querySelector(".spatial-drag-preview")).not.toBeNull();
    expect(card).toHaveClass("is-lifted");
    expect(document.documentElement).toHaveClass("spatial-drag-active");
    expect(next).toHaveClass("is-target");
    expect(document.querySelector('[data-spatial-lane="closed"]')).not.toHaveClass("is-receptive");
    expect(document.querySelector('[draggable="true"]')).toBeNull();
    fireEvent.keyDown(document, { key: "Escape", code: "Escape" });
    await waitFor(() => expect(document.documentElement).not.toHaveClass("spatial-drag-active"));
    expect(onMove).not.toHaveBeenCalled();
  });
  it("shows restrained feedback over an unavailable destination and never executes it", async () => {
    const { card, next, onMove } = setup();
    const closed = document.querySelector('[data-spatial-lane="closed"]')!;
    await startSpatialDrag(card, next);
    const destination = closed.getBoundingClientRect();
    await act(async () => {
      fireEvent.pointerMove(document, { clientX: destination.left + 120, clientY: destination.top + 150, pointerId: 1, isPrimary: true });
    });
    expect(closed).toHaveClass("is-unavailable");
    expect(closed).toHaveAttribute("data-drop-state", "unavailable");
    expect(closed).toHaveTextContent("Недоступно для переноса");
    await act(async () => { fireEvent.pointerUp(document, { pointerId: 1, isPrimary: true }); });
    expect(onMove).not.toHaveBeenCalled();
  });
  it("calls the existing mutation once and leaves the canonical source unchanged without confirmation", async () => {
    const { card, next, onMove } = setup();
    await dropSpatialCard(card, next);
    await waitFor(() => expect(onMove).toHaveBeenCalledExactlyOnceWith("one", "next"));
    expect(card.closest("[data-spatial-lane]")).toHaveAttribute("data-spatial-lane", "start");
  });
  it("does not offer or execute a drag without permission", async () => {
    const { card, next, onMove } = setup(false);
    expect(screen.queryByRole("button", { name: "Перенести: План" })).toBeNull();
    await dropSpatialCard(card, next);
    expect(onMove).not.toHaveBeenCalled();
  });
  it("keeps the object at its source until confirmation, then settles in the canonical destination", async () => {
    let confirm!: () => void;
    const accepted = new Promise<void>(resolve => { confirm = resolve; });
    function ConfirmedBoard() {
      const [lane, setLane] = useState("start");
      return <SpatialBoard canDrop={(_, target) => target === "next"} onMove={async () => { await accepted; setLane("next"); }}>
        {["start", "next"].map(id => <SpatialLane id={id} key={id}>{lane === id ? <SpatialCard id="one" lane={lane} label="План"><button>План</button></SpatialCard> : null}</SpatialLane>)}
      </SpatialBoard>;
    }
    render(<ConfirmedBoard />);
    await dropSpatialCard(document.querySelector('[data-spatial-card="one"]')!, document.querySelector('[data-spatial-lane="next"]')!);
    expect(document.querySelector('[data-spatial-lane="start"] [data-spatial-card="one"]')).not.toBeNull();
    expect(document.querySelector('[data-spatial-card="one"]')).toHaveClass("is-committing");
    expect(document.querySelector('[data-spatial-card="one"]')).not.toHaveClass("is-lifted");
    expect(screen.getByText("Сохраняем переход…")).toHaveAttribute("role", "status");
    await act(async () => { confirm(); await accepted; });
    await waitFor(() => expect(document.querySelector('[data-spatial-lane="next"] [data-spatial-card="one"]')).not.toBeNull());
    await waitFor(() => expect(document.querySelector('[data-spatial-lane="next"]')).toHaveClass("is-landing"));
    await waitFor(() => expect(document.querySelector('[data-spatial-card="one"]')).not.toHaveClass("is-lifted"));
    const landedCard = document.querySelector<HTMLElement>('[data-spatial-lane="next"] [data-spatial-card="one"]')!;
    await waitFor(() => expect(landedCard).toHaveAttribute("data-hover-suppressed", "true"));
    expect(landedCard.style.transform).toBe("none");
    fireEvent.pointerLeave(landedCard);
    expect(landedCard).not.toHaveAttribute("data-hover-suppressed");
    expect(landedCard.style.transform).toBe("");
  });
  it("restores the source and permits retry after a server rejection", async () => {
    const onMove = vi.fn(async () => { throw new Error("Permission changed"); });
    const { card, next } = setup(true, onMove);
    await dropSpatialCard(card, next);
    await waitFor(() => expect(screen.getByText(/Переход не подтверждён/)).toHaveAttribute("role", "status"));
    await waitFor(() => expect(card).not.toHaveClass("is-lifted"));
    await waitFor(() => expect(card).not.toHaveClass("is-committing"));
    expect(next).not.toHaveClass("is-landing");
    expect(card.closest("[data-spatial-lane]")).toHaveAttribute("data-spatial-lane", "start");
    await dropSpatialCard(card, next);
    expect(onMove).toHaveBeenCalledTimes(2);
  });
  it("cancels a keyboard lift without changing data", async () => {
    const { onMove } = setup();
    const handle = screen.getByRole("button", { name: "Перенести: План" });
    handle.focus();
    fireEvent.keyDown(handle, { key: " ", code: "Space" });
    await waitFor(() => expect(document.querySelector(".spatial-drag-preview")).not.toBeNull());
    fireEvent.keyDown(document, { key: "Escape", code: "Escape" });
    await waitFor(() => expect(document.querySelector(".spatial-card")).not.toHaveClass("is-lifted"));
    expect(onMove).not.toHaveBeenCalled();
  });
});
