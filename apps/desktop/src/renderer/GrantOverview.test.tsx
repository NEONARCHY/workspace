import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import type { GrantSummary, WorkspacePerson } from "@yuksalish/contracts";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { GrantOverview } from "./GrantOverview";

const people: WorkspacePerson[] = [{ id: "one", name: "Первый сотрудник", initials: "ПС", role: "employee", color: "blue" },
  { id: "two", name: "Второй сотрудник", initials: "ВС", role: "employee", color: "blue" }];
const grants: GrantSummary[] = ["planned", "submitted", "ongoing", "rejected", null].map((stage, index) => ({
  id: `grant-${index}`, title: `Проект ${index}`, description: "", assigneeId: "one", coAssigneeIds: ["two"],
  authorUserId: null, initiatorUserId: "one", workflowVersion: 2, launchApprovedAt: null, launchApprovedByUserId: null,
  leaderUserId: "one", chairUserId: "two", dueAt: "2026-12-20T12:00:00Z", status: "completed", revision: 1,
  checklist: [], resultText: "", chatId: "chat", createdAt: "", updatedAt: "", allowedActions: [],
  registry: stage === null ? null : {stage: stage as "planned" | "submitted" | "ongoing" | "rejected", donor: `Фонд ${index}`,
    country: "Узбекистан", budgetAmount: "123.45", budgetCurrency: "USD", submissionDueAt: "2026-12-12T09:00:00Z"},
}));
const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
beforeAll(() => { Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {configurable: true, value: vi.fn()}); });
afterAll(() => { if (scroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scroll); else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView"); });
afterEach(cleanup);
function show(rows = grants) {
  const onOpen = vi.fn();
  render(<FluentProvider theme={webLightTheme}><GrantOverview grants={rows} people={people} token="test" now={Date.parse("2026-12-11T09:00:00Z")} onOpen={onOpen} onBack={vi.fn()} /></FluentProvider>);
  return onOpen;
}
it("drills into categories, combines employee participation and search, and opens the actual record", () => {
  const open = show();
  fireEvent.click(screen.getByRole("button", {name: /^Планируются/}));
  const register = screen.getByRole("region", {name: "Реестр грантовых заявок"});
  expect(within(register).getAllByRole("article")).toHaveLength(1);
  expect(register).toHaveTextContent("Проект 0");
  fireEvent.click(screen.getByRole("button", {name: "Участвует: Второй сотрудник"}));
  expect(register).toHaveTextContent("Второй сотрудник · участвует");
  fireEvent.change(screen.getByRole("searchbox", {name: "Поиск в обзоре грантов"}), {target: {value: "Фонд 0"}});
  fireEvent.click(within(register).getByRole("button", {name: "Открыть заявку: Проект 0"}));
  expect(open).toHaveBeenCalledWith("grant-0");
  fireEvent.change(screen.getByRole("searchbox", {name: "Поиск в обзоре грантов"}), {target: {value: "Нет такого фонда"}});
  expect(register).toHaveTextContent("По выбранным фильтрам заявок нет.");
  fireEvent.click(screen.getByRole("button", {name: "Сбросить фильтры"}));
  expect(within(register).getAllByRole("article")).toHaveLength(5);
  fireEvent.click(screen.getByRole("button", {name: "Проверить отправку · 1"}));
  expect(within(register).getAllByRole("article")).toHaveLength(1);
  expect(register).toHaveTextContent("Проект 4");
});
it("includes completed legacy grants provisionally, preserves explicit stages and focuses filtered results", async () => {
  const open = show();
  const submitted = screen.getByRole("button", {name: /^Поданы/});
  expect(within(submitted).getByText("2", {selector: "strong"})).toBeInTheDocument();
  expect(submitted).toHaveTextContent("Отправку нужно подтвердить: 1");
  fireEvent.click(submitted);
  const register = screen.getByRole("region", {name: "Реестр грантовых заявок"});
  expect(within(register).getAllByRole("article")).toHaveLength(2);
  expect(register).toHaveTextContent("Проект 1");
  expect(register).toHaveTextContent("Проект 4");
  expect(register).not.toHaveTextContent("Проект 0");
  await waitFor(() => expect(within(register).getByRole("heading", {name: "Поданы"})).toHaveFocus());
  fireEvent.click(screen.getByRole("button", {name: "Проверить отправку · 1"}));
  expect(within(register).getAllByRole("article")).toHaveLength(1);
  fireEvent.click(within(register).getByRole("button", {name: "Открыть заявку: Проект 4"}));
  expect(open).toHaveBeenCalledWith("grant-4");
  expect(grants[4]?.registry).toBeNull();
});
it("distinguishes preparation deadlines from donor deadlines and excludes invalid dates and closed stages", () => {
  const active: GrantSummary = {...grants[4]!, id: "active", title: "Подготовить пакет", status: "in_progress", registry: null,
    dueAt: "2026-12-10T09:00:00Z"};
  show([active, {...active, id: "invalid", title: "Неверная дата", dueAt: "invalid"}, grants[1]!]);
  const deadlines = screen.getByRole("region", {name: "Ближайшие дедлайны грантов"});
  expect(within(deadlines).getByRole("button", {name: /Срок подготовки Подготовить пакет/})).toBeInTheDocument();
  expect(within(deadlines).queryByText("Неверная дата")).not.toBeInTheDocument();
  expect(within(deadlines).queryByText("Проект 1")).not.toBeInTheDocument();
  fireEvent.click(within(deadlines).getByRole("button", {name: "Просрочены · 1"}));
  expect(within(deadlines).getAllByRole("button", {name: /Подготовить пакет/})).toHaveLength(1);
});
it("shows only actual submission deadlines and handles empty data", () => {
  show();
  const deadlines = screen.getByRole("region", {name: "Ближайшие дедлайны грантов"});
  expect(within(deadlines).getByRole("button", {name: /Проект 0/})).toBeInTheDocument();
  expect(within(deadlines).queryByRole("button", {name: /Проект 1/})).not.toBeInTheDocument();
  fireEvent.click(within(deadlines).getByRole("button", {name: "Просрочены · 0"}));
  expect(deadlines).toHaveTextContent("В этом периоде дедлайнов нет.");
  cleanup(); show([]);
  expect(screen.getByText(/Заявок пока нет/)).toBeInTheDocument();
});
