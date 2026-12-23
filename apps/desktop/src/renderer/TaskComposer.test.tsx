import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { afterEach, expect, it, vi } from "vitest";

import { TaskComposer } from "./TaskComposer";
import { resolveAssistantForm } from "./assistant-form-handoff";
import { people } from "./test-fixtures/demo-data";
import type { TaskPlan, WorkspaceDepartment, WorkspaceTaskCreateInput } from "@yuksalish/contracts";

const taskDepartments: readonly WorkspaceDepartment[] = [{
  id: "central-team", code: "central-team", name: "Проектный отдел", scope: "central",
  assignedUsersCount: 3, memberIds: ["aziza", "baxtiyor", "dilshod"], leadUserId: "baxtiyor",
}];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const composerPlans: readonly TaskPlan[] = ["Иш режа", "Региональный план"].map((title, index) => ({
  id: `plan-${index}`, title, kind: "work", status: "active", ownerUserId: "aziza", createdByUserId: "aziza",
  periodStart: null, periodEnd: null, createdAt: "2026-11-10T10:00:00Z", updatedAt: "2026-11-10T10:00:00Z", taskIds: [],
}));

it("keeps multiple plan selections local, includes them in the task, and retains them on failure", async () => {
  const onSubmit = vi.fn<(payload: WorkspaceTaskCreateInput) => Promise<undefined>>().mockResolvedValue(undefined);
  render(<FluentProvider theme={webLightTheme}><TaskComposer open people={people} tasks={[]}
    plans={composerPlans} currentUserId="aziza" initialTitle="Задача по планам" onClose={vi.fn()} onSubmit={onSubmit} /></FluentProvider>);
  const picker = screen.getByRole("combobox", { name: "Планы · необязательно" });
  fireEvent.click(picker);
  fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Иш режа" }));
  fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Региональный план" }));
  expect(onSubmit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Добавить задачу" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSubmit.mock.calls[0]?.[0]).toEqual(expect.objectContaining({ planIds: ["plan-0", "plan-1"] }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Не удалось добавить задачу");
  expect(picker).toHaveValue("Выбрано планов: 2");
});

it("cancels a task without saving its selected plans", async () => {
  const onSubmit = vi.fn(); const onClose = vi.fn();
  render(<FluentProvider theme={webLightTheme}><TaskComposer open people={people} tasks={[]}
    plans={composerPlans} currentUserId="aziza" onClose={onClose} onSubmit={onSubmit} /></FluentProvider>);
  fireEvent.click(screen.getByRole("combobox", { name: "Планы · необязательно" }));
  fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Иш режа" }));
  fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
  expect(onClose).toHaveBeenCalledOnce(); expect(onSubmit).not.toHaveBeenCalled();
});

it("keeps the complete deadline in its nonbreaking summary row when hours change", () => {
  render(<FluentProvider theme={webLightTheme}><TaskComposer open people={people} tasks={[]}
    currentUserId="aziza" initialDueAt="2026-10-20T10:02"
    onClose={vi.fn()} onSubmit={vi.fn()} /></FluentProvider>);
  const summary = document.querySelector(".task-composer-preview .record-summary-deadline dd")!;
  expect(summary).toHaveTextContent("10:02");
  fireEvent.click(screen.getByRole("button", { name: "Срок новой задачи: открыть выбор" }));
  fireEvent.click(within(screen.getByRole("listbox", { name: "Часы" })).getByRole("option", { name: "09" }));
  expect(summary).toHaveTextContent("09:02");
  expect(summary).toHaveTextContent("2026");
});

it("reports a rejected save inside the form and preserves fields for retry", async () => {
  const onClose = vi.fn();
  const onSubmit = vi.fn().mockRejectedValueOnce(new Error("Тестовая ошибка сохранения")).mockResolvedValueOnce(undefined);
  render(<FluentProvider theme={webLightTheme}><TaskComposer open people={people} tasks={[]}
    currentUserId="aziza" initialTitle="Сохранить черновик" initialDescription="Важные детали"
    onClose={onClose} onSubmit={onSubmit} /></FluentProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Добавить задачу" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Тестовая ошибка сохранения");
  expect(screen.getByRole("textbox", { name: "Название задачи" })).toHaveValue("Сохранить черновик");
  expect(screen.getByRole("textbox", { name: "Описание новой задачи" })).toHaveValue("Важные детали");
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Добавить задачу" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
  expect(onSubmit.mock.calls[1]).toEqual(onSubmit.mock.calls[0]);
});

it("submits the complete assistant-prepared task only after the final form confirmation", async () => {
  const onSubmit = vi.fn(async () => undefined);
  const prepared = resolveAssistantForm({ kind: "task", ready: true, fields: {
    title: "Проверить отчёт", description: "Проверить таблицу", assignee: people[1]!.name,
    priority: "high", project: "Форум", checklist: "Проверить цифры\nПередать итог",
    coAssignees: people[2]!.name, observers: people[0]!.name,
  } }, people, people[0]!.id);
  render(<FluentProvider theme={webLightTheme}><TaskComposer open people={people} tasks={[]}
    projectOptions={[{ id: "forum-project", code: "FOR", title: "Форум" }]}
    currentUserId={people[0]!.id} initialTitle={prepared.fields.title}
    initialDescription={prepared.fields.description} initialAssigneeName={prepared.fields.assignee}
    assistantFields={prepared.fields} onClose={vi.fn()} onSubmit={onSubmit} /></FluentProvider>);
  expect(onSubmit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Добавить задачу" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
    title: "Проверить отчёт", assigneeId: people[1]!.id, priority: "high",
    project: "Форум", projectId: "forum-project",
    participants: [{ userId: people[2]!.id, role: "co_assignee" }, { userId: people[0]!.id, role: "observer" }],
    checklist: [{ title: "Проверить цифры" }, { title: "Передать итог" }],
  })));
});

it("prefills a suggested task but never submits without the user", () => {
  const onSubmit = vi.fn();
  render(<FluentProvider theme={webLightTheme}>
    <TaskComposer open people={people} tasks={[]} currentUserId="aziza"
      initialTitle="Проверить письмо" initialDescription="До пятницы"
      onClose={vi.fn()} onSubmit={onSubmit} />
  </FluentProvider>);
  expect(screen.getByRole("textbox", { name: "Название задачи" })).toHaveValue("Проверить письмо");
  expect(screen.getByRole("textbox", { name: "Описание новой задачи" })).toHaveValue("До пятницы");
  expect(onSubmit).not.toHaveBeenCalled();
});

it("lets the author create a task without a project or choose one from the list", async () => {
  const onSubmit = vi.fn().mockResolvedValue({ id: "created" });
  render(<FluentProvider theme={webLightTheme}>
    <TaskComposer open people={people} tasks={[]} currentUserId="aziza"
      projectOptions={[{ id: "hub-1", code: "PR-1", title: "Проведение форума" }]}
      initialTitle="Проверить план" onClose={vi.fn()} onSubmit={onSubmit} />
  </FluentProvider>);

  const project = screen.getByRole("combobox", { name: "Проект новой задачи" });
  expect(project).toHaveValue("");
  fireEvent.change(project, { target: { value: "hub-1" } });
  expect(screen.getByText("Проведение форума", { selector: "dd" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Добавить задачу" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
    project: "Проведение форума", projectId: "hub-1",
  })));
});

it("requires a manual assignee choice for an unknown assistant-suggested colleague", () => {
  const onSubmit = vi.fn();
  render(<FluentProvider theme={webLightTheme}>
    <TaskComposer open people={people} tasks={[]} currentUserId="aziza"
      initialTitle="Проверить отчёт" initialAssigneeName="Неизвестный коллега"
      onClose={vi.fn()} onSubmit={onSubmit} />
  </FluentProvider>);
  expect(screen.getByText(/Не удалось однозначно определить/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Добавить задачу" })).toBeDisabled();
  expect(onSubmit).not.toHaveBeenCalled();
});

it("prefills a uniquely named colleague from the assistant without submitting", () => {
  const onSubmit = vi.fn();
  render(<FluentProvider theme={webLightTheme}>
    <TaskComposer open people={people} tasks={[]} currentUserId="aziza"
      initialTitle="Проверить отчёт" initialAssigneeName={people[1]!.name.split(" ")[0]}
      onClose={vi.fn()} onSubmit={onSubmit} />
  </FluentProvider>);
  expect(screen.queryByText(/Не удалось однозначно определить/)).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Добавить задачу" })).not.toBeDisabled();
  expect(screen.getAllByText(people[1]!.name).length).toBeGreaterThan(0);
  expect(onSubmit).not.toHaveBeenCalled();
});

it("restores a task draft, then deletes the local copy", async () => {
  const loadDraft = vi.fn().mockResolvedValue(JSON.stringify({
    title: "Продолжить задачу", description: "Результат", project: "Команда",
  }));
  const clearDraft = vi.fn().mockResolvedValue(undefined);
  const saveDraft = vi.fn().mockResolvedValue(true);
  vi.stubGlobal("yuksalish", { loadDraft, clearDraft, saveDraft });

  render(<FluentProvider theme={webLightTheme}>
    <TaskComposer open people={people} tasks={[]} currentUserId="aziza"
      onClose={vi.fn()} onSubmit={vi.fn()} />
  </FluentProvider>);

  await waitFor(() => expect(screen.getByRole("textbox", { name: "Название задачи" })).toHaveValue("Продолжить задачу"));
  expect(loadDraft).toHaveBeenCalledWith("task:aziza");
  await waitFor(() => expect(clearDraft).toHaveBeenCalledWith("task:aziza"));
  expect(saveDraft).not.toHaveBeenCalled();
});

it("flushes the new task draft before a web update reload", async () => {
  const loadDraft = vi.fn().mockResolvedValue(null);
  const saveDraft = vi.fn().mockResolvedValue(true);
  vi.stubGlobal("yuksalish", {
    loadDraft,
    clearDraft: vi.fn().mockResolvedValue(undefined),
    saveDraft,
  });

  render(<FluentProvider theme={webLightTheme}>
    <TaskComposer open people={people} tasks={[]} currentUserId="aziza"
      onClose={vi.fn()} onSubmit={vi.fn()} />
  </FluentProvider>);

  await waitFor(() => expect(loadDraft).toHaveBeenCalledWith("task:aziza"));
  fireEvent.change(screen.getByRole("textbox", { name: "Название задачи" }), {
    target: { value: "Задача перед обновлением" },
  });
  window.dispatchEvent(new Event("yuksalish:prepare-web-update"));
  await waitFor(() => expect(saveDraft).toHaveBeenCalledWith(
    "task:aziza",
    expect.stringContaining('"title":"Задача перед обновлением"'),
  ));
});

it("adds an individual participant from the compact team browser", () => {
  render(<FluentProvider theme={webLightTheme}>
    <TaskComposer open people={people} departments={taskDepartments} tasks={[]} currentUserId="aziza"
      initialTitle="Подготовить документ" onClose={vi.fn()} onSubmit={vi.fn()} />
  </FluentProvider>);

  fireEvent.click(screen.getByText("Команда", { selector: "summary strong" }));
  expect(screen.getByRole("group", { name: "Доступные сотрудники" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Бахтиёр Самугов/ }));
  fireEvent.click(screen.getByRole("button", { name: "Добавить сотрудника" }));
  expect(screen.getByRole("button", { name: "Убрать участника Бахтиёр Самугов" })).toBeInTheDocument();
  expect(screen.getByText("Бахтиёр Самугов", { selector: ".task-composer-person-info strong" })).toBeInTheDocument();
});

it("uses the department lead when the whole department becomes responsible", async () => {
  const onSubmit = vi.fn().mockResolvedValue({ id: "created" });
  render(<FluentProvider theme={webLightTheme}>
    <TaskComposer open people={people} departments={taskDepartments} tasks={[]} currentUserId="aziza"
      initialTitle="Подготовить документ" onClose={vi.fn()} onSubmit={onSubmit} />
  </FluentProvider>);

  fireEvent.click(screen.getByText("Команда", { selector: "summary strong" }));
  fireEvent.click(screen.getByRole("button", { name: "Отдел целиком" }));
  expect(screen.getByRole("button", { name: "Отдел целиком" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "Сотрудники" })).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(screen.getByRole("button", { name: /Проектный отдел/ }));
  expect(screen.getByRole("button", { name: "Назначить отдел ответственным" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Назначить отдел ответственным" }));
  fireEvent.click(screen.getByRole("button", { name: "Добавить задачу" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
    assigneeId: "baxtiyor",
    participants: expect.arrayContaining([
      { userId: "aziza", role: "co_assignee" },
      { userId: "dilshod", role: "co_assignee" },
    ]),
  })));
});

it("allows the delegated requester to choose an assignee only for the chairman's approval", async () => {
  const onPropose = vi.fn().mockResolvedValue(undefined);
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  const request = vi.fn((url: string) => Promise.resolve(new Response(
    JSON.stringify(url.endsWith("/task-proposals/context") ? { chairmanAuthorId: "dilshod" } : []), {
      headers: { "Content-Type": "application/json" },
    },
  )));
  vi.stubGlobal("fetch", request);
  render(<FluentProvider theme={webLightTheme}><TaskComposer open people={people} tasks={[]}
    token="test-token" plans={[]} currentUserId="aziza" initialTitle="Задача для согласования" onClose={vi.fn()}
    onSubmit={onSubmit} onPropose={onPropose} /></FluentProvider>);

  const authorLabel = "Постановщик новой задачи";
  const assigneeLabel = "Ответственный новой задачи";
  const author = () => screen.getByRole("button", { name: authorLabel });
  const assignee = () => screen.getByRole("button", { name: assigneeLabel });
  const choose = async (label: string, name: RegExp) => {
    const picker = screen.getByRole("button", { name: label });
    act(() => picker.focus());
    fireEvent.click(picker);
    const dialog = await screen.findByLabelText(label, { selector: "div[role='dialog']" });
    const search = within(dialog).getByLabelText(`Поиск: ${label}`, { selector: "input" });
    act(() => search.focus());
    const option = await within(dialog).findByRole("button", { name });
    act(() => option.focus());
    fireEvent.click(option);
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    act(() => picker.focus());
  };
  await choose(authorLabel, /Бахтиёр Самугов/);
  await waitFor(() => {
    expect(author()).toHaveTextContent("Бахтиёр Самугов");
    expect(assignee()).toBeDisabled();
  });
  expect(assignee()).toHaveTextContent("Азиза Каримова");

  await choose(authorLabel, /Дилшод Рахимов/);
  await waitFor(() => expect(assignee()).toBeEnabled());
  await choose(assigneeLabel, /Бахтиёр Самугов/);
  fireEvent.click(await screen.findByRole("button", { name: "Отправить на подтверждение" }));

  await waitFor(() => expect(onPropose).toHaveBeenCalledWith(expect.objectContaining({
    authorUserId: "dilshod",
    task: expect.objectContaining({ title: "Задача для согласования", assigneeId: "baxtiyor" }),
  })));
  expect(onSubmit).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledWith(expect.stringContaining("/task-proposals/context"), expect.anything());
});
