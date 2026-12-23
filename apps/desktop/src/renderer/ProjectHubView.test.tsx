import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FluentProvider } from "@fluentui/react-components";
import type { ApprovalRequestSummary, ProjectHubOverview, ProjectHubRequest } from "@yuksalish/contracts";
import { workspaceTheme } from "./workspace-theme";
import { ProjectHubView } from "./ProjectHubView";
import { dropSpatialCard, installSpatialGeometry } from "./spatial-test-helpers";
import { people } from "./test-fixtures/demo-data";
import {
  createProjectHubRequest, createProjectHubRequestDraft, submitProjectHubRequestDraft,
  decideProjectHubRequest, loadProjectHub,
  loadProjectHubRequestTargets,
  loadProjectHubRequests, saveProjectHubProject,
  saveProjectHubWorkstream, uploadWorkspaceAttachment, commentProjectHubItem,
  setProjectHubItemStatus,
} from "./workspace-api";

vi.mock("./workspace-api", () => ({
  loadProjectHub: vi.fn(), loadProjectHubRequestTargets: vi.fn(), loadProjectHubRequests: vi.fn(), saveProjectHubProject: vi.fn(),
  saveProjectHubItem: vi.fn(), setProjectHubItemStatus: vi.fn(), publishProjectHubEvent: vi.fn(),
  saveProjectHubWorkstream: vi.fn(), uploadWorkspaceAttachment: vi.fn(), downloadWorkspaceAttachment: vi.fn(),
  createProjectHubRequest: vi.fn(), createProjectHubRequestDraft: vi.fn(),
  submitProjectHubRequestDraft: vi.fn(), decideProjectHubRequest: vi.fn(), commentProjectHubItem: vi.fn(),
}));

const project: ProjectHubOverview["projects"][number] = {
  id: "project-1", chatId: "project-chat", code: "REG-26", title: "Региональная программа", description: "Развитие сети",
  managerUserId: people[0]!.id, responsibleUserIds: [people[1]!.id],
  approverUserIds: [people[1]!.id, people[2]!.id], startDate: null, endDate: "2030-12-31",
  budget: 1000, currency: "UZS", accessStatus: "open", lifecycleStatus: "active",
  approvedAmount: 300, canEdit: true, createdByUserId: people[0]!.id,
  createdAt: "2026-09-25T00:00:00Z", updatedAt: "2026-09-25T00:00:00Z",
};
const item: ProjectHubOverview["items"][number] = {
  id: "item-1", projectId: project.id, workstreamId: "stream-1", kind: "event", title: "Форум", description: "Встреча",
  startsAt: "2030-10-01T10:00:00Z", dueAt: "2030-10-01T11:00:00Z", budget: 500,
  status: "planned", assigneeUserIds: [people[1]!.id], calendarEventId: null,
  createdByUserId: people[0]!.id, createdAt: "2026-09-25T00:00:00Z",
  updatedAt: "2026-09-25T00:00:00Z", requestCount: 2, approvedRequestCount: 1, actions: [],
};
const approved: ProjectHubRequest = {
  id: "request-1", projectId: project.id, projectTitle: project.title,
  itemId: item.id, itemTitle: item.title, title: "Аренда зала", purpose: "Площадка",
  amount: 300, currency: "UZS", status: "approved", approverUserIds: project.approverUserIds,
  currentStep: 2, requesterUserId: people[0]!.id, canDecide: false, actions: [], attachments: [],
  createdAt: "2026-09-25T00:00:00Z", updatedAt: "2026-09-25T00:00:00Z",
};
const pending: ProjectHubRequest = { ...approved, id: "request-2", title: "Печать баннеров",
  amount: 100, status: "pending", currentStep: 0, canDecide: true };
const draft: ProjectHubRequest = { ...pending, id: "draft-1", status: "draft", canDecide: false };

const paymentRequest: ApprovalRequestSummary = {
  id: "payment-1", number: "502", title: "Аренда зала", amount: 300, currency: "UZS",
  status: "running", statusLabel: "На согласовании", activeNodeKeys: [], activeStages: [],
  stageLabel: "Финансист", requesterId: people[0]!.id, responsibleUserId: people[0]!.id,
  purpose: "Площадка", createdAt: project.createdAt, updatedAt: project.updatedAt,
  revision: 1, versions: [], actions: [],
  details: { projectName: project.title, projectCode: project.code, projectId: project.id,
    workstreamId: "stream-1", projectItemId: item.id, sourceAccount: "", destinationAccount: "",
    requestPriority: "normal", comment: "", tripPurpose: "", employeeIds: [], paymentReason: "" },
};

function setup(mode: "projects" | "funding" = "projects", onOpenPaymentRequest = vi.fn(), onCreatePaymentRequest = vi.fn()) {
  render(<FluentProvider theme={workspaceTheme}><ProjectHubView mode={mode} token="test-token"
    people={people} currentUserId={people[0]!.id} canCreateProject canCreateRequest canViewFunding
    paymentRequests={[paymentRequest]} canCreatePaymentRequest onOpenPaymentRequest={onOpenPaymentRequest}
    onCreatePaymentRequest={onCreatePaymentRequest}
  /></FluentProvider>);
}

it("prefills and saves the agreed project budget, manager and ordered approval route", async () => {
  render(<FluentProvider theme={workspaceTheme}><ProjectHubView mode="projects" token="test-token"
    people={people} currentUserId={people[0]!.id} canCreateProject canCreateRequest={false} canViewFunding
    assistantDraft={{ kind: "project", ready: true, fields: {
      title: "Форум ассистента", code: "FORUM-AI", description: "Согласованный план",
      manager: people[1]!.name, budget: "2500000", currency: "UZS", accessStatus: "closed",
      responsibles: people[2]!.name, approvers: `${people[2]!.name}\n${people[1]!.name}`,
    } }} /></FluentProvider>);
  expect(saveProjectHubProject).not.toHaveBeenCalled();
  expect(await screen.findByRole("spinbutton", { name: "Бюджет" })).toHaveValue(2500000);
  fireEvent.click(screen.getByRole("button", { name: "Сохранить проект" }));
  await waitFor(() => expect(saveProjectHubProject).toHaveBeenCalledWith("test-token", expect.objectContaining({
    title: "Форум ассистента", code: "FORUM-AI", managerUserId: people[1]!.id,
    budget: 2500000, currency: "UZS", accessStatus: "closed",
    responsibleUserIds: [people[2]!.id], approverUserIds: [people[2]!.id, people[1]!.id],
  }), undefined));
});

beforeEach(() => {
  installSpatialGeometry();
  vi.mocked(loadProjectHub).mockResolvedValue({ projects: [project], workstreams: [{ id: "stream-1", projectId: project.id, title: "Проведение форума", description: "", sortOrder: 0, createdAt: project.createdAt, updatedAt: project.updatedAt }], items: [item], requests: [] });
  vi.mocked(loadProjectHubRequestTargets).mockResolvedValue({ projects: [project], workstreams: [{ id: "stream-1", projectId: project.id, title: "Проведение форума", description: "", sortOrder: 0, createdAt: project.createdAt, updatedAt: project.updatedAt }], items: [item], requests: [] });
  vi.mocked(loadProjectHubRequests).mockResolvedValue([approved, pending]);
  vi.mocked(saveProjectHubProject).mockResolvedValue(project);
  vi.mocked(createProjectHubRequest).mockResolvedValue(pending);
  vi.mocked(createProjectHubRequestDraft).mockResolvedValue(draft);
  vi.mocked(submitProjectHubRequestDraft).mockResolvedValue({ ...draft, status: "pending" });
  vi.mocked(uploadWorkspaceAttachment).mockResolvedValue({} as never);
  vi.mocked(decideProjectHubRequest).mockResolvedValue({ ...pending, status: "approved" });
  vi.mocked(commentProjectHubItem).mockResolvedValue(item);
  vi.mocked(setProjectHubItemStatus).mockResolvedValue({ ...item, status: "cancelled" });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("standalone project hub", () => {
  it("keeps expired tenant work readable and hides the assignee comment form", async () => {
    const stream = {id: "stream-1", projectId: project.id, title: "Проведение форума", description: "", sortOrder: 0, createdAt: project.createdAt, updatedAt: project.updatedAt};
    vi.mocked(loadProjectHub).mockResolvedValue({projects: [{...project, canEdit: false}], workstreams: [stream], items: [{...item, assigneeUserIds: [people[0]!.id]}], requests: [], canWrite: false, canCreate: false, canAdmin: false, canImportDocuments: false});
    setup();
    const work = await screen.findByRole("region", {name: "Направления и работы проекта"});
    fireEvent.click(within(work).getByRole("button", {name: /Открыть направление/}));
    fireEvent.click(within(work).getByRole("button", {name: /Мероприятие.*Форум/}));
    const detail = within(work).getByRole("complementary", {name: "Карточка проектной работы"});
    expect(detail).toHaveTextContent(item.title);
    expect(within(detail).queryByRole("textbox", {name: "Новый комментарий"})).not.toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Новый проект"})).not.toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Настроить проект"})).not.toBeInTheDocument();
    expect(commentProjectHubItem).not.toHaveBeenCalled();
  });
  it("hides private document imports when the server disables that capability", async () => {
    vi.mocked(loadProjectHub).mockResolvedValue({projects: [project], workstreams: [], items: [], requests: [], canImportDocuments: false});
    setup(); await screen.findByRole("heading", {name: project.title});
    expect(screen.queryByRole("button", {name: "Из документов с ИИ"})).not.toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Документы проекта"})).not.toBeInTheDocument();
    expect(screen.getByRole("button", {name: "Новый проект"})).toBeInTheDocument();
  });
  it("ignores an old page response after the lifecycle filter changes", async () => {
    const first = {...project, id: "first", title: "Первый проект"};
    const stale = {...project, id: "stale", title: "Устаревшая страница"};
    const completed = {...project, id: "done", title: "Завершённый проект", lifecycleStatus: "completed" as const};
    let resolveOld!: (value: ProjectHubOverview) => void;
    const old = new Promise<ProjectHubOverview>(resolve => { resolveOld = resolve; });
    const page = (row: typeof project, offset = 0): ProjectHubOverview => ({projects: [row], workstreams: [], items: [], requests: [], detailProjectId: row.id,
      pagination: {offset, limit: 15, total: 30, hasMore: offset === 0}});
    vi.mocked(loadProjectHub).mockResolvedValueOnce(page(first)).mockReturnValueOnce(old).mockResolvedValue(page(completed));
    setup(); await screen.findByRole("heading", {name: first.title});
    fireEvent.click(screen.getByRole("button", {name: "Список проектов: следующие 15"}));
    await waitFor(() => expect(loadProjectHub).toHaveBeenCalledTimes(2));
    const staleSignal = vi.mocked(loadProjectHub).mock.calls[1]![1];
    fireEvent.change(screen.getByRole("combobox", {name: "Фильтр проектов"}), {target: {value: "completed"}});
    await screen.findByRole("heading", {name: completed.title});
    expect(staleSignal?.aborted).toBe(true);
    await act(async () => { resolveOld(page(stale, 15)); });
    expect(screen.getByRole("heading", {name: completed.title})).toBeInTheDocument();
    expect(screen.queryByText(stale.title)).not.toBeInTheDocument();
  });
  it("replaces project pages of 15 and keeps the last project accessible", async () => {
    const projects = Array.from({ length: 100 }, (_, index) => ({ ...project, id: `hub-${index}`, code: `PR-${String(index).padStart(3, "0")}`, title: `Проект очереди ${index}` }));
    vi.mocked(loadProjectHub).mockImplementation(async (_token, _signal, page) => {
      const offset = page?.offset ?? 0;
      const rows = projects.slice(offset, offset + 15);
      return {projects: rows, workstreams: [], items: [], requests: [], detailProjectId: rows.find(row => row.id === page?.detailId)?.id ?? rows[0]?.id,
        pagination: {offset, limit: 15, total: 100, hasMore: offset + 15 < 100}};
    });
    setup();
    await screen.findByRole("heading", { name: projects[0]!.title });
    const list = screen.getByLabelText("Доступные проекты");
    expect(list.querySelectorAll(".project-hub-project")).toHaveLength(15);
    const pager = screen.getByRole("navigation", {name: "Список проектов"});
    expect(pager).toHaveTextContent("1–15 из 100");
    for (let count = 15; count < 100; count += 15) {
      const next = within(pager).getByRole("button", {name: "Список проектов: следующие 15"});
      await waitFor(() => expect(next).toBeEnabled()); fireEvent.click(next);
      await waitFor(() => expect(pager).toHaveTextContent(`${count + 1}–${Math.min(count + 15, 100)} из 100`));
      expect(list.querySelectorAll(".project-hub-project").length).toBeLessThanOrEqual(15);
      expect(within(list).queryByRole("button", {name: /PR-000/})).not.toBeInTheDocument();
    }
    fireEvent.click(within(list).getByRole("button", { name: /PR-099/ }));
    expect(await screen.findByRole("heading", { name: projects[99]!.title })).toBeInTheDocument();
    expect(within(pager).getByRole("button", {name: "Список проектов: следующие 15"})).toBeDisabled();
  });

  it("batches directions and workstream tasks, keeping complete lane counts and details", async () => {
    const workstreams = Array.from({ length: 100 }, (_, index) => ({ id: `stream-${index}`, projectId: project.id,
      title: `Направление ${index}`, description: "", sortOrder: index, createdAt: project.createdAt, updatedAt: project.updatedAt }));
    const items = Array.from({ length: 100 }, (_, index) => ({ ...item, id: `work-${index}`, workstreamId: workstreams[0]!.id, status: "completed" as const, title: `Работа очереди ${index}` }));
    vi.mocked(loadProjectHub).mockResolvedValue({ projects: [project], workstreams, items, requests: [] });
    setup();
    await screen.findByRole("heading", { name: project.title });
    const directions = screen.getByLabelText("Направления проекта");
    expect(directions.querySelectorAll(".project-hub-workstream-card")).toHaveLength(15);
    fireEvent.click(within(directions).getByRole("button", { name: "Показать ещё 15" }));
    expect(directions.querySelectorAll(".project-hub-workstream-card")).toHaveLength(30);
    fireEvent.click(directions.querySelector<HTMLButtonElement>(".project-hub-workstream-card")!);
    const lane = document.querySelector<HTMLElement>(".project-hub-task-lane.completed")!;
    expect(lane.querySelectorAll(".project-hub-task-card")).toHaveLength(15);
    expect(lane.querySelector(".project-hub-lane-head")).toHaveTextContent("100");
    fireEvent.click(within(lane).getByRole("button", { name: "Показать ещё 15" }));
    expect(lane.querySelectorAll(".project-hub-task-card")).toHaveLength(30);
    fireEvent.click(lane.querySelectorAll<HTMLButtonElement>(".project-hub-task-open")[29]!);
    expect(screen.getByLabelText("Карточка проектной работы")).toHaveTextContent(items[29]!.title);
  });
  it("keeps the selected detail within the chosen lifecycle filter", async () => {
    const completed = { ...project, id: "completed-project", title: "Завершённый проект", code: "DONE", lifecycleStatus: "completed" as const };
    vi.mocked(loadProjectHub).mockResolvedValue({ projects: [project, completed], workstreams: [], items: [], requests: [] });
    setup();
    await screen.findByRole("heading", { name: project.title });
    fireEvent.change(screen.getByRole("combobox", { name: "Фильтр проектов" }), { target: { value: "completed" } });
    expect(screen.getByRole("heading", { name: completed.title })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: project.title })).not.toBeInTheDocument();
    expect(document.querySelector('.project-hub-project[aria-current="true"]')).toHaveTextContent(completed.title);
    fireEvent.change(screen.getByRole("combobox", { name: "Фильтр проектов" }), { target: { value: "active" } });
    expect(screen.getByRole("heading", { name: project.title })).toBeInTheDocument();
  });
  it("opens a completed project from its direct link and aborts reads when leaving", async () => {
    const completed = { ...project, id: "completed-project", title: "Завершённый проект", lifecycleStatus: "completed" as const };
    vi.mocked(loadProjectHub).mockResolvedValue({ projects: [project, completed], workstreams: [], items: [], requests: [] });
    const rendered = render(<ProjectHubView mode="projects" token="test-token" people={people}
      currentUserId={people[0]!.id} canCreateProject canCreateRequest canViewFunding focusId={completed.id} />);
    await screen.findByRole("heading", { name: completed.title });
    const signal = vi.mocked(loadProjectHub).mock.calls[0]![1]!;
    expect(signal.aborted).toBe(false);
    rendered.unmount();
    expect(signal.aborted).toBe(true);
  });
  it("keeps the payment route in the project form after an error and saves it on retry", async () => {
    vi.mocked(saveProjectHubProject).mockRejectedValueOnce(new Error("Не удалось сохранить маршрут"))
      .mockResolvedValue({ ...project, paymentApproverUserIds: [] });
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Настроить проект" }));
    const dialog = within(screen.getByRole("dialog"));
    dialog.getByRole("textbox", { name: "Название проекта" }).focus();
    fireEvent.change(dialog.getByRole("combobox", { name: "Маршрут оплаты после главбуха" }), { target: { value: "custom" } });
    expect(saveProjectHubProject).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Сохранить проект" }));
    await waitFor(() => expect(dialog.getByRole("alert")).toHaveTextContent("Не удалось сохранить маршрут"));
    expect(dialog.getByRole("status")).toHaveTextContent("Главбух → Председатель");
    fireEvent.click(dialog.getByRole("button", { name: "Сохранить проект" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(saveProjectHubProject).toHaveBeenLastCalledWith("test-token", expect.objectContaining({
      paymentApproverUserIds: [], approverUserIds: project.approverUserIds,
    }), project.id);
  });
  it("offers a useful empty state without creating a project before confirmation", async () => {
    vi.mocked(loadProjectHub).mockResolvedValue({ projects: [], workstreams: [], items: [], requests: [] });
    setup();
    expect(await screen.findByRole("heading", { name: "Начните с проекта" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Создать проект" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(saveProjectHubProject).not.toHaveBeenCalled();
  });
  it("names each selected document and removes only the chosen file", async () => {
    setup("funding");
    fireEvent.click(await screen.findByRole("button", { name: "Новая проектная заявка" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Файлы заявки"), { target: { files: [new File(["a"], "Смета.pdf"), new File(["b"], "Договор.pdf")] } });
    expect(dialog.getAllByText("Смета.pdf")).toHaveLength(1);
    expect(dialog.getAllByText("Договор.pdf")).toHaveLength(1);
    fireEvent.click(dialog.getByRole("button", { name: "Убрать Смета.pdf" }));
    expect(dialog.queryByText("Смета.pdf")).not.toBeInTheDocument();
    expect(dialog.getByText("Договор.pdf")).toBeInTheDocument();
    expect(uploadWorkspaceAttachment).not.toHaveBeenCalled();
    expect(createProjectHubRequestDraft).not.toHaveBeenCalled();
  });
  it("opens an editable assistant-prefilled project without saving it", async () => {
    render(<FluentProvider theme={workspaceTheme}><ProjectHubView
      mode="projects" token="test-token" people={people} currentUserId={people[0]!.id}
      canCreateProject canCreateRequest canViewFunding
      assistantDraft={{ kind: "project", ready: true, fields: {
        title: "Проект команды", code: "TEAM-30", description: "План действий",
        startDate: "2030-10-01", endDate: "2030-10-31",
      } }}
    /></FluentProvider>);
    expect(await screen.findByRole("textbox", { name: "Название проекта" })).toHaveValue("Проект команды");
    expect(screen.getByRole("textbox", { name: "Код проекта" })).toHaveValue("TEAM-30");
    expect(saveProjectHubProject).not.toHaveBeenCalled();
  });
  it("opens the managed project chat and does not offer one to unrelated readers", async () => {
    const onOpenChat = vi.fn();
    const props = { mode: "projects" as const, token: "test-token", people, currentUserId: people[0]!.id,
      canCreateProject: true, canCreateRequest: true, canViewFunding: true, onOpenChat };
    const view = render(<FluentProvider theme={workspaceTheme}><ProjectHubView {...props} /></FluentProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Открыть чат проекта" }));
    expect(onOpenChat).toHaveBeenCalledWith("project-chat");
    view.unmount();
    vi.mocked(loadProjectHub).mockResolvedValue({ projects: [{ ...project, chatId: null }], workstreams: [], items: [], requests: [] });
    render(<FluentProvider theme={workspaceTheme}><ProjectHubView {...props} /></FluentProvider>);
    await screen.findByRole("heading", { name: project.title });
    expect(screen.queryByRole("button", { name: "Открыть чат проекта" })).not.toBeInTheDocument();
  });

  it("keeps the chosen chat icon after a project creation error, then saves it on retry", async () => {
    vi.mocked(saveProjectHubProject).mockRejectedValueOnce(new Error("Сохранение не удалось")).mockResolvedValue(project);
    setup();
    await screen.findByRole("heading", { name: project.title });
    fireEvent.click(await screen.findByRole("button", { name: /Новый проект/ }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("button", { name: "Иконка: Проект" })).toHaveAttribute("aria-pressed", "true");
    // JSDOM has no Tabster layout: model the real user's focus inside the dialog.
    dialog.getByRole("textbox", { name: "Название проекта" }).focus();
    fireEvent.change(dialog.getByRole("textbox", { name: "Название проекта" }), { target: { value: "Иконка проекта" } });
    fireEvent.change(dialog.getByRole("textbox", { name: "Код проекта" }), { target: { value: "ICON-QA" } });
    fireEvent.click(dialog.getByRole("button", { name: "Иконка: Направление" }));
    expect(saveProjectHubProject).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Сохранить проект" }));
    await waitFor(() => expect(dialog.getByRole("alert")).toHaveTextContent("Сохранение не удалось"));
    expect(dialog.getByRole("button", { name: "Иконка: Направление" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(dialog.getByRole("button", { name: "Сохранить проект" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(saveProjectHubProject).toHaveBeenLastCalledWith("test-token", {
      code: "ICON-QA", title: "Иконка проекта", description: "", managerUserId: people[0]!.id,
      responsibleUserIds: [], approverUserIds: [], startDate: null, endDate: null,
      budget: 0, currency: "UZS", accessStatus: "open", lifecycleStatus: "active", chatIconKey: "compass",
    }, undefined);
  });
  it("opens a prefilled new project without saving it", async () => {
    render(<FluentProvider theme={workspaceTheme}><ProjectHubView mode="projects" token="test-token"
      people={people} currentUserId={people[0]!.id} canCreateProject canCreateRequest canViewFunding
      assistantDraft={{ kind: "project", ready: true, fields: {
        title: "Региональный форум", code: "REG-FORUM", description: "Встреча команд",
      } }}
    /></FluentProvider>);
    expect(await screen.findByRole("dialog", { name: /Новый проект/ })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Название проекта" })).toHaveValue("Региональный форум");
    expect(screen.getByRole("textbox", { name: "Код проекта" })).toHaveValue("REG-FORUM");
    expect(saveProjectHubProject).not.toHaveBeenCalled();
  });
  it("shows only accessible linked payment requests inside the selected direction", async () => {
    const onOpenPaymentRequest = vi.fn();
    setup("projects", onOpenPaymentRequest);
    expect(await screen.findByRole("heading", { name: project.title })).toBeInTheDocument();
    expect(screen.getByLabelText("Всего проектов: 1")).toHaveTextContent("1");
    const work = screen.getByRole("region", { name: "Направления и работы проекта" });
    expect(within(work).getByText("Проведение форума")).toBeInTheDocument();
    expect(within(work).queryByText("Форум")).not.toBeInTheDocument();
    fireEvent.click(within(work).getByRole("button", { name: /Открыть направление/ }));
    expect(within(work).getByText("Форум")).toBeInTheDocument();
    fireEvent.click(within(work).getByRole("button", { name: /Мероприятие.*Форум/ }));
    expect(within(work).getAllByRole("button", { name: /Аренда зала · №502/ })).toHaveLength(2);
    expect(within(work).queryByText("Печать баннеров")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Обзор проекта")).toHaveTextContent("Заявки на оплату");
    fireEvent.click(within(work).getAllByRole("button", { name: /Аренда зала · №502/ })[0]!);
    expect(onOpenPaymentRequest).toHaveBeenCalledWith("payment-1");
  });

  it("keeps the project approval order editable in its own card", async () => {
    setup();
    await screen.findByRole("heading", { name: project.title });
    fireEvent.click(screen.getByRole("button", { name: "Настроить проект" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Порядок согласующих")).toBeInTheDocument();
    fireEvent.click(within(dialog).getAllByRole("button", { name: "↓" })[0]!);
    fireEvent.click(within(dialog).getByRole("button", { name: "Сохранить проект" }));
    await waitFor(() => expect(saveProjectHubProject).toHaveBeenCalledWith(
      "test-token", expect.objectContaining({ approverUserIds: [people[2]!.id, people[1]!.id] }), project.id,
    ));
  });

  it("opens the separate project request decision with server-backed action", async () => {
    setup("funding");
    const card = await screen.findByRole("button", { name: /Печать баннеров/ });
    fireEvent.click(card);
    expect(screen.getByLabelText("Всего проектных заявок: 2")).toHaveTextContent("2");
    expect(screen.getByLabelText("Сводка проектных заявок")).toHaveTextContent("Ожидают решения");
    expect(card).toHaveAttribute("aria-current", "true");
    const detail = screen.getByLabelText("Карточка проектной заявки");
    expect(within(detail).getByText("Печать баннеров")).toBeInTheDocument();
    fireEvent.click(within(detail).getByRole("button", { name: "Согласовать" }));
    await waitFor(() => expect(decideProjectHubRequest).toHaveBeenCalledWith(
      "test-token", "request-2", "approve", "",
    ));
  });

  it("creates a direction before adding work to it", async () => {
    setup();
    await screen.findByRole("heading", { name: project.title });
    fireEvent.click(screen.getByRole("button", { name: "Добавить направление" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Название направления" }), { target: { value: "Открытие центра" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Сохранить направление" }));
    await waitFor(() => expect(saveProjectHubWorkstream).toHaveBeenCalledWith(
      "test-token", project.id, { title: "Открытие центра", description: "", startDate: null, endDate: null }, undefined,
    ));
  });

  it("groups requests into four approval lanes", async () => {
    setup("funding");
    const board = await screen.findByRole("region", { name: "Канбан проектных заявок" });
    await waitFor(() => expect(within(board).getByRole("region", { name: "На согласовании" })).toHaveTextContent("Печать баннеров"));
    expect(within(board).getByRole("region", { name: "Согласовано" })).toHaveTextContent("Аренда зала");
  });

  it("shows column totals by currency without mixing requests from other stages", async () => {
    vi.mocked(loadProjectHubRequests).mockResolvedValue([
      approved, pending, { ...pending, id: "request-usd", title: "Перевод", amount: 2.5, currency: "USD" },
    ]);
    setup("funding");
    const board = await screen.findByRole("region", { name: "Канбан проектных заявок" });
    const pendingLane = within(board).getByRole("region", { name: "На согласовании" });
    const approvedLane = within(board).getByRole("region", { name: "Согласовано" });
    await waitFor(() => expect(pendingLane).toHaveTextContent(/100\s*UZS/));
    expect(pendingLane).toHaveTextContent(/2,50\s*USD/);
    expect(pendingLane).not.toHaveTextContent(/300\s*UZS/);
    expect(approvedLane).toHaveTextContent(/300\s*UZS/);
  });

  it("uploads a file only from the pending request card", async () => {
    setup("funding");
    fireEvent.click(await screen.findByRole("button", { name: /Печать баннеров/ }));
    const detail = screen.getByLabelText("Карточка проектной заявки");
    const file = new File(["budget"], "smeta.pdf", { type: "application/pdf" });
    fireEvent.change(within(detail).getByLabelText("Прикрепить файл"), { target: { files: [file] } });
    await waitFor(() => expect(uploadWorkspaceAttachment).toHaveBeenCalledWith(
      "test-token", "project_funding_request", pending.id, file,
    ));
  });

  it("keeps the request visible when attaching a file fails", async () => {
    vi.mocked(uploadWorkspaceAttachment).mockRejectedValueOnce(new Error("Хранилище недоступно"));
    setup("funding");
    fireEvent.click(await screen.findByRole("button", { name: /Печать баннеров/ }));
    const detail = screen.getByLabelText("Карточка проектной заявки");
    fireEvent.change(within(detail).getByLabelText("Прикрепить файл"), {
      target: { files: [new File(["x"], "fail.pdf", { type: "application/pdf" })] },
    });
    expect(await within(detail).findByRole("alert")).toHaveTextContent("Хранилище недоступно");
    expect(within(detail).getByText("Печать баннеров")).toBeInTheDocument();
  });

  it("opens the ordinary payment form from a direction", async () => {
    const onCreatePaymentRequest = vi.fn();
    setup("projects", vi.fn(), onCreatePaymentRequest);
    const work = await screen.findByRole("region", { name: "Направления и работы проекта" });
    fireEvent.click(within(work).getByRole("button", { name: /Открыть направление/ }));
    fireEvent.click(within(work).getByRole("button", { name: "Создать заявку" }));
    expect(onCreatePaymentRequest).toHaveBeenCalledWith(project.id, "stream-1");
    expect(createProjectHubRequest).not.toHaveBeenCalled();
  });

  it("creates a request from the funding section with project and direction selected", async () => {
    setup("funding");
    fireEvent.click(await screen.findByRole("button", { name: "Новая проектная заявка" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Направление"), { target: { value: "stream-1" } });
    fireEvent.change(within(dialog).getByLabelText("Задача или мероприятие"), { target: { value: item.id } });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Название" }), { target: { value: "Печать программы" } });
    fireEvent.change(within(dialog).getByRole("spinbutton", { name: /Сумма/ }), { target: { value: "100" } });
    fireEvent.change(within(dialog).getByLabelText("Крайний срок согласования"), { target: { value: "2030-09-30T17:00" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Отправить на согласование" }));
    await waitFor(() => expect(createProjectHubRequest).toHaveBeenCalledWith(
      "test-token", project.id, expect.objectContaining({ itemId: item.id, title: "Печать программы" }),
    ));
  });

  it("uploads optional files before sending a new project request", async () => {
    setup("funding");
    fireEvent.click(await screen.findByRole("button", { name: "Новая проектная заявка" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Направление"), { target: { value: "stream-1" } });
    fireEvent.change(within(dialog).getByLabelText("Задача или мероприятие"), { target: { value: item.id } });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Название" }), { target: { value: "Смета" } });
    fireEvent.change(within(dialog).getByRole("spinbutton", { name: /Сумма/ }), { target: { value: "100" } });
    fireEvent.change(within(dialog).getByLabelText("Крайний срок согласования"), { target: { value: "2030-09-30T17:00" } });
    fireEvent.change(within(dialog).getByLabelText("Файлы заявки"), {
      target: { files: [new File(["data"], "smeta.pdf", { type: "application/pdf" })] },
    });
    expect(within(dialog).getByText(/smeta.pdf/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Отправить на согласование" }));
    await waitFor(() => expect(submitProjectHubRequestDraft).toHaveBeenCalledWith("test-token", draft.id));
    expect(createProjectHubRequestDraft).toHaveBeenCalledOnce();
    expect(uploadWorkspaceAttachment).toHaveBeenCalledWith(
      "test-token", "project_funding_request", draft.id, expect.objectContaining({ name: "smeta.pdf" }),
    );
    expect(createProjectHubRequest).not.toHaveBeenCalled();
    const [uploadCall] = vi.mocked(uploadWorkspaceAttachment).mock.invocationCallOrder;
    const [submitCall] = vi.mocked(submitProjectHubRequestDraft).mock.invocationCallOrder;
    expect(uploadCall).toBeLessThan(submitCall!);
  });

  it("keeps an unsent draft and retries only the failed file", async () => {
    vi.mocked(uploadWorkspaceAttachment)
      .mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce(new Error("Хранилище недоступно"))
      .mockResolvedValueOnce({} as never);
    setup("funding");
    fireEvent.click(await screen.findByRole("button", { name: "Новая проектная заявка" }));
    const dialog = screen.getByRole("dialog");
    within(dialog).getByRole("textbox", { name: "Название" }).focus();
    fireEvent.change(within(dialog).getByLabelText("Направление"), { target: { value: "stream-1" } });
    fireEvent.change(within(dialog).getByLabelText("Задача или мероприятие"), { target: { value: item.id } });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Название" }), { target: { value: "Смета" } });
    fireEvent.change(within(dialog).getByRole("spinbutton", { name: /Сумма/ }), { target: { value: "100" } });
    fireEvent.change(within(dialog).getByLabelText("Крайний срок согласования"), { target: { value: "2030-09-30T17:00" } });
    fireEvent.change(within(dialog).getByLabelText("Файлы заявки"), {
      target: { files: [new File(["a"], "a.pdf"), new File(["b"], "b.pdf")] },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Отправить на согласование" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Хранилище недоступно");
    expect(submitProjectHubRequestDraft).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Отправить на согласование" }));
    await waitFor(() => expect(submitProjectHubRequestDraft).toHaveBeenCalledOnce());
    expect(createProjectHubRequestDraft).toHaveBeenCalledOnce();
    expect(uploadWorkspaceAttachment).toHaveBeenCalledTimes(3);
  });

  it("keeps comments and cancellation reasons in the project work card", async () => {
    setup();
    const work = await screen.findByRole("region", { name: "Направления и работы проекта" });
    fireEvent.click(within(work).getByRole("button", { name: /Открыть направление/ }));
    fireEvent.click(within(work).getByRole("button", { name: /Мероприятие.*Форум/ }));
    const card = within(work).getByRole("complementary", { name: "Карточка проектной работы" });
    fireEvent.change(within(card).getByRole("textbox", { name: "Новый комментарий" }), { target: { value: "Согласовать площадку" } });
    fireEvent.click(within(card).getByRole("button", { name: "Отправить" }));
    await waitFor(() => expect(commentProjectHubItem).toHaveBeenCalledWith("test-token", project.id, item.id, "Согласовать площадку"));
    fireEvent.click(within(card).getByRole("button", { name: "Отменить с причиной" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Подтвердить отмену" })).toBeDisabled();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Причина отмены" }), { target: { value: "Форум перенесён" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Подтвердить отмену" }));
    await waitFor(() => expect(setProjectHubItemStatus).toHaveBeenCalledWith(
      "test-token", project.id, item.id, "cancelled", "planned", "Форум перенесён",
    ));
  });

  it("moves a project task through the protected status action on drop", async () => {
    const task = { ...item, kind: "task" as const, title: "Подготовить форум" };
    vi.mocked(loadProjectHub).mockResolvedValue({ projects: [project], workstreams: [{ id: "stream-1", projectId: project.id, title: "Проведение форума", description: "", sortOrder: 0, createdAt: project.createdAt, updatedAt: project.updatedAt }], items: [task], requests: [] });
    vi.mocked(setProjectHubItemStatus).mockResolvedValue({ ...task, status: "active" });
    setup();
    const work = await screen.findByRole("region", { name: "Направления и работы проекта" });
    fireEvent.click(within(work).getByRole("button", { name: /Открыть направление/ }));
    await dropSpatialCard(document.querySelector('[data-spatial-card="item-1"]')!, document.querySelector('[data-spatial-lane="active"]')!);
    await waitFor(() => expect(setProjectHubItemStatus).toHaveBeenCalledWith(
      "test-token", project.id, item.id, "active", "planned",
    ));
  });

  it("requires a reason before rejecting a project task", async () => {
    const task = { ...item, kind: "task" as const, title: "Подготовить форум" };
    vi.mocked(loadProjectHub).mockResolvedValue({ projects: [project], workstreams: [{ id: "stream-1", projectId: project.id, title: "Проведение форума", description: "", sortOrder: 0, createdAt: project.createdAt, updatedAt: project.updatedAt }], items: [task], requests: [] });
    setup();
    const work = await screen.findByRole("region", { name: "Направления и работы проекта" });
    fireEvent.click(within(work).getByRole("button", { name: /Открыть направление/ }));
    fireEvent.click(within(work).getByRole("button", { name: /Задача.*Подготовить форум/ }));
    fireEvent.click(within(work).getByRole("button", { name: "Отклонить с причиной" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Подтвердить отклонение" })).toBeDisabled();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Причина отклонения" }), { target: { value: "Нужно уточнить смету" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Подтвердить отклонение" }));
    await waitFor(() => expect(setProjectHubItemStatus).toHaveBeenCalledWith(
      "test-token", project.id, item.id, "rejected", "planned", "Нужно уточнить смету",
    ));
  });
});
