import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { useState } from "react";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { ProjectOverview } from "./ProjectOverview";
import { initialProjectPortfolioState } from "./project-portfolio";
import { portfolioPeople, projectPortfolioFixture } from "./test-fixtures/project-portfolio";

const now = Date.parse("2026-12-11T09:00:00Z");
it("uses complete server aggregates while retaining only the current project page", () => {
  const source = projectPortfolioFixture(now);
  const project = source.projects[0]!;
  const onPage = vi.fn();
  render(<FluentProvider theme={webLightTheme}><ProjectOverview hub={{projects: [project], workstreams: [], items: [], requests: [],
    pagination: {offset: 0, limit: 15, total: 46, hasMore: true}, detailProjectId: null,
    summaries: [{projectId: project.id, open: 4, overdue: 2, rejected: 1, completed: 9, cancelled: 0, progressTotal: 14, workstreamCount: 3, participantIds: []}],
    portfolio: {counts: {all: 46, active: 40, completed: 6, attention: 12, ending: 8},
      budgets: [{currency: "UZS", amount: "18014398509481982", activeAmount: "9007199254740991", count: 46}],
      people: [{id: project.managerUserId, managing: 40, participating: 6, openWorks: 17, overdueWorks: 2}],
      deadlines: [], deadlineCounts: {all: 90, overdue: 30, week: 20, month: 50},
      deadlinePagination: {offset: 0, limit: 15, total: 90, hasMore: true}, asOf: new Date(now).toISOString()}}}
    token="test" people={portfolioPeople} now={now} asOf={now} refreshing={false} state={initialProjectPortfolioState}
    onChange={vi.fn()} onOpen={vi.fn()} onBudget={vi.fn()} onBack={vi.fn()} onPage={onPage} /></FluentProvider>);
  expect(screen.getByRole("button", {name: /^Всего проектов/})).toHaveTextContent("46");
  expect(screen.getByRole("region", {name: "Проекты портфеля"})).toHaveTextContent("Найдено: 46");
  expect(screen.getAllByRole("article")).toHaveLength(1);
  expect(screen.getByRole("button", {name: /^UZS/})).toHaveTextContent("18 014 398 509 481 982");
  expect(screen.getByText("Выполнено работ: 9 / 14")).toBeInTheDocument();
  expect(screen.getByRole("button", {name: "Направления · 3"})).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name: "Проекты портфеля: следующие 15"}));
  expect(onPage).toHaveBeenCalledWith(15);
});
const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
beforeAll(() => { Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {configurable: true, value: vi.fn()}); });
afterAll(() => { if (scroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scroll); else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView"); });
afterEach(cleanup);
function show(empty = false) {
  const onOpen = vi.fn(), onBudget = vi.fn();
  function Harness() {
    const [state, onChange] = useState(initialProjectPortfolioState);
    return <FluentProvider theme={webLightTheme}><ProjectOverview hub={empty ? {projects: [], workstreams: [], items: [], requests: []} : projectPortfolioFixture(now)}
      token="test" people={portfolioPeople} now={now} asOf={now} refreshing={false} state={state} onChange={onChange} onOpen={onOpen} onBudget={onBudget} onBack={vi.fn()} /></FluentProvider>;
  }
  render(<Harness />);
  return {onOpen, onBudget};
}
it("combines lifecycle, currency, employee and search filters without changing the source data", () => {
  show();
  const register = screen.getByRole("region", {name: "Проекты портфеля"});
  fireEvent.click(screen.getByRole("button", {name: /^Активные/}));
  expect(within(register).getAllByRole("article")).toHaveLength(4);
  fireEvent.click(screen.getByRole("button", {name: /^USD/}));
  expect(within(register).getAllByRole("article")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", {name: "Руководит проектами: Тестовый Бехруз"}));
  expect(register).toHaveTextContent("Тестовый Бехруз · Руководит");
  fireEvent.change(screen.getByRole("searchbox", {name: "Поиск в обзоре проектов"}), {target: {value: "WS-2"}});
  expect(register).toHaveTextContent("Молодёжное лидерство");
  fireEvent.change(screen.getByRole("searchbox", {name: "Поиск в обзоре проектов"}), {target: {value: "Нет такого проекта"}});
  expect(register).toHaveTextContent("По выбранным фильтрам проектов нет.");
  fireEvent.click(screen.getByRole("button", {name: "Сбросить фильтры"}));
  expect(within(register).getAllByRole("article")).toHaveLength(6);
});
it("opens real project/workstream/work targets and the existing budget view", () => {
  const {onOpen, onBudget} = show();
  fireEvent.click(screen.getByRole("button", {name: "Открыть проект: Молодёжное лидерство"}));
  expect(onOpen).toHaveBeenLastCalledWith({projectId: "portfolio-project-2"});
  fireEvent.click(screen.getByRole("button", {name: "Бюджет проекта: Молодёжное лидерство"}));
  expect(onBudget).toHaveBeenCalledWith("portfolio-project-2");
  const project = screen.getByRole("button", {name: "Открыть проект: Развитие региональных инициатив"}).closest("article");
  expect(project).not.toBeNull();
  fireEvent.click(within(project!).getByText("Направления"));
  fireEvent.click(within(project!).getByRole("button", {name: "Основное направление"}));
  expect(onOpen).toHaveBeenLastCalledWith({projectId: "portfolio-project-1", workstreamId: "stream-portfolio-project-1"});
  const deadlines = screen.getByRole("region", {name: "Контрольные даты проектов и работ"});
  fireEvent.click(within(deadlines).getByRole("button", {name: /Согласовать региональный план/}));
  expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({projectId: "portfolio-project-1", workstreamId: "stream-portfolio-project-1", itemId: "work-overdue"}));
  fireEvent.click(within(deadlines).getByRole("button", {name: /^До 7 дней/}));
  expect(within(deadlines).queryByRole("button", {name: /Согласовать региональный план/})).not.toBeInTheDocument();
  expect(within(deadlines).getByRole("button", {name: /Форум молодых лидеров/})).toBeInTheDocument();
});
it("explains empty data without fabricated progress or money", () => {
  show(true);
  expect(screen.getByText(/Проектов пока нет/)).toBeInTheDocument();
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  expect(screen.getByText("Бюджеты появятся вместе с проектами.")).toBeInTheDocument();
});
it("expands the exact overdue and rejected works in each project and opens the matching work", () => {
  const {onOpen} = show();
  const project = screen.getByRole("button", {name: "Открыть проект: Развитие региональных инициатив"}).closest("article")!;
  const summary = within(project).getByText("Просрочено работ: 1");
  expect(summary.closest("details")).not.toHaveAttribute("open");
  fireEvent.click(summary);
  const list = within(project).getByRole("list", {name: "Просрочено работ: Развитие региональных инициатив"});
  expect(within(list).getAllByRole("listitem")).toHaveLength(1);
  expect(list).toHaveTextContent("Тестовый Умид");
  expect(list).not.toHaveTextContent("Подготовить концепцию");
  expect(list).not.toHaveTextContent("Отменённая встреча");
  fireEvent.click(within(list).getByRole("button", {name: "Открыть работу: Согласовать региональный план"}));
  expect(onOpen).toHaveBeenLastCalledWith({projectId: "portfolio-project-1", workstreamId: "stream-portfolio-project-1", itemId: "work-overdue"});
  const rejected = screen.getByRole("button", {name: "Открыть проект: Общественный мониторинг"}).closest("article")!;
  fireEvent.click(within(rejected).getByText("Отклонено работ: 1"));
  fireEvent.click(within(rejected).getByRole("button", {name: "Открыть работу: Уточнить программу мониторинга"}));
  expect(onOpen).toHaveBeenLastCalledWith({projectId: "portfolio-project-5", workstreamId: "stream-portfolio-project-5", itemId: "work-rejected"});
});
