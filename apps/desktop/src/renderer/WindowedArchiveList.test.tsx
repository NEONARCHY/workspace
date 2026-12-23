import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ArchivePage } from "@yuksalish/contracts";
import { WindowedArchiveList } from "./WindowedArchiveList";

type Item = { id: string };
const page = (offset: number, prefix = "item"): ArchivePage<Item> => ({ items: Array.from({ length: Math.min(15, 60 - offset) }, (_, i) => ({ id: `${prefix}-${offset + i}` })), offset, total: 60 });
const key = (item: Item) => item.id;
const row = (item: Item) => <span>{item.id}</span>;
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function mount(loadPage: (offset: number, signal: AbortSignal) => Promise<ArchivePage<Item>>, resetKey = "first") {
  return render(<WindowedArchiveList ariaLabel="Архив" resetKey={resetKey} loadPage={loadPage} getKey={key} renderItem={row} />);
}
const ids = () => within(screen.getByRole("list", { name: "Архив: записи" })).getAllByRole("listitem").map((item) => item.textContent);
const expected = (start: number, end: number) => Array.from({ length: end - start }, (_, i) => `item-${start + i}`);
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("bounded archive window", () => {
  it("loads 15 initially and evicts the opposite page in both directions", async () => {
    const load = vi.fn(async (offset: number, signal: AbortSignal) => { void signal; return page(offset); });
    mount(load);
    await screen.findByText("item-14");
    expect(ids()).toEqual(expected(0, 15));
    expect(load).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Следующие 15" }));
    await screen.findByText("item-29");
    expect(ids()).toEqual(expected(0, 30));
    fireEvent.click(screen.getByRole("button", { name: "Следующие 15" }));
    await screen.findByText("item-44");
    expect(ids()).toEqual(expected(15, 45));
    fireEvent.click(screen.getByRole("button", { name: "Предыдущие 15" }));
    await screen.findByText("item-0");
    expect(ids()).toEqual(expected(0, 30));
    expect(load.mock.calls.map(([offset]) => offset)).toEqual([0, 15, 30, 0]);
  });

  it("preserves existing records after a page error and retries that page", async () => {
    const load = vi.fn(async (offset: number, signal: AbortSignal) => {
      void signal;
      if (offset === 15 && load.mock.calls.filter(([value]) => value === 15).length === 1) throw new Error("Ошибка страницы");
      return page(offset);
    });
    mount(load);
    await screen.findByText("item-14");
    fireEvent.click(screen.getByRole("button", { name: "Следующие 15" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Ошибка страницы");
    expect(ids()).toEqual(expected(0, 15));
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    await screen.findByText("item-29");
    expect(ids()).toEqual(expected(0, 30));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(load.mock.calls.map(([offset]) => offset)).toEqual([0, 15, 15]);
  });

  it("retries a failed initial load", async () => {
    const load = vi.fn(async (offset: number, signal: AbortSignal) => {
      void signal;
      if (load.mock.calls.length === 1) throw new Error("Ошибка начала");
      return page(offset);
    });
    mount(load);
    expect(await screen.findByRole("alert")).toHaveTextContent("Ошибка начала");
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    await screen.findByText("item-14");
    expect(ids()).toEqual(expected(0, 15));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("aborts the old generation on reset and ignores late responses after reset and unmount", async () => {
    const first = deferred<ArchivePage<Item>>(), second = deferred<ArchivePage<Item>>(), third = deferred<ArchivePage<Item>>();
    const load = vi.fn((offset: number, signal: AbortSignal) => { void offset; void signal; return [first, second, third][load.mock.calls.length - 1]!.promise; });
    const view = mount(load);
    const firstSignal = load.mock.calls[0]![1];
    view.rerender(<WindowedArchiveList ariaLabel="Архив" resetKey="second" loadPage={load} getKey={key} renderItem={row} />);
    expect(firstSignal.aborted).toBe(true);
    await act(async () => { first.resolve(page(0, "stale")); });
    expect(screen.queryByText("stale-0")).toBeNull();
    await act(async () => { second.resolve(page(0, "fresh")); });
    expect(screen.getByText("fresh-0")).toBeInTheDocument();
    view.rerender(<WindowedArchiveList ariaLabel="Архив" resetKey="third" loadPage={load} getKey={key} renderItem={row} />);
    expect(screen.queryByText("fresh-0")).toBeNull();
    const thirdSignal = load.mock.calls[2]![1];
    view.unmount();
    expect(thirdSignal.aborted).toBe(true);
    await act(async () => { third.resolve(page(0, "late")); });
    expect(screen.queryByText("late-0")).toBeNull();
  });

  it("coalesces repeated scroll and wheel input while a page is in flight", async () => {
    const next = deferred<ArchivePage<Item>>();
    const load = vi.fn((offset: number, signal: AbortSignal) => { void signal; return offset === 0 ? Promise.resolve(page(0)) : next.promise; });
    mount(load);
    await screen.findByText("item-14");
    const rail = screen.getByRole("list", { name: "Архив: записи" });
    Object.defineProperties(rail, { clientHeight: { value: 300 }, scrollHeight: { value: 1000 } });
    rail.scrollTop = 690;
    fireEvent.scroll(rail);
    fireEvent.wheel(rail, { deltaY: 100 });
    fireEvent.scroll(rail);
    fireEvent.wheel(rail, { deltaY: 100 });
    expect(load.mock.calls.map(([offset]) => offset)).toEqual([0, 15]);
    await act(async () => { next.resolve(page(15)); });
    await waitFor(() => expect(ids()).toEqual(expected(0, 30)));
    expect(load).toHaveBeenCalledTimes(2);
  });
});
