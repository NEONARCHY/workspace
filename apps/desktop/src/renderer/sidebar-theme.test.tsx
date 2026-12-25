import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SidebarAppearanceSettings } from "./SidebarAppearanceSettings";
import { useSidebarTheme } from "./sidebar-theme";

afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

it("defaults to pastel and ignores invalid saved values", () => {
  const { result, rerender } = renderHook(({ id }) => useSidebarTheme(id), { initialProps: { id: "default" } });
  expect(result.current.theme).toBe("pastel");
  localStorage.setItem("yuksalish:sidebar-theme:invalid", "unknown");
  rerender({ id: "invalid" });
  expect(result.current.theme).toBe("pastel");
});

it("persists explicit choices, updates consumers and restores them after remount", () => {
  const first = renderHook(() => useSidebarTheme("saved"));
  const second = renderHook(() => useSidebarTheme("saved"));
  act(() => { expect(first.result.current.setTheme("dark")).toBe(true); });
  expect(second.result.current.theme).toBe("dark");
  expect(localStorage.getItem("yuksalish:sidebar-theme:saved")).toBe("dark");
  first.unmount(); second.unmount();
  expect(renderHook(() => useSidebarTheme("saved")).result.current.theme).toBe("dark");
});

it("separates employees' preferences without stale state on account changes", () => {
  localStorage.setItem("yuksalish:sidebar-theme:one", "dark");
  const { result, rerender } = renderHook(({ id }) => useSidebarTheme(id), { initialProps: { id: "one" } });
  expect(result.current.theme).toBe("dark");
  rerender({ id: "two" });
  expect(result.current.theme).toBe("pastel");
  rerender({ id: "one" });
  expect(result.current.theme).toBe("dark");
});

it("follows changes and resets from another browser tab", () => {
  const { result } = renderHook(() => useSidebarTheme("tabs"));
  act(() => {
    localStorage.setItem("yuksalish:sidebar-theme:tabs", "dark");
    window.dispatchEvent(new StorageEvent("storage", { key: "yuksalish:sidebar-theme:tabs", storageArea: localStorage }));
  });
  expect(result.current.theme).toBe("dark");
  act(() => { localStorage.clear(); window.dispatchEvent(new StorageEvent("storage", { key: null, storageArea: localStorage })); });
  expect(result.current.theme).toBe("pastel");
});

it("applies a session-only choice and reports unavailable persistence", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Storage unavailable"); });
  render(<SidebarAppearanceSettings userId="blocked-write" />);
  fireEvent.click(screen.getByRole("button", { name: "Тёмный" }));
  expect(screen.getByRole("button", { name: "Тёмный" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("status")).toHaveTextContent("не удалось сохранить");
});

it("provides labelled choices and allows restoring the default", () => {
  render(<SidebarAppearanceSettings userId="choices" />);
  expect(screen.getByRole("group", { name: "Цвет бокового меню" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Тёмный" }));
  expect(screen.getByRole("button", { name: "Тёмный" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "Пастельный По умолчанию" }));
  expect(screen.getByRole("button", { name: "Пастельный По умолчанию" })).toHaveAttribute("aria-pressed", "true");
});

it.each(["blue-teal", "navy"])("keeps an earlier explicit %s choice dark", (saved) => {
  localStorage.setItem("yuksalish:sidebar-theme:earlier", saved);
  expect(renderHook(() => useSidebarTheme("earlier")).result.current.theme).toBe("dark");
});

it("moves the earlier light default to pastel and keeps an explicit white choice", () => {
  localStorage.setItem("yuksalish:sidebar-theme:earlier-light", "light");
  expect(renderHook(() => useSidebarTheme("earlier-light")).result.current.theme).toBe("pastel");
  localStorage.setItem("yuksalish:sidebar-theme:white", "white");
  expect(renderHook(() => useSidebarTheme("white")).result.current.theme).toBe("white");
});
