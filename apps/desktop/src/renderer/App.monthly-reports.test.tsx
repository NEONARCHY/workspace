import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { MonthlyOverview } from "@yuksalish/contracts";
import { App } from "./App";
import { clickWithFocus, loginToWorkspace, mockServer, render, response } from "./app-test-harness";
import "./TeamDashboardView";

const monthly: MonthlyOverview = {
  today: "2026-11-25", activeMonth: "2026-11-01", dashboardVisible: true,
  canReview: true, canAuthorize: false, canConfigure: false, reminderMonth: null,
  payrollNotice: null, payrollNoticeId: null, reports: [], cycles: [{
    month: "2026-11-01", reminderOn: "2026-11-25", total: 1, submitted: 0,
    authorizedAt: null, authorizedByName: null, comment: "", canSubmit: true,
    members: [{ userId: "aziza", name: "Тестовая Азиза", department: "ЦА", report: null }],
  }],
};
function serverWithMonthly(data = monthly) {
  const server = mockServer();
  const original = server.getMockImplementation()!;
  server.mockImplementation(async (input, options) => {
    if (String(input).endsWith("/monthly-reports")) return response(data);
    if (String(input).endsWith("/monthly-reports/calendar/days")) return response([]);
    return original(input, options);
  });
  return server;
}

afterEach(() => window.history.replaceState(null, "", "/"));

function mockMobileBrowser(view: boolean, moduleKey = "ai_monthly_reports") {
  const server = serverWithMonthly();
  const original = server.getMockImplementation()!;
  server.mockImplementation(async (input, options) => {
    const url = String(input).replace("/auth/web/", "/auth/");
    const result = await original(url, options);
    if (!new URL(url).pathname.endsWith("/workspace/bootstrap")) return result;
    const data = await result.json();
    return response({
      ...data,
      moduleAccess: [{ moduleKey, permissions: { view, create: view } }],
    });
  });
  vi.stubGlobal("yuksalish", undefined);
  return server;
}

it.each([
  { view: true, linked: "ai_monthly_reports", opensReport: true },
  { view: false, linked: "ai_monthly_reports", opensReport: false },
  { view: true, linked: "ai_monthly_reports&mobileModule=ai_referent", opensReport: false },
  { view: true, linked: "employees", opensReport: false },
])("routes a mobile link after browser login ($linked, view=$view)", async ({ view, linked, opensReport }) => {
  mockMobileBrowser(view);
  window.history.replaceState(null, "", `/?mobileModule=${linked}&preserved=1#fragment`);
  render(<App />);
  await screen.findByRole("button", { name: "Войти" });
  expect(window.location.search).toContain("mobileModule=");
  fireEvent.change(screen.getByLabelText(/^Логин/), { target: { value: "aziza" } });
  fireEvent.change(screen.getByLabelText(/^Пароль/), { target: { value: "Yuksalish-Local-2026!" } });
  fireEvent.click(screen.getByRole("button", { name: "Войти" }));
  if (opensReport) {
    expect(await screen.findByRole("heading", { name: "Ойлик ҳисоботлар" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Прикрепить файлы отчёта" })).toBeInTheDocument();
  } else {
    expect(await screen.findByRole("heading", { name: /Добрый день/ })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Ойлик ҳисоботлар" })).not.toBeInTheDocument();
  }
  expect(window.location.search + window.location.hash).toBe("?preserved=1#fragment");
});

it("opens the mobile link with a restored browser session", async () => {
  const server = mockMobileBrowser(true);
  vi.spyOn(document, "cookie", "get").mockReturnValue("__Host-yuksalish_csrf=test-token");
  window.history.replaceState(null, "", "/?mobileModule=ai_monthly_reports");
  render(<App />);
  expect(await screen.findByRole("button", { name: "Прикрепить файлы отчёта" })).toBeInTheDocument();
  expect(server.mock.calls.some(([input]) => String(input).endsWith("/auth/web/refresh"))).toBe(true);
  expect(window.location.search).toBe("");
});

it("keeps navigation and release history out of the embedded iPhone screen", async () => {
  mockMobileBrowser(true);
  vi.spyOn(document, "cookie", "get").mockReturnValue("__Host-yuksalish_csrf=test-token");
  window.history.replaceState(null, "", "/?mobileModule=ai_monthly_reports&mobileEmbedded=1");
  const { container } = render(<App />);
  expect(await screen.findByRole("button", { name: "Прикрепить файлы отчёта" })).toBeInTheDocument();
  expect(container.querySelector(".embedded-workspace")).toBeInTheDocument();
  expect(screen.queryByRole("complementary", { name: "Основная навигация" })).not.toBeInTheDocument();
  expect(screen.queryByRole("dialog", { name: "Что изменилось в Workspace" })).not.toBeInTheDocument();
  expect(window.location.search).toBe("?mobileModule=ai_monthly_reports&mobileEmbedded=1");
});

it.each([
  { linked: "calendar", role: "region" as const, label: "Календарь" },
  { linked: "assistant", role: "textbox" as const, label: "Сообщение ассистенту" },
  { linked: "settings", role: "dialog" as const, label: "Настройки профиля" },
])("opens $linked after restoring an embedded Workspace session", async ({ linked, role, label }) => {
  mockMobileBrowser(linked !== "settings", linked);
  vi.spyOn(document, "cookie", "get").mockReturnValue("__Host-yuksalish_csrf=test-token");
  window.history.replaceState(null, "", `/?mobileModule=${linked}&mobileEmbedded=1`);
  render(<App />);
  expect(await screen.findByRole(role, { name: label })).toBeInTheDocument();
});

it("opens monthly CA statistics in place and returns focus without leaving the team overview", async () => {
  serverWithMonthly();
  render(<App />);
  await loginToWorkspace("malika", "home");
  fireEvent.click(screen.getByRole("button", { name: /^Обзор команды/ }));
  // The route is lazy: a ready home page does not mean the team chunk has loaded.
  const overview = await screen.findByRole("region", { name: "Обзор команды" }, { timeout: 5000 });
  const block = await within(overview).findByRole("button", { name: /Ойлик ҳисоботлар.*Сдали 0/ });
  clickWithFocus(block);
  const dialog = await screen.findByRole("dialog", { name: "Ойлик ҳисоботлар" });
  expect(within(dialog).getByText("Тестовая Азиза")).toBeInTheDocument();
  expect(within(dialog).getByRole("button", { name: "Скачать шаблон отчёта" })).toBeInTheDocument();
  expect(within(dialog).queryByRole("button", { name: "Разрешить начисление заработной платы" })).not.toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "Вернуться в рабочее пространство" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Ойлик ҳисоботлар" })).not.toBeInTheDocument());
  await waitFor(() => expect(block).toHaveFocus());
  expect(screen.getByRole("region", { name: "Обзор команды" })).toBeInTheDocument();
});

it("offers the monthly reports page inside the AI group and follows server capabilities", async () => {
  serverWithMonthly({ ...monthly, canReview: false, dashboardVisible: false,
    cycles: monthly.cycles.map(cycle => ({ ...cycle, members: [] })) });
  render(<App />);
  await loginToWorkspace("aziza", "home");
  fireEvent.click(screen.getByRole("button", { name: "ИИ-модули" }));
  fireEvent.click(await screen.findByRole("button", { name: "Ойлик ҳисоботлар" }));
  expect(await screen.findByRole("heading", { name: "Ойлик ҳисоботлар" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Прикрепить файлы отчёта" })).toBeInTheDocument();
  expect(screen.queryByText("Тестовая Азиза")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Разрешить начисление заработной платы" })).not.toBeInTheDocument();
});

it("shows the closed collection state with template access and the administrator calendar", async () => {
  serverWithMonthly({
    ...monthly, activeMonth: null, dashboardVisible: false, canConfigure: true, cycles: [],
  });
  render(<App />);
  await loginToWorkspace("malika", "home");
  fireEvent.click(screen.getByRole("button", { name: "ИИ-модули" }));
  fireEvent.click(await screen.findByRole("button", { name: "Ойлик ҳисоботлар" }));
  const page = await screen.findByRole("region", { name: "Ойлик ҳисоботлар" });
  expect(within(page).getByRole("heading", { name: "Сбор отчётов ещё не открыт" })).toBeVisible();
  expect(within(page).getByRole("button", { name: "Скачать шаблон отчёта" })).toBeEnabled();
  expect(within(page).queryByRole("combobox", { name: "Отчётный месяц" })).not.toBeInTheDocument();
  fireEvent.click(within(page).getByText("Рабочий календарь"));
  expect(await within(page).findByText("Исключений пока нет.")).toBeVisible();
});
