import { dropSpatialCard, installSpatialGeometry } from "./spatial-test-helpers";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import type { TripRequest, TripRequestInput } from "@yuksalish/contracts";
import { TripApprovalsView } from "./TripApprovalsView";
import * as workspaceApi from "./workspace-api";
import { people } from "./test-fixtures/demo-data";
import type { FileViewerSource } from "./FileViewer";

vi.mock("./FileViewer", () => ({
  ExternalFileViewer: ({ attachment, onLoad, onClose, onEdit, downloadLabel }: {
    attachment: FileViewerSource;
    onLoad: (file: FileViewerSource, signal?: AbortSignal) => Promise<Blob>;
    onClose: () => void;
    onEdit?: () => void;
    downloadLabel?: string;
  }) => <div role="dialog" aria-label="Просмотр билдирги"><span>{attachment.fileName}</span>
    {onEdit && <button type="button" onClick={onEdit}>Редактировать билдирги</button>}
    {downloadLabel && <button type="button">{downloadLabel}</button>}
    <button type="button" onClick={() => void onLoad(attachment, new AbortController().signal).then(onClose)}>Показать файл</button>
  </div>,
}));
vi.mock("./TripWorldMap", () => ({
  TripWorldMap: ({ requests, onClose }: { requests: readonly TripRequest[]; onClose: () => void }) =>
    <div data-testid="trip-map">Доступно поездок: {requests.length}<button type="button" onClick={onClose}>К поездкам</button></div>,
}));

const request: TripRequest = {
  id: "test-trip", number: "TR-TEST", requesterUserId: people[0]!.id,
  purpose: "Встреча с региональной командой", destination: "Самарканд", startDate: "2026-09-18", endDate: "2026-09-20",
  employeeIds: [people[0]!.id], stage: "manager_approval", stageLabel: "Утверждение руководителем",
  status: "running", statusLabel: "На согласовании", canEdit: false, allowedActions: ["approve", "return", "reject"],
  chatId: "trip-chat",
  actions: [], createdAt: "2026-09-04T09:00:00Z", updatedAt: "2026-09-04T09:00:00Z",
};
function setup(item = request, onAction = vi.fn(async () => undefined as TripRequest | undefined), currentUser = people[0]!, onOpenChat = vi.fn(), renderTripChat?: (trip: TripRequest) => React.ReactNode) {
  installSpatialGeometry();
  const onCreate = vi.fn(async () => undefined);
  render(<FluentProvider theme={webLightTheme}><TripApprovalsView requests={[item]} people={people} currentUser={currentUser} onCreate={onCreate} onUpdate={vi.fn()} onAction={onAction} onOpenChat={onOpenChat} renderTripChat={renderTripChat} /></FluentProvider>);
  return { onAction, onCreate, onOpenChat };
}
const column = (key: string) => document.querySelector<HTMLElement>(`.trip-column[data-stage-key="${key}"]`)!;
const card = () => document.querySelector(".trip-board-card")!;
async function drop(target: string) { await dropSpatialCard(card(), column(target)); }
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe("Trip approvals interaction", async () => {
  it("lets the chair add a missing resolution to an approved trip and then open the signed brief", async () => {
    const trip: TripRequest = {...request, workflowVersion: 3, stage: "approved", status: "approved",
      stageLabel: "Утверждено", statusLabel: "Утверждено", hasOrderPdf: true, hasSignedBrief: true,
      orderNumber: "009-WS", allowedActions: ["approve_revision"]};
    const updated: TripRequest = {...trip, hasResolution: true, allowedActions: []};
    const {onAction} = setup(trip, vi.fn(async () => updated));
    fireEvent.click(screen.getByRole("button", {name: /Выполненные/}));
    fireEvent.click(await screen.findByRole("button", {name: /TR-TEST/}));
    expect(screen.getByText(/Резолюция председателя ещё не добавлена/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", {name: "Добавить резолюцию председателя"}));
    await waitFor(() => expect(onAction).toHaveBeenCalledWith(trip, "approve_revision", undefined));
    expect(await screen.findByRole("button", {name: "Билдирги с резолюцией председателя"})).toBeVisible();
    await waitFor(() => expect(screen.getByRole("button", {name: "Билдирги с резолюцией председателя"})).toHaveFocus());
    expect(screen.queryByRole("button", {name: "Добавить резолюцию председателя"})).not.toBeInTheDocument();
    expect(screen.getByText("Приказ № 009-WS")).toBeVisible();
  });

  it("keeps the existing documents after a refused resolution", async () => {
    const trip: TripRequest = {...request, workflowVersion: 3, stage: "approved", status: "approved",
      hasOrderPdf: true, hasSignedBrief: true, orderNumber: "009-WS", allowedActions: ["approve_revision"]};
    const {onAction} = setup(trip);
    fireEvent.click(screen.getByRole("button", {name: /Выполненные/}));
    fireEvent.click(await screen.findByRole("button", {name: /TR-TEST/}));
    fireEvent.click(screen.getByRole("button", {name: "Добавить резолюцию председателя"}));
    await waitFor(() => expect(onAction).toHaveBeenCalledOnce());
    expect(screen.getByText("Приказ № 009-WS")).toBeVisible();
    expect(screen.queryByRole("button", {name: "Билдирги с резолюцией председателя"})).not.toBeInTheDocument();
  });

  it("hides missing-resolution signing without server permission", async () => {
    setup({...request, workflowVersion: 3, stage: "approved", status: "approved",
      hasOrderPdf: true, hasSignedBrief: true, allowedActions: []});
    fireEvent.click(screen.getByRole("button", {name: /Выполненные/}));
    fireEvent.click(await screen.findByRole("button", {name: /TR-TEST/}));
    expect(screen.queryByRole("button", {name: "Добавить резолюцию председателя"})).not.toBeInTheDocument();
  });

  it("lets HR register an approved order without a new resolution and retains failed input", async () => {
    const trip: TripRequest = { ...request, stage: "approved", status: "approved", stageLabel: "Утверждено",
      statusLabel: "Утверждено", hasOrderPdf: true, orderNumber: "009-WS", orderRevisionStage: "chair",
      orderIssuedAt: "2026-11-08T19:00:00Z", allowedActions: ["update_order_details", "cancel_revision"] };
    const { onAction } = setup(trip);
    fireEvent.click(screen.getByRole("button", { name: /Все/ }));
    fireEvent.click(card().querySelector(".approval-card-open")!);
    const form = screen.getByRole("form", { name: "Кадровые реквизиты приказа" });
    expect(form).toBeVisible();
    expect(form.closest("details")).toHaveAttribute("open");
    const purpose = screen.getByText(trip.purpose, { selector: ".trip-purpose p" });
    expect(form.compareDocumentPosition(purpose) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(form).queryByLabelText("Цель поездки в приказе")).not.toBeInTheDocument();
    expect(within(form).getByLabelText("Дата приказа (необязательно)")).toHaveValue("2026-11-09");
    fireEvent.change(within(form).getByLabelText("Номер приказа *"), { target: { value: "77" } });
    fireEvent.click(within(form).getByRole("button", { name: "Сохранить реквизиты" }));
    await waitFor(() => expect(onAction).toHaveBeenCalledWith(trip, "update_order_details", undefined, undefined, {
      orderNumber: "77", orderSeries: "а/ф", orderPurpose: "", orderDate: "2026-11-09",
    }));
    expect(within(form).getByLabelText("Номер приказа *")).toHaveValue("77");
    expect(within(form).getByRole("button", { name: "Сохранить реквизиты" })).toBeEnabled();
    expect(onAction).not.toHaveBeenCalledWith(trip, "approve_revision", expect.anything());
  });

  it("shows the saved HR number and keeps the approved trip after registration", async () => {
    const trip: TripRequest = { ...request, stage: "approved", status: "approved", stageLabel: "Утверждено",
      statusLabel: "Утверждено", hasOrderPdf: true, orderNumber: "009-WS",
      orderIssuedAt: "2026-11-08T19:00:00Z", allowedActions: ["update_order_details"] };
    const updated: TripRequest = { ...trip, orderNumber: "77", orderSeries: "а/ф", orderManuallyRegistered: true };
    setup(trip, vi.fn(async () => updated));
    fireEvent.click(screen.getByRole("button", { name: /Выполненные/ }));
    fireEvent.click(await screen.findByRole("button", { name: /TR-TEST/ }));
    const form = screen.getByRole("form", { name: "Кадровые реквизиты приказа" });
    fireEvent.change(within(form).getByLabelText("Номер приказа *"), { target: { value: "77" } });
    fireEvent.click(within(form).getByRole("button", { name: "Сохранить реквизиты" }));
    await waitFor(() => expect(screen.getByText("Приказ № 77 а/ф")).toBeVisible());
    expect(within(screen.getByRole("form", { name: "Кадровые реквизиты приказа" })).getByLabelText("Номер приказа *")).toHaveValue("77");
    expect(document.querySelector(".trip-detail-status")).toHaveTextContent("Утверждено");
  });

  it("does not show HR registration without the server permission", async () => {
    setup({ ...request, stage: "approved", status: "approved", hasOrderPdf: true,
      orderNumber: "009-WS", allowedActions: ["revise_order"] });
    fireEvent.click(screen.getByRole("button", { name: /Выполненные/ }));
    fireEvent.click(await screen.findByRole("button", { name: /TR-TEST/ }));
    expect(screen.queryByText("Редактировать реквизиты приказа")).not.toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Кадровые реквизиты приказа" })).not.toBeInTheDocument();
  });

  it("keeps a legacy invalid date from crashing the whole queue", () => {
    setup({ ...request, startDate: "" });
    expect(card()).toHaveTextContent("Самарканд");
    expect(card()).toHaveTextContent("Invalid Date");
  });

  it("requests a separate correction of a legacy approved order with a required reason", async () => {
    const trip: TripRequest = { ...request, stage: "approved", status: "approved", stageLabel: "Утверждено",
      statusLabel: "Утверждено", hasOrderPdf: true, orderNumber: "010-WS", allowedActions: ["revise_order"] };
    const { onAction } = setup(trip);
    fireEvent.click(screen.getByRole("button", { name: /Выполненные/ }));
    fireEvent.click(await screen.findByRole("button", { name: /TR-TEST/ }));
    expect(screen.getByRole("region", { name: "Переоформление приказа" })).toHaveTextContent("Статус поездки и календарь сохраняются");
    fireEvent.click(screen.getByRole("button", { name: "Запросить переоформление приказа" }));
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Подтвердить решение" })).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: "Причина решения" }), { target: { value: "Исправить приказ" } });
    fireEvent.click(screen.getByRole("button", { name: "Подтвердить решение" }));
    await waitFor(() => expect(onAction).toHaveBeenCalledWith(trip, "revise_order", "Исправить приказ"));
  });

  it("shows pending HR corrections in work and keeps fields after server refusal", async () => {
    const trip: TripRequest = { ...request, stage: "approved", status: "approved", stageLabel: "Утверждено",
      statusLabel: "Утверждено", hasOrderPdf: true, orderNumber: "010-WS", orderRevisionStage: "hr",
      allowedActions: ["complete_revision", "cancel_revision"] };
    const { onAction } = setup(trip);
    fireEvent.click(card().querySelector(".approval-card-open")!);
    expect(screen.getByRole("button", { name: "Открыть новую резолюцию председателя" })).toBeInTheDocument();
    expect(screen.getByLabelText("Номер приказа *")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Номер приказа *"), { target: { value: "77" } });
    fireEvent.change(screen.getByLabelText("Цель поездки в приказе"), { target: { value: "Новая цель" } });
    fireEvent.change(screen.getByLabelText("Дата приказа (необязательно)"), { target: { value: "2026-11-09" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить новую версию" }));
    await waitFor(() => expect(onAction).toHaveBeenCalledWith(trip, "complete_revision", undefined, undefined, {
      orderNumber: "77", orderSeries: "а/ф", orderPurpose: "Новая цель", orderDate: "2026-11-09",
    }));
    expect(screen.getByLabelText("Номер приказа *")).toHaveValue("77");
    expect(screen.getByLabelText("Цель поездки в приказе")).toHaveValue("Новая цель");
    expect(screen.getByRole("button", { name: "Сохранить новую версию" })).toBeEnabled();
  });

  it("lets the appointed chair issue a new resolution without showing an HR form", async () => {
    const trip: TripRequest = { ...request, stage: "approved", status: "approved", stageLabel: "Утверждено",
      statusLabel: "Утверждено", orderRevisionStage: "chair", allowedActions: ["approve_revision"] };
    const { onAction } = setup(trip);
    fireEvent.click(card().querySelector(".approval-card-open")!);
    expect(screen.queryByRole("form", { name: "Новая версия приказа" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Поставить новую резолюцию и передать кадровику" }));
    await waitFor(() => expect(onAction).toHaveBeenCalledWith(trip, "approve_revision", undefined));
  });

  it("downloads an archived order by its own revision ID", async () => {
    const trip: TripRequest = { ...request, stage: "approved", status: "approved", stageLabel: "Утверждено",
      statusLabel: "Утверждено", allowedActions: [], documentVersions: [{ id: "previous-order", kind: "order",
        number: "010-WS", series: "", issued: "2026-11-09", createdAt: "2026-11-18T10:00:00Z" }] };
    const onDownloadDocument = vi.fn(async () => new Blob([], { type: "application/pdf" }));
    installSpatialGeometry();
    render(<FluentProvider theme={webLightTheme}><TripApprovalsView requests={[trip]} people={people}
      currentUser={people[0]!} onCreate={vi.fn()} onUpdate={vi.fn()} onAction={vi.fn()}
      onDownloadDocument={onDownloadDocument} /></FluentProvider>);
    fireEvent.click(screen.getByRole("button", { name: /Выполненные/ }));
    fireEvent.click(await screen.findByRole("button", { name: /TR-TEST/ }));
    fireEvent.click(screen.getByText("История документов (1)"));
    vi.stubGlobal("URL", { createObjectURL: vi.fn(() => "blob:archive"), revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: /Приказ № 010-WS/ }));
    await waitFor(() => expect(onDownloadDocument).toHaveBeenCalledExactlyOnceWith(
      trip.id, "archived", undefined, undefined, "previous-order",
    ));
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:archive"), { timeout: 1500 });
  });

  it("uses the route as a short list title and keeps the full purpose in search and details", () => {
    const purpose = request.purpose.repeat(7);
    setup({ ...request, purpose });
    expect(card()).toHaveTextContent(request.destination);
    expect(card()).not.toHaveTextContent(purpose);
    fireEvent.click(screen.getByRole("button", { name: "Список" }));
    const list = screen.getByLabelText("Список поездок");
    expect(list).toHaveTextContent(request.destination);
    expect(list).not.toHaveTextContent(purpose);
    fireEvent.change(screen.getByRole("textbox", { name: "Поиск поездок" }), { target: { value: "региональной командой" } });
    fireEvent.click(within(list).getByRole("button", { name: /Самарканд/ }));
    expect(screen.getByRole("dialog")).toHaveTextContent(purpose);
  });
  it("shows a compact participant roster on the board and in the list", () => {
    const participants = people.slice(0, 4);
    const participantIds = [...participants.map(({ id }) => id), "unavailable-employee"];
    const participantNames = [...participants.map(({ name }) => name), "Сотрудник"];
    const rosterName = `Участники (5): ${participantNames.join(", ")}`;
    setup({ ...request, employeeIds: participantIds });

    const openTrip = within(card() as HTMLElement).getByRole("button", { name: /Открыть поездку/ });
    expect(openTrip).toHaveAccessibleDescription(rosterName);
    const boardRoster = within(openTrip).getByRole("img", { name: rosterName });
    expect(boardRoster.querySelectorAll(".trip-participant-avatar")).toHaveLength(4);
    expect(within(boardRoster).getByText("+1")).toHaveAttribute("title", "Сотрудник");

    fireEvent.click(screen.getByRole("button", { name: "Список" }));
    const list = screen.getByLabelText("Список поездок");
    const listRoster = within(list).getByRole("img", { name: rosterName });
    expect(listRoster.querySelectorAll(".trip-participant-avatar")).toHaveLength(4);
    expect(within(listRoster).getByText("+1")).toBeInTheDocument();
    fireEvent.click(within(list).getByRole("button", { name: /Самарканд/ }));
    expect(screen.getByRole("dialog")).toHaveTextContent(participants[3]!.name);
  });
  it("opens a chairman resolution as PDF even when the source was a signed DOCX", async () => {
    const trip = { ...request, workflowVersion: 3, hrProcessingRequired: true, hasResolution: true,
      stage: "hr" as const, originalSignatureConfirmed: true, hasSignedBrief: true,
      briefAttachmentName: "signed-original.docx", briefAttachmentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
    installSpatialGeometry();
    const onDownloadDocument = vi.fn(async () => new Blob([], { type: "application/pdf" }));
    render(<FluentProvider theme={webLightTheme}><TripApprovalsView
      requests={[trip]} people={people} currentUser={people[0]!}
      onCreate={vi.fn()} onUpdate={vi.fn()} onAction={vi.fn()} onDownloadDocument={onDownloadDocument}
    /></FluentProvider>);
    fireEvent.click(card().querySelector(".approval-card-open")!);
    fireEvent.click(screen.getByRole("button", { name: "Билдирги с резолюцией председателя" }));
    expect(await screen.findByText("bildirgi.pdf")).toBeInTheDocument();
    expect(screen.getByText("Скачать оригинал")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Показать файл"));
    await waitFor(() => expect(onDownloadDocument).toHaveBeenCalledExactlyOnceWith(
      trip.id, "brief", expect.any(AbortSignal), true,
    ));
  });
  it("keeps the chair handoff in progress and presents the new HR route", async () => {
    const trip = { ...request, workflowVersion: 3, hrProcessingRequired: true };
    const onAction = vi.fn(async () => ({ ...trip, stage: "hr" as const, hasResolution: true }));
    setup(trip, onAction);
    fireEvent.click(card().querySelector(".approval-card-open")!);
    expect(within(screen.getByLabelText("Маршрут согласования")).getByText("Кадровая служба")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Поставить резолюцию и передать кадровику" }));
    await waitFor(() => expect(onAction).toHaveBeenCalledExactlyOnceWith(trip, "approve", undefined));
    expect(screen.getByRole("button", { name: /В работе/ })).toHaveAttribute("aria-pressed", "true");
  });
  it("keeps HR fields after refusal and completes only with the entered number, series and purpose", async () => {
    const trip = { ...request, workflowVersion: 3, hrProcessingRequired: true, hasResolution: true,
      stage: "hr" as const, allowedActions: ["complete" as const] };
    const onAction = vi.fn(async () => undefined as TripRequest | undefined);
    setup(trip, onAction);
    fireEvent.click(card().querySelector(".approval-card-open")!);
    fireEvent.click(screen.getByRole("button", { name: "Оформлено" }));
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Укажите номер и серию");
    fireEvent.change(screen.getByLabelText("Номер приказа *"), { target: { value: "29" } });
    fireEvent.change(screen.getByLabelText("Серия приказа *"), { target: { value: "а/ф" } });
    fireEvent.change(screen.getByLabelText("Цель поездки в приказе"), { target: { value: "Уточнённая цель приказа" } });
    fireEvent.click(screen.getByRole("button", { name: "Оформлено" }));
    await waitFor(() => expect(onAction).toHaveBeenCalledExactlyOnceWith(trip, "complete", undefined, undefined,
      { orderNumber: "29", orderSeries: "а/ф", orderPurpose: "Уточнённая цель приказа" }));
    expect(screen.getByLabelText("Номер приказа *")).toHaveValue("29");
    expect(screen.getByLabelText("Цель поездки в приказе")).toHaveValue("Уточнённая цель приказа");
    expect(screen.getByRole("button", { name: "Оформлено" })).toBeEnabled();
    expect(trip.briefText).toBeUndefined();
  });
  it("opens the HR form on a completion drop without submitting blank order data", async () => {
    const trip = { ...request, hrProcessingRequired: true, hasResolution: true, stage: "hr" as const,
      allowedActions: ["complete" as const] };
    const { onAction } = setup(trip);
    fireEvent.click(screen.getByRole("button", { name: /Оформлено: TR-TEST/ }));
    expect(screen.getByRole("form", { name: "Кадровое оформление приказа" })).toBeInTheDocument();
    expect(onAction).not.toHaveBeenCalled();
  });
  it("replaces the summary strip with status filters in the navigation row", () => {
    setup();
    expect(document.querySelector(".trip-overview")).toBeNull();
    const filters = screen.getByRole("group", { name: "Фильтр поездок" });
    for (const label of ["Все", "Нужно моё решение", "В работе", "На доработке", "Утверждено", "Завершённые"]) {
      expect(within(filters).getByRole("button", { name: new RegExp(label) })).toBeInTheDocument();
    }
    const actionable = within(filters).getByRole("button", { name: /Нужно моё решение/ });
    fireEvent.click(actionable);
    expect(actionable).toHaveAttribute("aria-pressed", "true");
  });

  it("separates completed and cancelled archives while keeping order revisions in work", async () => {
    const completed = { ...request, id: "done", number: "TR-DONE", status: "approved" as const, stage: "approved" as const, allowedActions: [] };
    const cancelled = { ...request, id: "cancelled", number: "TR-CANCEL", status: "annulled" as const, stage: "rejected" as const, allowedActions: [] };
    const revision = { ...completed, id: "revision", number: "TR-REV", orderRevisionStage: "chair" as const };
    render(<FluentProvider theme={webLightTheme}><TripApprovalsView requests={[completed, cancelled, revision]} people={people} currentUser={people[0]!} onCreate={vi.fn()} onUpdate={vi.fn()} onAction={vi.fn()} /></FluentProvider>);
    expect(screen.getByLabelText("Стадии поездок")).toHaveTextContent("TR-REV");
    expect(within(column("approved")).getByText("Переоформление приказа")).toBeInTheDocument();
    expect(screen.getByLabelText("Стадии поездок")).not.toHaveTextContent("TR-DONE");
    expect(screen.getByLabelText("Стадии поездок")).not.toHaveTextContent("TR-CANCEL");
    fireEvent.click(screen.getByRole("button", { name: /Выполненные/ }));
    expect(screen.queryByLabelText("Стадии поездок")).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /TR-DONE/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /TR-CANCEL/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Отменённые/ }));
    expect(await screen.findByRole("button", { name: /TR-CANCEL/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /В работе/ }));
    expect(screen.getByLabelText("Стадии поездок")).toHaveTextContent("TR-REV");
  });

  it("shows pending and failed archive counts without inventing zero", async () => {
    let rejectCounts!: (error: Error) => void;
    vi.spyOn(workspaceApi, "loadTripArchiveCounts").mockImplementation(() => new Promise((_resolve, reject) => { rejectCounts = reject; }));
    render(<FluentProvider theme={webLightTheme}><TripApprovalsView token="test-token" requests={[]} people={people} currentUser={people[0]!} onCreate={vi.fn()} onUpdate={vi.fn()} onAction={vi.fn()} /></FluentProvider>);
    expect(screen.getByRole("button", { name: /Выполненные/ })).toHaveTextContent("…");
    expect(screen.getByRole("button", { name: /Завершённые/ })).toHaveTextContent("…");
    await waitFor(() => expect(rejectCounts).toBeDefined());
    rejectCounts(new Error("offline"));
    await waitFor(() => expect(screen.getByRole("button", { name: /Отменённые/ })).toHaveTextContent("—"));
    expect(screen.getByRole("button", { name: /Выполненные/ })).toHaveTextContent("—");
    expect(screen.getByRole("button", { name: /Завершённые/ })).toHaveTextContent("—");
  });

  it("shows a failed deep-link dialog and retries until the trip opens", async () => {
    let rejectFirst!: (reason: Error) => void;
    const archived = { ...request, status: "approved" as const, stage: "approved" as const, allowedActions: [] };
    const detail = vi.spyOn(workspaceApi, "loadTripRequestDetail").mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectFirst = reject; })).mockResolvedValueOnce(archived);
    const onClose = vi.fn();
    render(<FluentProvider theme={webLightTheme}><TripApprovalsView token="test-token" dialogOnly onDialogClose={onClose} focusRequestId={request.id} requests={[]} people={people} currentUser={people[0]!} onCreate={vi.fn()} onUpdate={vi.fn()} onAction={vi.fn()} /></FluentProvider>);
    expect(screen.getByRole("status")).toHaveTextContent("Загружаем карточку");
    rejectFirst(new Error("403"));
    expect(await screen.findByRole("dialog", { name: /Запрос недоступен/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Обновить данные" }));
    expect(await screen.findByRole("dialog", { name: archived.destination })).toBeInTheDocument();
    expect(detail).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Закрыть карточку поездки" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });
  it("aborts pending deep-link detail after closing the status dialog", async () => {
    let resolve!: (value: TripRequest) => void;
    const detail = vi.spyOn(workspaceApi, "loadTripRequestDetail").mockImplementation(() => new Promise(done => { resolve = done; }));
    const onClose = vi.fn();
    render(<FluentProvider theme={webLightTheme}><TripApprovalsView token="test-token" dialogOnly onDialogClose={onClose} focusRequestId={request.id} requests={[]} people={people} currentUser={people[0]!} onCreate={vi.fn()} onUpdate={vi.fn()} onAction={vi.fn()} /></FluentProvider>);
    const signal = detail.mock.calls[0]![2]!;
    fireEvent.click(screen.getByRole("button", { name: "Закрыть" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(signal.aborted).toBe(true);
    resolve(request);
    await Promise.resolve();
    expect(screen.queryByRole("dialog", { name: request.destination })).not.toBeInTheDocument();
  });

  it("loads a terminal deep link even when active requests omit it", async () => {
    const archived = { ...request, status: "approved" as const, stage: "approved" as const, allowedActions: [] };
    const detail = vi.spyOn(workspaceApi, "loadTripRequestDetail").mockResolvedValue(archived);
    vi.spyOn(workspaceApi, "loadTripArchiveCounts").mockResolvedValue({ completed: 1, cancelled: 0 });
    render(<FluentProvider theme={webLightTheme}><TripApprovalsView token="test-token" focusRequestId={archived.id} requests={[]} people={people} currentUser={people[0]!} onCreate={vi.fn()} onUpdate={vi.fn()} onAction={vi.fn()} /></FluentProvider>);
    expect(await screen.findByRole("dialog")).toHaveTextContent(archived.destination);
    expect(detail).toHaveBeenCalledWith("test-token", archived.id, expect.any(AbortSignal));
  });

  it("loads narrow map entries on demand and reloads after closing", async () => {
    const map = vi.spyOn(workspaceApi, "loadTripMapEntries").mockResolvedValue([request]);
    vi.spyOn(workspaceApi, "loadTripArchiveCounts").mockResolvedValue({ completed: 0, cancelled: 0 });
    render(<FluentProvider theme={webLightTheme}><TripApprovalsView token="test-token" requests={[]} people={people} currentUser={people[0]!} onCreate={vi.fn()} onUpdate={vi.fn()} onAction={vi.fn()} /></FluentProvider>);
    expect(map).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Интерактивная карта поездок" }));
    expect(await screen.findByTestId("trip-map")).toHaveTextContent("Доступно поездок: 1");
    fireEvent.click(screen.getByRole("button", { name: "К поездкам" }));
    fireEvent.click(screen.getByRole("button", { name: "Интерактивная карта поездок" }));
    await waitFor(() => expect(map).toHaveBeenCalledTimes(2));
  });

  it("aborts a pending map request when leaving the screen", async () => {
    let resolveMap!: (entries: readonly TripRequest[]) => void;
    const map = vi.spyOn(workspaceApi, "loadTripMapEntries").mockImplementation(() => new Promise(resolve => { resolveMap = resolve; }));
    vi.spyOn(workspaceApi, "loadTripArchiveCounts").mockResolvedValue({ completed: 0, cancelled: 0 });
    const view = render(<FluentProvider theme={webLightTheme}><TripApprovalsView token="test-token" requests={[]} people={people} currentUser={people[0]!} onCreate={vi.fn()} onUpdate={vi.fn()} onAction={vi.fn()} /></FluentProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Интерактивная карта поездок" }));
    await waitFor(() => expect(map).toHaveBeenCalledOnce());
    const signal = map.mock.calls[0]![1]!;
    view.unmount();
    expect(signal.aborted).toBe(true);
    resolveMap([request]);
  });

  it("presents empty-board guidance as one readable status with a decorative icon", () => {
    render(<FluentProvider theme={webLightTheme}><TripApprovalsView
      requests={[]} people={people} currentUser={people[0]!}
      onCreate={vi.fn()} onUpdate={vi.fn()} onAction={vi.fn()} /></FluentProvider>);
    const status = screen.getByText(/^Поездок пока нет/).closest(".workspace-notice")!;
    expect(status).toHaveAttribute("role", "status");
    expect(status).toHaveTextContent("Поездок пока нет. Создайте первую командировку");
    expect(status.querySelector(":scope > svg")).toHaveAttribute("aria-hidden", "true");
    expect(status.querySelector(".workspace-notice-content")).toHaveTextContent("в колонке «Запуск»");
  });
  it("opens the map from the header and returns to trips", async () => {
    setup();
    const toggle = screen.getByRole("button", { name: "Интерактивная карта поездок" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(toggle);
    expect(await screen.findByTestId("trip-map")).toHaveTextContent("Доступно поездок: 1");
    expect(screen.queryByRole("heading", { name: "Согласование поездок" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Новая командировка" })).not.toBeInTheDocument();
    expect(screen.getByTestId("trip-map").closest(".trips-view")).toHaveClass("trip-map-mode");
    fireEvent.click(screen.getByRole("button", { name: "К поездкам" }));
    expect(screen.queryByTestId("trip-map")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Интерактивная карта поездок" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("heading", { name: "Согласование поездок" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Интерактивная карта поездок" })).toHaveFocus();
  });

  it("confirms soft deletion of an editable request before calling the API", async () => {
    installSpatialGeometry();
    const draft: TripRequest = {
      ...request, stage: "launch", stageLabel: "Запуск", status: "draft",
      statusLabel: "Черновик", canEdit: true, canDelete: true, allowedActions: ["submit"],
    };
    const onDelete = vi.fn(async () => undefined);
    render(<FluentProvider theme={webLightTheme}><TripApprovalsView
      requests={[draft]} people={people} currentUser={people[0]!}
      onCreate={vi.fn()} onUpdate={vi.fn()} onAction={vi.fn()} onDelete={onDelete}
    /></FluentProvider>);
    fireEvent.click(card().querySelector(".approval-card-open")!);
    fireEvent.click(screen.getByRole("button", { name: "Удалить заявку" }));
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Удалить заявку" }));
    fireEvent.click(screen.getByRole("button", { name: "Да, удалить" }));
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith(draft));
  });

  it("asks for a reason before withdrawing a sent request", async () => {
    installSpatialGeometry();
    const sent: TripRequest = {
      ...request, stage: "deputy_approval", stageLabel: "Согласование первого заместителя",
      workflowVersion: 3, allowedActions: ["withdraw"],
    };
    const onAction = vi.fn(async () => ({
      ...sent, stage: "launch" as const, status: "needs_revision" as const,
      allowedActions: ["resubmit" as const],
    }));
    render(<FluentProvider theme={webLightTheme}><TripApprovalsView
      requests={[sent]} people={people} currentUser={people[0]!}
      onCreate={vi.fn()} onUpdate={vi.fn()} onAction={onAction}
    /></FluentProvider>);
    fireEvent.click(card().querySelector(".approval-card-open")!);
    fireEvent.click(screen.getByRole("button", { name: "Отозвать заявку" }));
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("textbox", { name: "Причина решения" }), {
      target: { value: "Нужно исправить даты" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Подтвердить решение" }));
    await waitFor(() => expect(onAction).toHaveBeenCalledWith(sent, "withdraw", "Нужно исправить даты"));
  });

  it("preserves the agreed trip participants and creates only after saving the actual form", async () => {
    const onCreate = vi.fn(async () => undefined);
    render(<FluentProvider theme={webLightTheme}><TripApprovalsView
      requests={[]} people={people} currentUser={people[0]!}
      onCreate={onCreate} onUpdate={vi.fn()} onAction={vi.fn()}
      assistantDraft={{ kind: "trip", ready: true, fields: {
        purpose: "Yuridik klinika ishtirokchilari hududda sayyor qabul o'tkazadi", destination: "Навои", startDate: "2030-10-01", endDate: "2030-10-02",
        employees: `${people[1]!.name}\n${people[2]!.name}`,
      } }} /></FluentProvider>);
    expect(onCreate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(onCreate).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("textbox", { name: "Источник покрытия расходов" }), { target: { value: "KAS loyihasi mablagʻlari" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({
      purpose: "Yuridik klinika ishtirokchilari hududda sayyor qabul o'tkazadi", destination: "Навои", employeeIds: [people[1]!.id, people[2]!.id],
      startDate: "2030-10-01", endDate: "2030-10-02",
      briefFormat: "generated", briefText: "", expenseSource: "KAS loyihasi mablagʻlari",
    })));
  });
  it("shows a fictional brief example without inserting it into the trip form", () => {
    const onCreate = vi.fn();
    render(<FluentProvider theme={webLightTheme}><TripApprovalsView
      requests={[]} people={people} currentUser={people[0]!}
      onCreate={onCreate} onUpdate={vi.fn()} onAction={vi.fn()} /></FluentProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Новая командировка" }));
    const purpose = screen.getByRole("textbox", { name: "Основание и мероприятие" });
    fireEvent.change(purpose, { target: { value: "Собственное основание поездки" } });
    fireEvent.click(screen.getByText("Посмотреть пример билдирги"));
    expect(screen.getByRole("region", { name: "Пример билдирги на поездку" })).toHaveTextContent("Samarqand");
    expect(screen.getByRole("region", { name: "Пример билдирги на поездку" })).toHaveTextContent("Сафар харажатларини қоплаш манбаи");
    expect(purpose).toHaveValue("Собственное основание поездки");
    expect(onCreate).not.toHaveBeenCalled();
  });
  it("opens an unsent prefilled trip when the assistant prepared it", () => {
    const onCreate = vi.fn();
    render(<FluentProvider theme={webLightTheme}><TripApprovalsView
      requests={[]} people={people} currentUser={people[0]!}
      onCreate={onCreate} onUpdate={vi.fn()} onAction={vi.fn()}
      assistantDraft={{ kind: "trip", ready: true, fields: {
        purpose: "Встреча в регионе", destination: "Навои",
        startDate: "2030-10-01", endDate: "2030-10-02",
      } }}
    /></FluentProvider>);
    expect(screen.getByRole("textbox", { name: "Основание и мероприятие" })).toHaveValue("Встреча в регионе");
    expect(screen.getByRole("combobox", { name: "Куда едем" })).toHaveValue("Навои");
    expect(onCreate).not.toHaveBeenCalled();
  });
  it("generates a structured brief and opens its PDF for review after saving", async () => {
    const saved = { ...request, id: "new-trip", stage: "launch" as const, status: "draft" as const,
      workflowVersion: 3, briefText: "Safar rejalashtirilgan.", briefFormat: "generated" as const, canEdit: true,
      allowedActions: ["submit"] as TripRequest["allowedActions"] };
    const onCreate = vi.fn(async () => saved);
    const onDownloadDocument = vi.fn(async () => new Blob(["pdf"], { type: "application/pdf" }));
    render(<FluentProvider theme={webLightTheme}><TripApprovalsView
      requests={[saved]} people={people} currentUser={people[0]!}
      onCreate={onCreate} onUpdate={vi.fn()} onAction={vi.fn()}
      onDownloadDocument={onDownloadDocument} /></FluentProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Новая командировка" }));
    expect(screen.getByRole("textbox", { name: "Основание и мероприятие" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Источник покрытия расходов" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Загрузить билдирги")).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Куда едем" }), { target: { value: "Термиз" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Основание и мероприятие" }), { target: { value: "Yuridik klinika ishtirokchilari sayyor qabul o'tkazadi" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Источник покрытия расходов" }), { target: { value: "KAS loyihasi mablagʻlari" } });
    expect(screen.getByText(/Сафарнинг мақсади: Юридик клиника/)).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(screen.getByText("bildirgi-preview.pdf")).toBeInTheDocument());
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ briefFormat: "generated", briefText: "" }));
    fireEvent.click(screen.getByText("Показать файл"));
    await waitFor(() => expect(onDownloadDocument).toHaveBeenCalledWith("new-trip", "brief-preview", expect.any(AbortSignal)));
    expect(screen.getByRole("button", { name: "Изменить" })).toBeInTheDocument();
  });
  it("opens the draft brief editor from the PDF viewer and regenerates the preview after saving", async () => {
    installSpatialGeometry();
    const draft: TripRequest = { ...request, stage: "launch", stageLabel: "Запуск", status: "draft",
      statusLabel: "Черновик", workflowVersion: 3, canEdit: true, allowedActions: ["submit"],
      briefFormat: "generated", briefText: "2026-yil oktabr oyida Qashqadaryo hududiga xizmat safari rejalashtirilgan. Hamkor tashkilot vakillari bilan loyiha natijalarini muhokama qilish va keyingi ishlarni kelishish uchun xizmat safariga ruxsat berishingizni soʻrayman. Safar xarajatlari loyiha mablagʻlaridan qoplanadi." };
    const onUpdate = vi.fn(async (_old: TripRequest, payload: TripRequestInput) => ({ ...draft, ...payload, updatedAt: "2026-10-20T09:00:00Z" }));
    render(<FluentProvider theme={webLightTheme}><TripApprovalsView requests={[draft]} people={people}
      currentUser={people[0]!} onCreate={vi.fn()} onUpdate={onUpdate} onAction={vi.fn()}
      onDownloadDocument={vi.fn(async () => new Blob(["pdf"], { type: "application/pdf" }))} /></FluentProvider>);
    fireEvent.click(card().querySelector(".approval-card-open")!);
    fireEvent.click(screen.getByRole("button", { name: "Предпросмотр билдирги PDF" }));
    fireEvent.click(await screen.findByRole("button", { name: "Редактировать билдирги" }));
    expect(screen.getByRole("heading", { name: "Редактор билдирги" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Размер текста билдирги" }), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить и проверить PDF" }));
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith(draft, expect.objectContaining({
      briefFormat: "edited", briefFontSize: 12,
    })));
    expect(await screen.findByText("bildirgi-preview.pdf")).toBeInTheDocument();
  });
  it("lets the requester edit the generated preview, restore it, and save reviewed text", async () => {
    const onCreate = vi.fn(async () => ({ ...request, id: "edited-trip", stage: "launch" as const,
      status: "draft" as const, workflowVersion: 3, briefFormat: "edited" as const,
      canEdit: true, allowedActions: ["submit" as const] }));
    render(<FluentProvider theme={webLightTheme}><TripApprovalsView
      requests={[]} people={people} currentUser={people[0]!}
      onCreate={onCreate} onUpdate={vi.fn()} onAction={vi.fn()}
    /></FluentProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Новая командировка" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Куда едем" }), { target: { value: "Термиз" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Основание и мероприятие" }), { target: { value: "Yuridik klinika ishtirokchilari sayyor qabul o'tkazadi" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Источник покрытия расходов" }), { target: { value: "KAS loyihasi mablagʻlari" } });
    fireEvent.click(screen.getByRole("button", { name: "Редактировать текст" }));
    const editor = screen.getByRole("textbox", { name: "Редактируемый текст билдирги" });
    expect((editor as HTMLTextAreaElement).value).toContain("Сафарнинг мақсади:");
    fireEvent.change(editor, { target: { value: "test" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(screen.getAllByText(/Проверьте текст билдирги/u).length).toBeGreaterThan(0);
    expect(onCreate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Вернуть автотекст" }));
    expect(screen.queryByRole("textbox", { name: "Редактируемый текст билдирги" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Редактировать текст" }));
    const reviewed = (screen.getByRole("textbox", { name: "Редактируемый текст билдирги" }) as HTMLTextAreaElement).value
      .replace("Сафарнинг мақсади:", "Сафар мақсади:");
    expect(reviewed).toContain("Сафар мақсади:");
    expect(reviewed).not.toContain("Сафарнинг мақсади:");
    fireEvent.change(screen.getByRole("textbox", { name: "Редактируемый текст билдирги" }), { target: { value: reviewed } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({
      briefFormat: "edited", briefText: reviewed,
    })));
  });
  it("keeps selected employees while searching and previews the trip without sending it", async () => {
    const { onCreate } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Новая командировка" }));
    fireEvent.change(screen.getByLabelText("Куда едем"), { target: { value: "Самарканд" } });
    fireEvent.change(screen.getByLabelText("Найти участника поездки"), { target: { value: "нет совпадений" } });
    expect(screen.getByText(/Сотрудники не найдены/)).toBeInTheDocument();
    expect(within(screen.getByLabelText("Сводка карточки")).getByText(people[0]!.name, { selector: "li" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Найти участника поездки"), { target: { value: "" } });
    expect(screen.getByRole("checkbox", { name: new RegExp(people[0]!.name) })).toBeChecked();
    expect(onCreate).not.toHaveBeenCalled();
  });
  it("keeps the full composer surface mounted while its exit animation finishes", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Новая командировка" }));
    fireEvent.click(screen.getByRole("button", { name: "Закрыть форму создания" }));
    const exitingSurface = document.querySelector(".fui-DialogSurface");
    expect(exitingSurface === null || exitingSurface.classList.contains("record-composer-dialog")).toBe(true);
  });
  it("starts on the coloured board and filters the same cards in list view", async () => {
    setup();
    expect(screen.getByLabelText("Стадии поездок")).toBeInTheDocument();
    expect(column("manager_approval")).toHaveStyle({ "--approval-stage-color": "#849fd0" });
    expect(within(column("manager_approval") as HTMLElement).getByLabelText("1 поездок на этапе «Утверждение председателем»")).toHaveTextContent("1");
    fireEvent.change(screen.getByLabelText("Поиск поездок"), { target: { value: "нет совпадений" } });
    expect(document.querySelectorAll(".trip-board-card")).toHaveLength(0);
    expect(within(column("manager_approval") as HTMLElement).getByLabelText("0 поездок на этапе «Утверждение председателем»")).toHaveTextContent("0");
    fireEvent.change(screen.getByLabelText("Поиск поездок"), { target: { value: "самарканд" } });
    fireEvent.click(screen.getByRole("button", { name: "Список" }));
    expect(screen.getByLabelText("Список поездок").children).toHaveLength(1);
  });
  it("shows a legacy HR-stage request next to the chair with its current route and list entry", () => {
    setup({ ...request, stage: "hr", stageLabel: "Кадровая служба" });
    expect(column("manager_approval").nextElementSibling).toBe(column("hr"));
    expect(within(column("hr")).getByLabelText("1 поездок на этапе «Кадровая служба»")).toHaveTextContent("1");
    expect(column("hr").querySelector(".trip-board-card")).not.toBeNull();
    expect(screen.queryByText(/кадровом этапе доступна во вкладке/)).not.toBeInTheDocument();
    fireEvent.click(card().querySelector(".approval-card-open")!);
    expect(within(screen.getByLabelText("Маршрут согласования")).getByText("Кадровая служба"))
      .toHaveAttribute("aria-current", "step");
    fireEvent.click(screen.getByRole("button", { name: "Закрыть карточку поездки" }));
    fireEvent.click(screen.getByRole("button", { name: "Список" }));
    expect(screen.getByLabelText("Список поездок")).toHaveTextContent(request.destination);
  });
  it("hands a legacy trip from the chair to HR using the protected approval action", async () => {
    const { onAction } = setup();
    await drop("hr");
    await waitFor(() => expect(onAction).toHaveBeenCalledExactlyOnceWith(request, "approve", undefined));
    expect(column("manager_approval").querySelector(".trip-board-card")).not.toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("Не удалось изменить стадию");
  });
  it("completes a legacy trip through HR only after the server confirms approval", async () => {
    const legacy = { ...request, workflowVersion: 1, stage: "hr" as const, stageLabel: "Кадровая служба" };
    const approved = { ...legacy, stage: "approved" as const, stageLabel: "Утверждено",
      status: "approved" as const, statusLabel: "Утверждено", allowedActions: [] };
    const onAction = vi.fn(async () => approved);
    const { rerender } = render(<FluentProvider theme={webLightTheme}><TripApprovalsView
      requests={[legacy]} people={people} currentUser={people[0]!}
      onCreate={vi.fn()} onUpdate={vi.fn()} onAction={onAction}
    /></FluentProvider>);
    installSpatialGeometry();
    fireEvent.click(screen.getByRole("button", { name: /Согласовать: TR-TEST/ }));
    await waitFor(() => expect(onAction).toHaveBeenCalledExactlyOnceWith(legacy, "approve", undefined));
    rerender(<FluentProvider theme={webLightTheme}><TripApprovalsView
      requests={[approved]} people={people} currentUser={people[0]!}
      onCreate={vi.fn()} onUpdate={vi.fn()} onAction={onAction}
    /></FluentProvider>);
    expect(column("hr").querySelector(".trip-board-card")).toBeNull();
    expect(column("approved")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Завершённые/ }));
    expect(await screen.findByRole("button", { name: /TR-TEST/ })).toBeInTheDocument();
  });
  it("does not allow an HR decision absent from the server permissions", async () => {
    const { onAction } = setup({ ...request, stage: "hr", allowedActions: [] });
    expect(column("approved")).toBeNull();
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.click(card().querySelector(".approval-card-open")!);
    expect(screen.queryByRole("button", { name: "Согласовать" })).not.toBeInTheDocument();
  });
  it.each([2, 3])("routes a version-%i trip directly to approved without an HR step in its detail route", async (workflowVersion) => {
    const modern = { ...request, workflowVersion, hasSignedBrief: true, hasEmployeeSignature: true };
    const { onAction } = setup(modern);
    expect(column("hr").querySelector(".trip-board-card")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Согласовать: TR-TEST/ }));
    await waitFor(() => expect(onAction).toHaveBeenCalledExactlyOnceWith(modern, "approve", undefined));
    expect(column("manager_approval").querySelector(".trip-board-card")).not.toBeNull();
    fireEvent.click(card().querySelector(".approval-card-open")!);
    expect(within(screen.getByLabelText("Маршрут согласования")).queryByText("Кадровая служба")).not.toBeInTheDocument();
  });
  it("opens the order preview inside the shared viewer", async () => {
    const modern = { ...request, workflowVersion: 3, hasSignedBrief: true };
    const onDownloadDocument = vi.fn(async () => new Blob(["pdf"], { type: "application/pdf" }));
    installSpatialGeometry();
    render(<FluentProvider theme={webLightTheme}><TripApprovalsView
      requests={[modern]} people={people} currentUser={people[0]!}
      onCreate={vi.fn()} onUpdate={vi.fn()} onAction={vi.fn()}
      onDownloadDocument={onDownloadDocument}
    /></FluentProvider>);
    fireEvent.click(card().querySelector(".approval-card-open")!);
    fireEvent.click(screen.getByRole("button", { name: "Предпросмотр приказа" }));
    expect(await screen.findByText("prikaz-preview.pdf")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Показать файл"));
    await waitFor(() => expect(onDownloadDocument).toHaveBeenCalledWith(modern.id, "order-preview", expect.any(AbortSignal)));
  });
  it("allows a written modern brief without an employee signature", () => {
    const modern = { ...request, workflowVersion: 3, stage: "launch" as const,
      status: "draft" as const, allowedActions: ["submit"] as TripRequest["allowedActions"],
      canEdit: true, briefText: "Тестовая билдирги", hasEmployeeSignature: false };
    setup(modern);
    fireEvent.click(card().querySelector(".approval-card-open")!);
    expect(screen.getByRole("button", { name: "Отправить первому заместителю" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Предпросмотр билдирги PDF" })).toBeInTheDocument();
    expect(screen.queryByTestId("signature-pad")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Прикрепить оригинал/ })).not.toBeInTheDocument();
  });
  it("lets an editable version-two trip send written text without a signature", () => {
    const modern = { ...request, workflowVersion: 2, stage: "launch" as const,
      status: "draft" as const, allowedActions: ["submit"] as TripRequest["allowedActions"],
      canEdit: true, briefText: "Тестовая билдирги", expenseSource: "Проект",
      hasEmployeeSignature: false };
    setup(modern);
    fireEvent.click(card().querySelector(".approval-card-open")!);
    expect(screen.getByRole("button", { name: "Отправить председателю" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Предпросмотр билдирги PDF" })).toBeInTheDocument();
  });
  it("does not silently submit an older attachment-only draft without signed evidence", () => {
    const older = { ...request, workflowVersion: 2, stage: "launch" as const,
      status: "draft" as const, allowedActions: ["submit"] as TripRequest["allowedActions"],
      canEdit: true, briefText: "", briefAttachmentName: "original.pdf",
      hasEmployeeSignature: false, originalSignatureConfirmed: false };
    setup(older);
    fireEvent.click(card().querySelector(".approval-card-open")!);
    expect(screen.getByRole("button", { name: "Отправить председателю" })).toBeDisabled();
    expect(screen.getByText(/Для старых заявок.*прежние требования к подписи/)).toBeInTheDocument();
  });
  it("blocks skipped stages and cards without permission", async () => {
    const { onAction } = setup({ ...request, stage: "launch", status: "draft", allowedActions: [] });
    expect(card()).not.toHaveAttribute("draggable", "true");
    expect(card().querySelector(".spatial-grip")).toBeNull();
    expect(column("approved")).toBeNull();
    expect(onAction).not.toHaveBeenCalled();
  });
  it("lets an administrator move a trip to any stage through the protected move action", async () => {
    const onAction = vi.fn(async () => ({ ...request, stage: "approved" as const }));
    setup({ ...request, allowedActions: [] }, onAction, people[3]!);
    fireEvent.click(card().querySelector(".approval-card-open")!);
    fireEvent.click(screen.getByRole("button", { name: "Утверждено" }));
    await waitFor(() => expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({ id: request.id }),
      "move",
      expect.stringContaining("Утверждено"),
      "approved",
    ));
    expect(document.querySelector(".trip-feedback:not(.error)")).toBeNull();
  });
  it("requires a reason for a return, and cancelling leaves the card untouched", async () => {
    const onAction = vi.fn(async () => ({ ...request, stage: "launch" as const, stageLabel: "Запуск" }));
    setup(request, onAction);
    await drop("launch");
    expect(onAction).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Подтвердить решение" })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-hidden", "true"));
    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Вернуть на доработку" }));
    fireEvent.change(screen.getByLabelText("Причина решения"), { target: { value: "Уточнить даты" } });
    fireEvent.click(screen.getByRole("button", { name: "Подтвердить решение" }));
    await waitFor(() => expect(onAction).toHaveBeenCalledExactlyOnceWith(request, "return", "Уточнить даты"));
  });
  it("requires a reason for rejection too", async () => {
    const { onAction } = setup();
    fireEvent.click(card().querySelector(".approval-card-open")!);
    fireEvent.click(screen.getByRole("button", { name: "Отклонить" }));
    expect(await screen.findByRole("form", { name: "Причина отклонения" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Подтвердить решение" })).toBeDisabled();
    expect(onAction).not.toHaveBeenCalled();
  });
  it("does not send a second action while the first is pending", async () => {
    let finish!: (value: TripRequest | undefined) => void;
    const onAction = vi.fn(() => new Promise<TripRequest | undefined>((resolve) => { finish = resolve; }));
    setup({ ...request, workflowVersion: 2 }, onAction);
    fireEvent.click(screen.getByRole("button", { name: /Согласовать: TR-TEST/ }));
    fireEvent.click(screen.getByRole("button", { name: /Согласовать: TR-TEST/ }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Согласовать: TR-TEST" })).toBeDisabled();
    finish(undefined);
    await screen.findByRole("alert");
  });
  it("validates missing fields and reversed dates without creating a trip", async () => {
    const { onCreate } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Новая командировка" }));
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Укажите место");
    fireEvent.change(screen.getByLabelText("Куда едем"), { target: { value: "Бухара" } });
    fireEvent.change(screen.getByLabelText("Дата начала"), { target: { value: "2026-09-20" } });
    fireEvent.change(screen.getByLabelText("Дата окончания"), { target: { value: "2026-09-18" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Дата окончания не может быть раньше даты начала");
    expect(onCreate).not.toHaveBeenCalled();
  });
  it("opens the chat linked to a trip card", () => {
    const onOpenChat = vi.fn();
    setup(request, undefined, people[0]!, onOpenChat);
    fireEvent.click(screen.getByRole("button", { name: `Открыть чат поездки ${request.number}` }));
    expect(onOpenChat).toHaveBeenCalledWith("trip-chat");
  });
  it("keeps the trip detail and synchronized chat in one modal workspace", () => {
    setup(request, undefined, people[0]!, undefined, (trip) => <aside aria-label={`Чат поездки ${trip.number}`} />);
    fireEvent.click(card().querySelector(".approval-card-open")!);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass("trip-dialog", "context-record-dialog");
    expect(within(dialog).getByLabelText(`Чат поездки ${request.number}`)).toBeInTheDocument();
    expect(dialog.querySelector(".trip-detail > header")).not.toBeNull();
  });
});

it("opens the subsidy certificate, and HR can retry saving the back without losing input", async () => {
  const trip: TripRequest = {
    ...request, stage: "approved", status: "approved", stageLabel: "Утверждено",
    statusLabel: "Утверждено", hasOrderPdf: true, hasTravelCertificate: true,
    canEditTravelCertificate: true, allowedActions: [],
  };
  const emptyMark = { departurePlace: "", arrivalPlace: "", departureDate: null, arrivalDate: null };
  const state = { orderVersion: "qa-order", revision: 0, marks: [emptyMark, emptyMark, emptyMark] };
  const download = vi.fn(async () => new Blob(["pdf"], { type: "application/pdf" }));
  vi.spyOn(workspaceApi, "loadTripArchive").mockResolvedValue({ items: [trip], offset: 0, total: 1 });
  vi.spyOn(workspaceApi, "loadWorkspaceTripCertificate").mockResolvedValue(state);
  const save = vi.spyOn(workspaceApi, "saveWorkspaceTripCertificate")
    .mockRejectedValueOnce(new Error("Сервер временно недоступен"))
    .mockResolvedValue({ ...state, revision: 1 });
  installSpatialGeometry();
  render(<FluentProvider theme={webLightTheme}><TripApprovalsView token="hr-token"
    archiveCounts={{ completed: 1, cancelled: 0 }} requests={[]}
    people={people} currentUser={people[0]!} onCreate={vi.fn()}
    onUpdate={vi.fn()} onAction={vi.fn()} onDownloadDocument={download} /></FluentProvider>);
  fireEvent.click(screen.getByRole("button", { name: /Выполненные/ }));
  fireEvent.click(await screen.findByRole("button", { name: /TR-TEST/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Командировочное удостоверение" }));
  expect(await screen.findByRole("button", { name: "Скачать Word" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Показать файл" }));
  await waitFor(() => expect(download).toHaveBeenCalledWith(trip.id, "certificate",
    expect.any(AbortSignal), true));
  fireEvent.click(await screen.findByRole("button", { name: "Редактировать оборот" }));
  const editor = await screen.findByRole("dialog", { name: "Отметки на обороте удостоверения" });
  const marks = await within(editor).findByRole("group", { name: "Отметка 1" });
  const place = within(marks).getByLabelText("Место прибытия");
  fireEvent.change(place, { target: { value: "Самарканд" } });
  fireEvent.click(within(editor).getByRole("button", { name: "Сохранить отметки" }));
  expect(await within(editor).findByRole("alert")).toHaveTextContent("Сервер временно недоступен");
  expect(place).toHaveValue("Самарканд");
  fireEvent.click(await within(editor).findByRole("button", { name: "Сохранить отметки" }));
  expect(await screen.findByText("Отметки на обороте сохранены.")).toBeInTheDocument();
  expect(save).toHaveBeenLastCalledWith("hr-token", trip.id, {
    ...state, marks: [{ ...emptyMark, arrivalPlace: "Самарканд" }, emptyMark, emptyMark],
  });
});
