import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FluentProvider } from "@fluentui/react-components";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { disposeTabster, getTabster } from "tabster";
import { ProjectHubView } from "./ProjectHubView";
import { workspaceTheme } from "./workspace-theme";
import { portfolioPeople, projectPortfolioFixture } from "./test-fixtures/project-portfolio";
import { mockVisibleWindowLayout } from "./test-fixtures/visible-window";
import { projectHubUnslopFixture, projectHubUnslopPage } from "./test-fixtures/project-hub-unslop";

const api = vi.hoisted(() => ({hub: vi.fn(), budget: vi.fn(), status: vi.fn()}));
vi.mock("./workspace-api", () => ({
  loadProjectHub: api.hub, loadProjectHubRequestTargets: vi.fn(), loadProjectHubRequests: vi.fn(),
  createProjectHubRequest: vi.fn(), createProjectHubRequestDraft: vi.fn(), submitProjectHubRequestDraft: vi.fn(), decideProjectHubRequest: vi.fn(),
  publishProjectHubEvent: vi.fn(), saveProjectHubItem: vi.fn(), saveProjectHubProject: vi.fn(), saveProjectHubWorkstream: vi.fn(),
  setProjectHubItemStatus: api.status, uploadWorkspaceAttachment: vi.fn(), downloadWorkspaceAttachment: vi.fn(), commentProjectHubItem: vi.fn(),
  loadProjectBudget: api.budget, addProjectBudgetArticle: vi.fn(), updateProjectBudgetPlan: vi.fn(),
}));
const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
beforeAll(() => { Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {configurable: true, value: vi.fn()}); });
afterAll(() => { if (scroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scroll); else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView"); });
beforeEach(() => { vi.clearAllMocks(); mockVisibleWindowLayout(); api.hub.mockResolvedValue(projectPortfolioFixture(Date.now())); });
afterEach(() => { cleanup(); const tabster = getTabster(window); if (tabster) disposeTabster(tabster, true); vi.restoreAllMocks(); });
function show() {
  return render(<FluentProvider theme={workspaceTheme}><ProjectHubView mode="projects" token="test" people={portfolioPeople}
    currentUserId="portfolio-person-0" canCreateProject={false} canCreateRequest={false} canViewFunding={false} /></FluentProvider>);
}
async function overview() {
  const button = await screen.findByRole("button", {name: "Обзор проектов"});
  await waitFor(() => expect(button).toBeEnabled()); fireEvent.click(button);
  return await screen.findByRole("region", {name: "Обзор проектов"});
}
it("loads an off-page work target and focuses details after the bounded response arrives", async () => {
  const source = projectHubUnslopFixture();
  api.hub.mockImplementation(async (_token, _signal, options) => projectHubUnslopPage(source,
    new URLSearchParams(Object.entries(options).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]))));
  const portfolio = projectHubUnslopPage(source, new URLSearchParams({includeDetail: "false"})).portfolio!;
  const target = portfolio.deadlines.find(deadline => source.projects.findIndex(project => project.id === deadline.projectId) >= 15 && deadline.itemId)!;
  expect(target).toBeDefined();
  show(); await overview();
  const deadlines = screen.getByRole("region", {name: "Контрольные даты проектов и работ"});
  const button = (await within(deadlines).findByText(target.projectTitle, {exact: true})).closest("button");
  expect(button).not.toBeNull(); fireEvent.click(button!);
  const detail = await screen.findByRole("complementary", {name: "Карточка проектной работы"});
  await waitFor(() => expect(within(detail).getByRole("heading", {name: target.title})).toBeInTheDocument());
  await waitFor(() => expect(detail).toHaveFocus());
  expect(api.hub).toHaveBeenLastCalledWith("test", expect.any(AbortSignal), expect.objectContaining({focusId: target.projectId, detailId: target.projectId, includeDetail: true}));
  expect(screen.getByLabelText("Доступные проекты").querySelectorAll(".project-hub-project").length).toBeLessThanOrEqual(15);
});
it("keeps filters on return and opens a completed project even from the active workspace slice", async () => {
  show();
  const workspaceFilter = await screen.findByRole("combobox", {name: "Фильтр проектов"});
  fireEvent.change(workspaceFilter, {target: {value: "active"}});
  await overview();
  fireEvent.change(screen.getByRole("searchbox", {name: "Поиск в обзоре проектов"}), {target: {value: "Архивная"}});
  fireEvent.click(screen.getByRole("button", {name: /^Завершённые/}));
  fireEvent.click(screen.getByRole("button", {name: "Открыть проект: Архивная инициатива"}));
  expect(await screen.findByRole("heading", {name: "Архивная инициатива"})).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name: "Обзор проектов"}));
  expect(await screen.findByRole("searchbox", {name: "Поиск в обзоре проектов"})).toHaveValue("Архивная");
  expect(screen.getByRole("button", {name: /^Завершённые/})).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByRole("button", {name: "Новый проект"})).not.toBeInTheDocument();
  expect(api.status).not.toHaveBeenCalled();
});
it("opens the matching work and moves keyboard focus into its existing detail pane", async () => {
  show(); await overview();
  const deadlines = screen.getByRole("region", {name: "Контрольные даты проектов и работ"});
  fireEvent.click(within(deadlines).getByRole("button", {name: /Согласовать региональный план/}));
  const detail = await screen.findByRole("complementary", {name: "Карточка проектной работы"});
  expect(detail).toHaveTextContent("Согласовать региональный план");
  await waitFor(() => expect(detail).toHaveFocus());
  expect(api.status).not.toHaveBeenCalled();
});
it("opens the budget for the selected project and preserves server-controlled edit permission", async () => {
  api.budget.mockResolvedValue({projectId: "portfolio-project-2", articles: [], actualByCurrency: [], remainingProjectAmount: "65000",
    plan: {budget: 65000, currency: "USD"}, canEditPlan: false});
  show(); await overview();
  fireEvent.click(screen.getByRole("button", {name: "Бюджет проекта: Молодёжное лидерство"}));
  const dialog = await screen.findByRole("dialog", {name: "Бюджет и расходы · Молодёжное лидерство"});
  await waitFor(() => expect(api.budget).toHaveBeenCalledWith("test", "portfolio-project-2"));
  const close = await within(dialog).findByRole("button", {name: "Закрыть"});
  expect(within(dialog).queryByRole("button", {name: "Изменить бюджет"})).not.toBeInTheDocument();
  fireEvent.click(close);
  await screen.findByRole("region", {name: "Обзор проектов"});
});
it("opens an overdue work from its project dropdown and restores the overview filter on return", async () => {
  show(); await overview();
  fireEvent.change(screen.getByRole("searchbox", {name: "Поиск в обзоре проектов"}), {target: {value: "WS-1"}});
  const register = screen.getByRole("region", {name: "Проекты портфеля"});
  fireEvent.click(within(register).getByText("Просрочено работ: 1"));
  fireEvent.click(within(register).getByRole("button", {name: "Открыть работу: Согласовать региональный план"}));
  const detail = await screen.findByRole("complementary", {name: "Карточка проектной работы"});
  expect(detail).toHaveTextContent("Согласовать региональный план");
  await waitFor(() => expect(detail).toHaveFocus());
  expect(api.status).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", {name: "Обзор проектов"}));
  expect(await screen.findByRole("searchbox", {name: "Поиск в обзоре проектов"})).toHaveValue("WS-1");
});
it("retains data and filter input on refresh failure and offers retry through the header", async () => {
  show(); await overview();
  fireEvent.change(screen.getByRole("searchbox", {name: "Поиск в обзоре проектов"}), {target: {value: "Молодёжное"}});
  api.hub.mockRejectedValueOnce(new Error("Не удалось обновить проекты"));
  fireEvent.click(screen.getByRole("button", {name: "Обновить"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("Не удалось обновить проекты");
  expect(screen.getByRole("searchbox", {name: "Поиск в обзоре проектов"})).toHaveValue("Молодёжное");
  expect(screen.getByRole("button", {name: "Открыть проект: Молодёжное лидерство"})).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name: "Обновить"}));
  await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
});
