import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FluentProvider } from "@fluentui/react-components";
import { disposeTabster, getTabster } from "tabster";
import type { IncomingDocumentDetail, WorkspaceDepartment, WorkspacePerson } from "@yuksalish/contracts";
import { workspaceTheme } from "./workspace-theme";
import { IncomingLettersView } from "./IncomingLettersView";
import { mockVisibleWindowLayout } from "./test-fixtures/visible-window";
import * as dates from "./date-time-format";
import { acceptWorkspaceTaskResult, assignIncomingDocument, downloadIncomingDocumentFile, loadEdoIncomingLetters, loadIncomingDocument, loadIncomingDocuments, loadProfileAvatar, loadTaskHistory, registerDocument, submitWorkspaceTaskResult, uploadWorkspaceAttachment } from "./workspace-api";
import { acceptWorkspaceRuntime, clearWorkspaceRuntime, markRuntimeReadOnly } from "./workspace-runtime";

vi.mock("./workspace-api", () => ({
  loadIncomingDocuments: vi.fn(), loadIncomingDocument: vi.fn(), assignIncomingDocument: vi.fn(), registerDocument: vi.fn(),
  loadTaskHistory: vi.fn().mockResolvedValue({ events: [], historyComplete: true }),
  downloadIncomingDocumentFile: vi.fn(), previewIncomingDocumentFile: vi.fn(),
  loadEdoIncomingLetters: vi.fn(), loadEdoIncomingLetter: vi.fn(), addEdoIncomingAssignment: vi.fn(),
  completeEdoIncomingLetter: vi.fn(), downloadEdoIncomingAttachment: vi.fn(), loadEdoIncomingOfficePreview: vi.fn(),
  submitWorkspaceTaskResult: vi.fn(), acceptWorkspaceTaskResult: vi.fn(), returnWorkspaceTaskForRevision: vi.fn(),
  uploadWorkspaceAttachment: vi.fn(), downloadWorkspaceAttachment: vi.fn(), loadOfficeFilePreview: vi.fn(), loadProfileAvatar: vi.fn(),
}));
vi.mock("./AIReferentFiles", () => ({ saveReferentBlob: vi.fn() }));
vi.mock("./WorkspaceDateTimePicker", () => ({
  WorkspaceDateTimePicker: ({ value, onChange, ariaLabel, disabled }: {
    value: string; onChange: (value: string) => void; ariaLabel: string; disabled: boolean;
  }) => <input type="datetime-local" aria-label={ariaLabel} value={value} disabled={disabled} onChange={event => onChange(event.target.value)} />,
}));

const people: readonly WorkspacePerson[] = [
  { id: "author", name: "Автор QA", initials: "А", role: "admin", color: "teal", status: "active" },
  { id: "executor", name: "Исполнитель QA", initials: "И", role: "employee", color: "blue", status: "active" },
  { id: "co", name: "Помощник QA", initials: "П", role: "employee", color: "teal", status: "active" },
];
const detail: IncomingDocumentDetail = {
  document: { id: "source", revision: 1, number: "QA-1", subject: "Подготовить ответ на письмо", sender: "Организация QA",
    receivedAt: "2026-11-23T05:00:00Z", source: "exat", filesExpected: true, execution: null, canAssign: true, canOpenTask: false },
  files: [{ id: "file", name: "original.pdf", byteSize: 1024, sha256: "a".repeat(64) }],
};
const assigned: IncomingDocumentDetail = { ...detail, document: { ...detail.document, canAssign: false, canOpenTask: true,
  execution: { taskId: "task", status: "new", dueAt: "2030-01-01T12:00:00Z", assigneeId: "executor", assigneeName: "Исполнитель QA", authorId: "author" } } };

function show(onOpenTask = vi.fn().mockResolvedValue(undefined), focusLetterId?: number, directory = people, departments?: readonly WorkspaceDepartment[]) {
  render(<FluentProvider theme={workspaceTheme}><IncomingLettersView token="qa-token" people={directory} departments={departments}
    currentUserId="author" canEdit canManageAccess onOpenTask={onOpenTask} focusLetterId={focusLetterId} /></FluentProvider>);
  return onOpenTask;
}

function clickWithFocus(element: HTMLElement) {
  element.focus(); fireEvent.click(element);
}

async function openForm() {
  fireEvent.click(await screen.findByRole("button", { name: /№ QA-1/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Назначить исполнение" }));
  clickWithFocus(screen.getByRole("combobox", { name: "Тип исполнения" }));
  clickWithFocus(await screen.findByRole("option", { name: "Таклиф киритиш учун" }));
  const primaryTrigger = screen.getByRole("button", { name: "Основной исполнитель" });
  const coTrigger = screen.getByRole("button", { name: "Добавить соисполнителя" });
  const deadline = screen.getByLabelText("Срок исполнения");
  clickWithFocus(primaryTrigger);
  const primaryPicker = await screen.findByRole("dialog", { name: "Основной исполнитель" });
  clickWithFocus(await within(primaryPicker).findByRole("button", { name: /Исполнитель QA/ }));
  await waitFor(() => expect(primaryPicker).not.toBeInTheDocument());
  clickWithFocus(coTrigger);
  const coPicker = await screen.findByRole("dialog", { name: "Добавить соисполнителя" });
  clickWithFocus(await within(coPicker).findByRole("button", { name: /Помощник QA/ }));
  await waitFor(() => expect(coPicker).not.toBeInTheDocument());
  deadline.focus();
  fireEvent.change(deadline, { target: { value: "2030-01-01T17:00" } });
  await screen.findByRole("form", { name: "Назначение исполнения" });
  return { primaryTrigger, coTrigger, deadline };
}

describe("Workspace incoming document workflow", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockVisibleWindowLayout();
    vi.mocked(loadTaskHistory).mockResolvedValue({ events: [], historyComplete: true });
    vi.mocked(loadIncomingDocuments).mockResolvedValue({ documents: [detail.document], total: 1, offset: 0, limit: 30 });
    vi.mocked(loadIncomingDocument).mockResolvedValue(detail);
    vi.mocked(loadEdoIncomingLetters).mockResolvedValue({ data: [], meta: { page: 1, limit: 20, total: 0 }, deadline_timezone_verified: false });
  });
  afterEach(() => {
    cleanup();
    const tabster = getTabster(window);
    if (tabster) disposeTabster(tabster, true);
    vi.unstubAllEnvs();
    clearWorkspaceRuntime();
    vi.restoreAllMocks();
  });

  it("opens the local registry by default and preserves explicit legacy navigation", async () => {
    show();
    await screen.findByRole("button", { name: /№ QA-1/ });
    expect(loadEdoIncomingLetters).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "Письма из ЭДО" }));
    await waitFor(() => expect(loadEdoIncomingLetters).toHaveBeenCalled());
  });

  it("registers a ready outgoing document with files, preserving the operation on an exact retry", async () => {
    const outgoing: IncomingDocumentDetail = {
      ...detail,
      document: { ...detail.document, id: "document-out", direction: "outgoing", number: "OUT-8", subject: "Ответ на запрос",
        sender: "Фонд", registrationDate: "2026-12-18", source: "workspace_outgoing", filesExpected: false, canAssign: false },
    };
    vi.mocked(loadIncomingDocuments).mockResolvedValue({ documents: [], total: 0, offset: 0, limit: 30, canRegister: true });
    vi.mocked(loadIncomingDocument).mockResolvedValue(outgoing);
    vi.mocked(registerDocument).mockRejectedValueOnce(new Error("Соединение потеряно"))
      .mockRejectedValueOnce(new Error("Соединение потеряно")).mockResolvedValue(outgoing);
    render(<FluentProvider theme={workspaceTheme}><IncomingLettersView token="qa-token" people={people}
      currentUserId="author" canEdit manualRegistry canRegister focusLetterId={17} /></FluentProvider>);

    expect(screen.getByRole("tab", { name: "Входящие" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: "Письма из ЭДО" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Исходящие" }));
    await waitFor(() => expect(loadIncomingDocuments).toHaveBeenLastCalledWith(
      "qa-token", "", "all", 0, expect.any(AbortSignal), false, "outgoing",
    ));
    expect(loadEdoIncomingLetters).not.toHaveBeenCalled();
    expect(screen.queryByText("Исполнение")).not.toBeInTheDocument();
    clickWithFocus(await screen.findByRole("button", { name: "Зарегистрировать письмо" }));
    const dialog = await screen.findByRole("dialog", { name: "Зарегистрировать исходящее" });
    const form = within(dialog);
    fireEvent.change(form.getByLabelText(/Исходящий номер/), { target: { value: "OUT-8" } });
    fireEvent.change(form.getByLabelText(/Дата регистрации/), { target: { value: "2026-12-18" } });
    fireEvent.change(form.getByLabelText(/Тема письма/), { target: { value: "Запрос" } });
    fireEvent.change(form.getByLabelText(/Организация-получатель/), { target: { value: "Фонд" } });
    const file = new File(["Текст готового письма"], "Ответ.txt", { type: "text/plain" });
    fireEvent.change(dialog.querySelector('input[type="file"]')!, { target: { files: [file] } });
    expect(form.getByText("Ответ.txt")).toBeInTheDocument();
    const submit = form.getByRole("button", { name: "Зарегистрировать" });
    fireEvent.click(submit);
    expect(await form.findByText("Соединение потеряно")).toBeInTheDocument();
    fireEvent.click(submit);
    expect(await form.findByText("Соединение потеряно")).toBeInTheDocument();
    const first = vi.mocked(registerDocument).mock.calls[0]?.[1];
    expect(first).toEqual({ operationId: expect.any(String), direction: "outgoing", number: "OUT-8",
      subject: "Запрос", counterparty: "Фонд", registrationDate: "2026-12-18" });
    expect(vi.mocked(registerDocument).mock.calls[1]?.[1]).toEqual(first);

    fireEvent.change(form.getByLabelText(/Тема письма/), { target: { value: "Ответ на запрос" } });
    fireEvent.click(submit);
    expect(await screen.findByRole("heading", { name: "Ответ на запрос" })).toBeInTheDocument();
    expect(vi.mocked(registerDocument).mock.calls[2]?.[1].operationId).not.toBe(first?.operationId);
    expect(vi.mocked(registerDocument).mock.calls[2]?.[2]).toEqual([file]);
    expect(screen.getByText("18.12.2026")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Открыть original.pdf" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Назначить исполнение" })).not.toBeInTheDocument();
  });

  it("keeps registered letters and original attachments visible when the subscription expires", async () => {
    vi.stubEnv("VITE_WORKSPACE_SAAS", "true");
    acceptWorkspaceRuntime({ deploymentMode: "saas", tenant: { id: "pilot", slug: "pilot", origin: "https://pilot.example.test" },
      branding: { productName: "Тест", companyName: "Пилот", logoUrl: null }, serverNow: "2026-12-18T10:00:00Z",
      subscriptionExpiresAt: null, readOnly: false, entitledModules: ["incoming_letters"], revision: 1 });
    vi.mocked(loadIncomingDocuments).mockResolvedValue({ documents: [detail.document], total: 1, offset: 0, limit: 30, canRegister: true });
    render(<FluentProvider theme={workspaceTheme}><IncomingLettersView token="qa-token" people={people}
      currentUserId="author" canEdit manualRegistry canRegister /></FluentProvider>);
    fireEvent.click(await screen.findByRole("button", { name: /№ QA-1/ }));
    expect(await screen.findByRole("button", { name: "Назначить исполнение" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Зарегистрировать письмо" })).toBeInTheDocument();
    act(() => markRuntimeReadOnly());
    expect(screen.queryByRole("button", { name: "Зарегистрировать письмо" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Назначить исполнение" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Открыть original.pdf" })).toBeInTheDocument();
  });

  it("does not redraw the registry rows while a search query is being typed", async () => {
    const formatter = vi.spyOn(dates, "russianDateTimeFormatter");
    vi.mocked(loadIncomingDocuments).mockResolvedValue({ documents: [{ ...detail.document, addedAt: "2026-11-23T05:00:00Z" }], total: 1, offset: 0, limit: 30 });
    show(); await screen.findByRole("button", { name: /№ QA-1/ }); formatter.mockClear();
    fireEvent.change(screen.getByPlaceholderText("Номер, тема или отправитель"), { target: { value: "ответ" } });
    expect(screen.getByRole("button", { name: /№ QA-1/ })).toBeVisible();
    expect(formatter).not.toHaveBeenCalled();
  });

  it("shows the first Workspace import in the list separately from source registration", async () => {
    const dated = { ...detail, document: { ...detail.document,
      addedAt: "2026-11-24T05:00:00Z", registeredAt: "2026-11-22T05:00:00Z" } };
    vi.mocked(loadIncomingDocuments).mockResolvedValue({ documents: [dated.document], total: 1, offset: 0, limit: 30 });
    vi.mocked(loadIncomingDocument).mockResolvedValue(dated);
    show();
    const row = await screen.findByRole("button", { name: /№ QA-1/ });
    expect(row.querySelector("time")).toHaveAttribute("dateTime", dated.document.addedAt);
    expect(row).toHaveTextContent(/В Workspace:.*24\.11\.2026/);
    fireEvent.click(row);
    expect(await screen.findByText("Регистрация в источнике")).toBeVisible();
    const activity = screen.getByRole("region", { name: "Активность письма" });
    expect(within(activity).getByText("Зарегистрировано в источнике")).toBeVisible();
    expect(within(activity).getByText("Добавлено в Workspace")).toBeVisible();
    expect(loadTaskHistory).not.toHaveBeenCalled();
  });

  it("offers six execution types and an editable custom value", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: /№ QA-1/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Назначить исполнение" }));
    expect(screen.getByRole("combobox", { name: "Тип исполнения" }).tagName).toBe("INPUT");
    expect(screen.getByRole("combobox", { name: "Тип исполнения" })).toHaveAttribute("maxlength", "10000");
    expect(screen.getByRole("button", { name: "Создать поручение" })).toBeDisabled();
    fireEvent.click(screen.getByRole("combobox", { name: "Тип исполнения" }));
    const options = await screen.findAllByRole("option");
    expect(options.filter(option => option.getAttribute("aria-disabled") !== "true").map(option => option.textContent)).toEqual([
      "Ижро учун", "Маълумот учун", "Таклиф киритиш учун", "Умумлаштириш учун", "Кўриб чиқиш учун", "Иштирок этиш учун",
    ]);
  });

  it("defaults both pickers to central staff and selects regional staff through their department hierarchy", async () => {
    const departments: readonly WorkspaceDepartment[] = [
      { id: "ca", code: "CA", name: "Центральный аппарат", scope: "central", assignedUsersCount: 3 },
      { id: "region", code: "REG", name: "Регион", scope: "regional", assignedUsersCount: 0 },
      { id: "regional-unit", code: "REG-UNIT", name: "Отдел", parentId: "region", assignedUsersCount: 2 },
    ];
    const directory: readonly WorkspacePerson[] = [...people,
      { ...people[1]!, id: "regional", name: "Регион QA", departmentId: "regional-unit" },
      { ...people[2]!, id: "regional-co", name: "Региональный помощник QA", departmentId: "regional-unit" },
    ];
    show(undefined, undefined, directory, departments);
    const { primaryTrigger, coTrigger, deadline } = await openForm();
    clickWithFocus(primaryTrigger);
    const primaryPicker = await screen.findByRole("dialog", { name: "Основной исполнитель" });
    expect(within(primaryPicker).getByRole("button", { name: "Центральный аппарат" })).toHaveAttribute("aria-pressed", "true");
    expect(within(primaryPicker).queryByRole("button", { name: /Регион QA/ })).not.toBeInTheDocument();
    clickWithFocus(within(primaryPicker).getByRole("button", { name: "Регионы" }));
    clickWithFocus(await within(primaryPicker).findByRole("button", { name: /Регион QA/ }));
    await waitFor(() => expect(primaryPicker).not.toBeInTheDocument());
    clickWithFocus(coTrigger);
    const coPicker = await screen.findByRole("dialog", { name: "Добавить соисполнителя" });
    expect(within(coPicker).getByRole("button", { name: "Центральный аппарат" })).toHaveAttribute("aria-pressed", "true");
    expect(within(coPicker).queryByRole("button", { name: /Региональный помощник QA/ })).not.toBeInTheDocument();
    clickWithFocus(within(coPicker).getByRole("button", { name: "Регионы" }));
    clickWithFocus(await within(coPicker).findByRole("button", { name: /Региональный помощник QA/ }));
    await waitFor(() => expect(coPicker).not.toBeInTheDocument());
    deadline.focus();
    await screen.findByRole("form", { name: "Назначение исполнения" });
    expect(screen.getByRole("list", { name: "Соисполнители" })).toHaveTextContent("Помощник QA");
    vi.mocked(assignIncomingDocument).mockResolvedValue(assigned);
    fireEvent.click(screen.getByRole("button", { name: "Создать поручение" }));
    await screen.findByRole("button", { name: "Открыть поручение" });
    expect(assignIncomingDocument).toHaveBeenCalledWith("qa-token", "source", expect.objectContaining({
      assigneeId: "regional", coAssigneeIds: ["co", "regional-co"],
    }));
  });

  it("shows the responsible person's authenticated photo in the letter list", async () => {
    vi.mocked(loadIncomingDocuments).mockResolvedValue({ documents: [assigned.document], total: 1, offset: 0, limit: 30 });
    vi.mocked(loadProfileAvatar).mockResolvedValue(new Blob(["synthetic photo"], { type: "image/png" }));
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:incoming-assignee-photo");
    show(undefined, undefined, people.map(person => person.id === "executor" ? { ...person, avatarVersion: "incoming-photo-v1" } : person));
    const row = await screen.findByRole("button", { name: /№ QA-1/ });
    await waitFor(() => expect(row.querySelector(".fui-Avatar__image")).toHaveAttribute("src", "blob:incoming-assignee-photo"));
    expect(loadProfileAvatar).toHaveBeenCalledWith("qa-token", "executor", "incoming-photo-v1");
    expect(row.querySelector(".fui-Avatar")).toHaveAttribute("aria-hidden", "true");
  });

  it("creates only after confirmation and submits the reviewed people, deadline and source revision", async () => {
    const openTask = show();
    await openForm();
    expect(assignIncomingDocument).not.toHaveBeenCalled();
    vi.mocked(assignIncomingDocument).mockResolvedValue(assigned);
    fireEvent.click(screen.getByRole("button", { name: "Создать поручение" }));
    await screen.findByRole("button", { name: "Открыть поручение" });
    expect(assignIncomingDocument).toHaveBeenCalledWith("qa-token", "source", expect.objectContaining({
      expectedRevision: 1, instruction: "Таклиф киритиш учун", assigneeId: "executor", coAssigneeIds: ["co"],
      fileIds: ["file"],
      operationId: expect.any(String), dueAt: new Date("2030-01-01T17:00").toISOString(),
    }));
    fireEvent.click(screen.getByRole("button", { name: "Открыть поручение" }));
    await waitFor(() => expect(openTask).toHaveBeenCalledWith("task"));
  });

  it("submits a custom execution type after blur and rejects whitespace-only input", async () => {
    show(); await openForm();
    const input = screen.getByRole("combobox", { name: "Тип исполнения" });
    const submit = screen.getByRole("button", { name: "Создать поручение" });
    fireEvent.change(input, { target: { value: "   " } });
    expect(submit).toBeDisabled();
    fireEvent.change(input, { target: { value: "  Таҳлил қилиб, ёзма хулоса тайёрлансин  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Tab" });
    fireEvent.blur(input);
    expect(input).toHaveValue("  Таҳлил қилиб, ёзма хулоса тайёрлансин  ");
    expect(submit).toBeEnabled();
    expect(assignIncomingDocument).not.toHaveBeenCalled();
    vi.mocked(assignIncomingDocument).mockResolvedValue(assigned);
    fireEvent.click(submit);
    await screen.findByRole("button", { name: "Открыть поручение" });
    expect(assignIncomingDocument).toHaveBeenCalledWith("qa-token", "source", expect.objectContaining({
      instruction: "Таҳлил қилиб, ёзма хулоса тайёрлансин",
    }));
  });

  it("preserves the custom execution type across a failed write and explicit state reconciliation", async () => {
    show(); await openForm();
    const input = screen.getByRole("combobox", { name: "Тип исполнения" });
    fireEvent.change(input, { target: { value: "Ҳамкорлар билан келишиб, таклиф тайёрлаш" } });
    vi.mocked(assignIncomingDocument).mockRejectedValueOnce(new Error("Временный сбой"));
    fireEvent.click(screen.getByRole("button", { name: "Создать поручение" }));
    await screen.findByText("Временный сбой");
    expect(input).toHaveValue("Ҳамкорлар билан келишиб, таклиф тайёрлаш");
    expect(input).toBeDisabled();
    expect(screen.getByRole("button", { name: "Создать поручение" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Проверить состояние" }));
    await waitFor(() => expect(input).toBeEnabled());
    expect(input).toHaveValue("Ҳамкорлар билан келишиб, таклиф тайёрлаш");
    vi.mocked(assignIncomingDocument).mockResolvedValue(assigned);
    fireEvent.click(screen.getByRole("button", { name: "Создать поручение" }));
    await screen.findByRole("button", { name: "Открыть поручение" });
    expect(assignIncomingDocument).toHaveBeenLastCalledWith("qa-token", "source", expect.objectContaining({
      instruction: "Ҳамкорлар билан келишиб, таклиф тайёрлаш",
    }));
  });

  it("retains the draft on failure and reconciles the source revision before retrying", async () => {
    show(); await openForm();
    vi.mocked(assignIncomingDocument).mockRejectedValueOnce(new Error("Временный сбой хранилища"));
    fireEvent.click(screen.getByRole("button", { name: "Создать поручение" }));
    await screen.findByText("Временный сбой хранилища");
    expect(screen.getByRole("combobox", { name: "Тип исполнения" })).toHaveValue("Таклиф киритиш учун");
    expect(screen.getByRole("button", { name: "Создать поручение" })).toBeDisabled();
    vi.mocked(loadIncomingDocument).mockResolvedValue({ ...detail, document: { ...detail.document, revision: 2 } });
    fireEvent.click(screen.getByRole("button", { name: "Проверить состояние" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Создать поручение" })).toBeEnabled());
    expect(screen.getByRole("combobox", { name: "Тип исполнения" })).toHaveValue("Таклиф киритиш учун");
    vi.mocked(assignIncomingDocument).mockResolvedValue(assigned);
    fireEvent.click(screen.getByRole("button", { name: "Создать поручение" }));
    await screen.findByRole("button", { name: "Открыть поручение" });
    expect(vi.mocked(assignIncomingDocument).mock.calls[1]?.[2].expectedRevision).toBe(2);
  });

  it("blocks duplicate submissions while the first request is in flight", async () => {
    show(); await openForm();
    let finish: (value: IncomingDocumentDetail) => void = () => undefined;
    vi.mocked(assignIncomingDocument).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const form = screen.getByRole("form", { name: "Назначение исполнения" });
    fireEvent.submit(form); fireEvent.submit(form);
    expect(assignIncomingDocument).toHaveBeenCalledTimes(1);
    finish(assigned);
    await screen.findByRole("button", { name: "Открыть поручение" });
  });

  it("keeps unavailable actions hidden and blocks assignment until expected originals arrive", async () => {
    vi.mocked(loadIncomingDocument).mockResolvedValue({ ...detail, files: [] });
    show();
    fireEvent.click(await screen.findByRole("button", { name: /№ QA-1/ }));
    expect(await screen.findByRole("button", { name: "Назначить исполнение" })).toBeDisabled();
    expect(assignIncomingDocument).not.toHaveBeenCalled();
  });

  it("does not leave loading stuck when search whitespace does not change the query", async () => {
    show();
    await screen.findByRole("button", { name: /№ QA-1/ });
    fireEvent.change(screen.getByPlaceholderText("Номер, тема или отправитель"), { target: { value: "   " } });
    await waitFor(() => expect(screen.getByRole("button", { name: /№ QA-1/ })).toBeVisible());
  });

  it("does not expose assignment when the server denies it", async () => {
    vi.mocked(loadIncomingDocument).mockResolvedValue({ ...detail, document: { ...detail.document, canAssign: false } });
    show();
    fireEvent.click(await screen.findByRole("button", { name: /№ QA-1/ }));
    await screen.findByText("Исполнение пока не назначено");
    expect(screen.queryByRole("button", { name: "Назначить исполнение" })).not.toBeInTheDocument();
    expect(assignIncomingDocument).not.toHaveBeenCalled();
  });

  it("shows the accepted report and material files directly without opening the task", async () => {
    const completed: IncomingDocumentDetail = { ...assigned,
      document: { ...assigned.document, execution: { ...assigned.document.execution!, status: "completed" } },
      executionDetail: { description: "Подготовить ответ", resultText: "Ответ согласован и направлен адресату.",
        coAssigneeIds: ["co"], latestReturn: null, canSubmit: false, canAccept: false, canReturn: false,
        files: [{ id: "report", ownerType: "task", ownerId: "task", fileName: "Ответ.pdf", contentType: "application/pdf",
          byteSize: 1200, documentRole: "general", sha256: "b".repeat(64), uploadedByUserId: "executor", createdAt: "2026-11-23T12:00:00Z" }] },
    };
    vi.mocked(loadIncomingDocument).mockResolvedValue(completed);
    const openTask = show();
    fireEvent.click(await screen.findByRole("button", { name: /№ QA-1/ }));
    expect(await screen.findByText("Ответ согласован и направлен адресату.")).toBeVisible();
    expect(screen.getByText("Ответ.pdf")).toBeVisible();
    expect(screen.getByText("Помощник QA")).toBeVisible();
    expect(screen.getByText("Принят постановщиком")).toBeVisible();
    const result = screen.getByRole("region", { name: "Результат исполнения" });
    expect(within(result).getByText("Файлы: 1")).toBeVisible();
    expect(result.compareDocumentPosition(screen.getByRole("heading", { name: "Исполнение" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(result.compareDocumentPosition(screen.getByText("Документы письма")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(openTask).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Отправить на проверку" })).not.toBeInTheDocument();
  });

  it("highlights uploaded materials before a report and retains the report draft during upload", async () => {
    const file = { id: "report", ownerType: "task" as const, ownerId: "task", fileName: "Отчёт.pdf",
      contentType: "application/pdf", documentRole: "general" as const, byteSize: 1024,
      sha256: "b".repeat(64), uploadedByUserId: "executor", createdAt: "2026-11-24T06:00:00Z" };
    const working: IncomingDocumentDetail = { ...assigned, executionDetail: {
      description: "Ижро учун", resultText: null, coAssigneeIds: [], latestReturn: null,
      files: [file], canSubmit: true, canAccept: false, canReturn: false,
    } };
    vi.mocked(loadIncomingDocument).mockResolvedValue(working);
    show();
    fireEvent.click(await screen.findByRole("button", { name: /№ QA-1/ }));
    expect(await screen.findByText("Файлы: 1")).toBeVisible();
    expect(screen.getByText("Отчёт.pdf")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Отчёт об исполнении"), { target: { value: "Черновик результата" } });
    const uploaded = { ...file, id: "new-file", fileName: "Дополнение.pdf" };
    vi.mocked(uploadWorkspaceAttachment).mockResolvedValue(uploaded);
    vi.mocked(loadIncomingDocument).mockResolvedValue({ ...working, executionDetail: { ...working.executionDetail!, files: [file, uploaded] } });
    const inputFile = new File(["test report"], "Дополнение.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText("Добавить файлы: Материалы исполнения"), { target: { files: [inputFile] } });
    expect(await screen.findByText("Файлы: 2")).toBeVisible();
    expect(screen.getByLabelText("Отчёт об исполнении")).toHaveValue("Черновик результата");
    expect(uploadWorkspaceAttachment).toHaveBeenCalledWith("qa-token", "task", "task", inputFile);
  });

  it("keeps a failed report draft and reconciles before a protected retry", async () => {
    const working: IncomingDocumentDetail = { ...assigned, executionDetail: {
      description: "Инструкция", resultText: null, coAssigneeIds: [], latestReturn: null,
      files: [], canSubmit: true, canAccept: false, canReturn: false,
    } };
    vi.mocked(loadIncomingDocument).mockResolvedValue(working);
    show();
    fireEvent.click(await screen.findByRole("button", { name: /№ QA-1/ }));
    fireEvent.change(await screen.findByLabelText("Отчёт об исполнении"), { target: { value: "Готовый ответ" } });
    vi.mocked(submitWorkspaceTaskResult).mockRejectedValueOnce(new Error("Таймаут проверки"));
    const submit = screen.getByRole("button", { name: "Отправить на проверку" });
    fireEvent.click(submit); fireEvent.click(submit);
    await screen.findByText(/Таймаут проверки/);
    expect(submitWorkspaceTaskResult).toHaveBeenCalledTimes(1);
    expect(submit).toBeDisabled();
    expect(screen.getByLabelText("Отчёт об исполнении")).toHaveValue("Готовый ответ");
    fireEvent.click(screen.getByRole("button", { name: "Проверить состояние" }));
    await waitFor(() => expect(submit).toBeEnabled());
    vi.mocked(loadIncomingDocument).mockResolvedValue({ ...working,
      document: { ...working.document, execution: { ...working.document.execution!, status: "awaiting_review" } },
      executionDetail: { ...working.executionDetail!, resultText: "Готовый ответ", canSubmit: false },
    });
    fireEvent.click(submit);
    await waitFor(() => expect(screen.getByText("Готовый ответ", { selector: "p" })).toBeVisible());
    expect(submitWorkspaceTaskResult).toHaveBeenLastCalledWith("qa-token", "task", "Готовый ответ");
  });

  it("accepts a submitted result in place with the existing protected action", async () => {
    const review: IncomingDocumentDetail = { ...assigned,
      document: { ...assigned.document, execution: { ...assigned.document.execution!, status: "awaiting_review" } },
      executionDetail: { description: "Инструкция", resultText: "Отчёт готов", coAssigneeIds: [], latestReturn: null,
        files: [], canSubmit: false, canAccept: true, canReturn: true },
    };
    vi.mocked(loadIncomingDocument).mockResolvedValue(review);
    const openTask = show();
    fireEvent.click(await screen.findByRole("button", { name: /№ QA-1/ }));
    const accept = await screen.findByRole("button", { name: "Принять результат" });
    vi.mocked(loadIncomingDocument).mockResolvedValue({ ...review,
      document: { ...review.document, execution: { ...review.document.execution!, status: "completed" } },
      executionDetail: { ...review.executionDetail!, canAccept: false, canReturn: false },
    });
    fireEvent.click(accept);
    await screen.findByText("Принят постановщиком");
    expect(acceptWorkspaceTaskResult).toHaveBeenCalledWith("qa-token", "task");
    expect(openTask).not.toHaveBeenCalled();
  });

  it("renders a text original as text inside the letter viewer", async () => {
    vi.mocked(loadIncomingDocument).mockResolvedValue({ ...detail, files: [{ ...detail.files[0]!, name: "Письмо.txt" }] });
    const content = "<script>Содержание письма</script>";
    // JSDOM's Blob omits the browser text() method.
    vi.mocked(downloadIncomingDocumentFile).mockResolvedValue(Object.assign(new Blob([content]), { text: async () => content }));
    show();
    fireEvent.click(await screen.findByRole("button", { name: /№ QA-1/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Открыть Письмо.txt" }));
    const viewer = await screen.findByRole("dialog");
    expect(await within(viewer).findByText("<script>Содержание письма</script>")).toBeVisible();
    expect(viewer.querySelector("script")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Закрыть" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});
