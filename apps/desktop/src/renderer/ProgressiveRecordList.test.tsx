import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ProgressiveRecordList } from "./ProgressiveRecordList";
import { SpatialRecordHandoffContext } from "./spatial-record-handoff";

const records = Array.from({ length: 45 }, (_, index) => ({ id: String(index + 1) }));
const movedRecord = { id: "moved" };
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function mockObservers() {
  const observers: { root?: Element | Document | null; intersect: () => void; disconnect: ReturnType<typeof vi.fn> }[] = [];
  vi.stubGlobal("IntersectionObserver", class {
    disconnect = vi.fn();
    observe = vi.fn();
    constructor(callback: IntersectionObserverCallback, { root }: IntersectionObserverInit = {}) {
      observers.push({
        root, disconnect: this.disconnect,
        intersect: () => callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver),
      });
    }
  });
  return observers;
}

it("loads fifteen at a time inside the actual scroll area and restores the first new record's focus", () => {
  const observers = mockObservers();
  const list = (resetKey: string) => <section className="workspace-view">
    <div role="region" aria-label="Прокрутка записей" style={{ overflowY: "auto" }}>
      <ProgressiveRecordList items={records} resetKey={resetKey} focusSelector=".record-open">
        {record => <button className="record-open" key={record.id}>Запись {record.id}</button>}
      </ProgressiveRecordList>
    </div>
  </section>;
  const view = render(list("all"));
  const root = screen.getByRole("region", { name: "Прокрутка записей" });
  expect(observers[0]?.root).toBe(root);
  expect(screen.queryByText("Запись 16")).not.toBeInTheDocument();
  act(() => observers[0]?.intersect());
  expect(screen.getByText("Запись 30")).toBeInTheDocument();
  expect(screen.queryByText("Запись 31")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Показать ещё 15" }));
  expect(screen.getByText("Запись 31")).toHaveFocus();
  root.scrollTop = 160;
  view.rerender(list("filtered"));
  expect(root.scrollTop).toBe(0);
  expect(screen.queryByText("Запись 16")).not.toBeInTheDocument();
  expect(observers[0]?.disconnect).toHaveBeenCalled();
});

it("focuses the first new record when loading is requested before the list's first passive effects", () => {
  mockObservers();
  function ListWithEarlyClick() {
    useLayoutEffect(() => {
      screen.getByRole("button", { name: "Показать ещё 15" }).click();
    }, []);
    return <ProgressiveRecordList items={records} resetKey="all" focusSelector=".record-open">
      {record => <button className="record-open" key={record.id}>Запись {record.id}</button>}
    </ProgressiveRecordList>;
  }
  render(<ListWithEarlyClick />);
  expect(screen.getByText("Показано 30 из 45")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Запись 16" })).toHaveFocus();
});

it("retains one handoff beyond the loaded range without chasing it through batches", () => {
  const observers = mockObservers();
  const allRecords = [...records, movedRecord];
  const list = (retaining: boolean) => <SpatialRecordHandoffContext.Provider value={{
    pending: null, focused: retaining ? { id: movedRecord.id, lane: "next" } : null,
  }}>
    <ProgressiveRecordList boardLane="next" items={allRecords} resetKey="all" focusSelector=".record-open">
      {record => <button className="record-open" key={record.id}>{record.id === movedRecord.id ? "Заявка" : record.id}</button>}
    </ProgressiveRecordList>
  </SpatialRecordHandoffContext.Provider>;
  const view = render(list(false));
  expect(screen.queryByRole("button", { name: "Заявка" })).not.toBeInTheDocument();
  view.rerender(list(true));
  expect(screen.getByText("Показано 16 из 46")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Заявка" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "16" })).not.toBeInTheDocument();
  const observerCount = observers.length;
  observers.forEach(observer => act(() => observer.intersect()));
  expect(observers).toHaveLength(observerCount);
  expect(screen.queryByRole("button", { name: "16" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Показать ещё 15" }));
  expect(screen.getByRole("button", { name: "16" })).toHaveFocus();
  expect(screen.getByRole("button", { name: "Заявка" })).toBeInTheDocument();
  view.rerender(list(false));
  expect(screen.queryByRole("button", { name: "Заявка" })).not.toBeInTheDocument();
  expect(observers.length).toBeGreaterThan(observerCount);
});
