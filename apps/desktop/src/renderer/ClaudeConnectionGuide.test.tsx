import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { afterEach, expect, it, vi } from "vitest";
import { ClaudeConnectionGuide } from "./ClaudeConnectionGuide";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function guide() { return render(<FluentProvider theme={webLightTheme}><ClaudeConnectionGuide /></FluentProvider>); }

it("copies the connection address without starting an authorization or operation", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  guide();
  fireEvent.click(screen.getByRole("button", { name: "Скопировать адрес" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Адрес скопирован.");
  expect(writeText).toHaveBeenCalledExactlyOnceWith("https://workspace.opinions.uz/mcp");
});

it("copies a chosen example and keeps reconnect help available", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  guide();
  fireEvent.click(screen.getByRole("button", { name: "Скопировать пример: Календарь" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Пример скопирован.");
  expect(writeText).toHaveBeenCalledExactlyOnceWith("Запланируй встречу с командой завтра с 10:00 до 11:00.");
  fireEvent.click(screen.getByText("Уже подключено или не получается войти?"));
  expect(screen.getByText(/Ранее выданный доступ сам не расширяется/)).toBeVisible();
});

it("explains manual copying if the clipboard is unavailable", async () => {
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: vi.fn().mockRejectedValue(new Error("Denied")) } });
  guide();
  fireEvent.click(screen.getByRole("button", { name: "Скопировать адрес" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("скопируйте вручную");
  expect(screen.getByRole("textbox", { name: "Адрес коннектора" })).toHaveValue("https://workspace.opinions.uz/mcp");
});
