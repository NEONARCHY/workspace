import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FluentProvider } from "@fluentui/react-components";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AIReferentView } from "./AIReferentView";
import { AIReferentRecipientPicker } from "./AIReferentRecipientPicker";
import { referentDownloadName } from "./AIReferentFiles";
import { workspaceTheme } from "./workspace-theme";
import { actOnAIReferentLetter, addAIReferentManualRecipient, createAIReferentLetter, checkAIReferentDocument, loadAIReferentAuthority, loadAIReferentLetter, loadAIReferentPacket, loadAIReferentIncomingRegistry, loadAIReferentRegistry, loadAIReferentReviewers, loadAIReferentRecipients, loadAIReferentManualRecipients, updateAIReferentLetter, uploadWorkspaceAttachment } from "./workspace-api";
import type { AIReferentLetter, AIReferentRegistry } from "@yuksalish/contracts";
import { loadAIReferentVisibility } from "./workspace-api";
import { previewAIReferentLocalFile } from "./workspace-api";
import { downloadAIReferentPacket, previewAIReferentPacketFile } from "./workspace-api";

vi.mock("./PdfFilePreview", () => ({ default: () => <div data-testid="letter-preview-pdf">PDF</div> }));

vi.mock("./workspace-api", () => ({
  actOnAIReferentLetter: vi.fn(),
  addAIReferentManualRecipient: vi.fn(),
  checkAIReferentDocument: vi.fn(),
  previewAIReferentLocalFile: vi.fn(),
  loadAIReferentDocumentCheck: vi.fn(),
  uploadAIReferentCommentAudio: vi.fn(),
  downloadAIReferentCommentAudio: vi.fn(),
  deleteAIReferentLetter: vi.fn(),
  createAIReferentLetter: vi.fn(),
  downloadAIReferentJournal: vi.fn(),
  downloadWorkspaceAttachment: vi.fn(),
  loadAIReferentRegistry: vi.fn(),
  loadAIReferentAuthority: vi.fn(),
  loadAIReferentVisibility: vi.fn(),
  loadAIReferentLetter: vi.fn(),
  loadAIReferentPacket: vi.fn(),
  downloadAIReferentPacket: vi.fn(),
  previewAIReferentPacketFile: vi.fn(),
  loadAIReferentReviewers: vi.fn(),
  loadAIReferentRecipients: vi.fn(),
  loadAIReferentManualRecipients: vi.fn(),
  loadAIReferentIncomingRegistry: vi.fn(),
  updateAIReferentLetter: vi.fn(),
  uploadWorkspaceAttachment: vi.fn(),
}));

const registry = {
  totalCount: 1,
  pendingReviewCount: 1,
  readyCount: 0,
  sentCount: 0,
  signedCount: 0,
  letters: [{
    id: "letter-1",
    subject: "Ответ партнёру",
    recipientOrganization: "Организация-получатель",
    recipientAddress: "Канцелярия",
    route: "exat" as const,
    note: "",
    status: "pending_review" as const,
    workflowKind: "delivery" as const,
    source: "workspace" as const,
    createdByUserId: "user-1",
    createdByName: "Автор Письма",
    reviewerUserId: "user-2",
    reviewerName: "Согласующий",
    revision: 2,
    createdAt: "2026-09-22T08:00:00Z",
    updatedAt: "2026-09-22T09:00:00Z",
    attachments: [],
    events: [],
    availableActions: ["approve" as const, "return_for_revision" as const],
    canEdit: false,
  }],
};

const incomingRegistry = {
  totalCount: 1,
  filteredCount: 1,
  registeredCount: 1,
  attentionCount: 0,
  withAttachmentsCount: 1,
  lastSyncAt: "2026-09-22T10:00:00Z",
  journal: {
    available: true,
    fileName: "register.xlsx",
    updatedAt: "2026-09-22T10:00:00Z",
  },
  letters: [{
    id: "incoming-1",
    agentId: "referent-pc",
    externalId: "42",
    sequenceNumber: "000042",
    platformIncomingNumber: "0042/26/AI",
    senderLetterNumber: "17-04/88",
    receivedAt: "2026-09-22T08:00:00Z",
    senderOrganization: "Организация-отправитель",
    senderPerson: "Канцелярия",
    subject: "Входящее письмо",
    responsibleExternalId: "bobur",
    responsibleDisplayName: "Бобур",
    urgency: "normal",
    hasAttachments: true,
    attachmentsCount: 2,
    mainDocumentFilename: "letter.pdf",
    platformRecordId: "platform-42",
    status: "platform_submitted",
    fallbackUsed: false,
    errorMessage: "",
    source: "exat" as const,
    revision: 1,
    createdAt: "2026-09-22T08:00:00Z",
    updatedAt: "2026-09-22T09:00:00Z",
  }],
};

const reviewerCatalog = {
  revision: 1, updatedAt: "2026-09-29", runtimes: [], reviewers: [
    { key: "umid" as const, userId: "user-2", username: "umid", fullName: "Умид Ражабов", telegramId: null, enabled: true, canApprove: true, suggestedUsername: "umid", label: "Умид", accountActive: true },
  ],
};

const readyDraft: AIReferentLetter = {
  ...registry.letters[0]!, status: "draft", revision: 3, canEdit: true,
  recipientAddress: "office@example.test", route: "webmail",
  availableActions: ["submit", "cancel"],
  documentCheck: { id: "check", status: "passed", reviewerKeys: ["umid"], detail: "" },
};

async function openComposer() {
  fireEvent.click(await screen.findByRole("button", { name: "Новое письмо" }));
  // JSDOM has no layout for Tabster's initial focus search. Model real focus.
  const subject = await screen.findByPlaceholderText("Если пропустить — будет автоматически поставлен исходящий номер");
  act(() => subject.focus());
}

async function focusSavedDetail() {
  await waitFor(() => expect(document.querySelector(".ai-referent-form-dialog")).toBeNull());
  const button = await waitFor(() => {
    const target = document.querySelector<HTMLButtonElement>(".ai-referent-detail-actions button");
    expect(target).not.toBeNull();
    return target!;
  });
  act(() => button.focus());
}

describe("AIReferentView", () => {
  afterEach(() => {
    cleanup();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(loadAIReferentVisibility).mockResolvedValue({ incomingMode: "all", canViewJournals: true, canManageVisibility: false, revision: 0 });
    vi.mocked(checkAIReferentDocument).mockReset();
    vi.mocked(loadAIReferentAuthority).mockResolvedValue({ writable: true, mode: "legacy", leaseUntil: null, detail: "" });
    vi.mocked(loadAIReferentRegistry).mockImplementation(async (_token, filters) => ({ ...registry, participation: filters?.participation ?? "all" }));
    vi.mocked(loadAIReferentIncomingRegistry).mockResolvedValue(incomingRegistry);
    const firstLetter = registry.letters[0];
    if (!firstLetter) throw new Error("Missing letter fixture");
    vi.mocked(loadAIReferentLetter).mockResolvedValue(firstLetter);
    vi.mocked(loadAIReferentReviewers).mockResolvedValue({ revision: 2, updatedAt: "2026-09-22T10:00:00Z",
      reviewers: [], runtimes: [] });
    vi.mocked(loadAIReferentRecipients).mockResolvedValue({
      entries: [{ id: "ministry-1", name: "Министерство финансов", categoryKey: "ministries",
        addresses: ["FIN-001"], route: "exat", addressBookOrganization: "Минфин" }],
      totalCount: 1, updatedAt: "2026-09-22T10:00:00Z",
    });
    vi.mocked(loadAIReferentManualRecipients).mockResolvedValue([]);
    vi.mocked(addAIReferentManualRecipient).mockResolvedValue({ id: "manual-new", name: "Новый адресат", addresses: ["office@example.org"], route: "webmail", categoryKey: "other", addressBookOrganization: "Новый адресат" });
  });

  it("keeps one editable recipient list and the selected file through additions, removal and a save failure", async () => {
    vi.mocked(loadAIReferentAuthority).mockResolvedValue({ writable: true, mode: "legacy", leaseUntil: null, detail: "", mailingEnabled: true });
    vi.mocked(checkAIReferentDocument).mockResolvedValue(readyDraft.documentCheck!);
    vi.mocked(createAIReferentLetter).mockRejectedValue(new Error("Ошибка сохранения"));
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate preferOutgoing /></FluentProvider>);
    await openComposer();
    const address = screen.getByRole("textbox", { name: "Ввести email" });
    const file = new File(["PK"], "selected.docx");
    fireEvent.change(screen.getByLabelText("Выбрать основной документ DOCX"), { target: { files: [file] } });
    await screen.findByText("С письмом всё в порядке.");
    fireEvent.change(address, { target: { value: "a@exat.uz; b@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Добавить" }));
    const list = within(screen.getByRole("list", { name: "Выбранные получатели" }));
    expect(list.getAllByRole("listitem")).toHaveLength(2);
    expect(list.getByText("E-XAT")).toBeVisible();
    expect(list.getByText("Webmail")).toBeVisible();
    fireEvent.click(list.getByRole("button", { name: "Убрать b@example.test" }));
    expect(list.getAllByRole("listitem")).toHaveLength(1);

    fireEvent.change(address, { target: { value: "A@EXAT.UZ\nb@example.test" } });
    expect(screen.getByRole("button", { name: "Открыть выбранное письмо selected.docx" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Сохранить черновик" }));
    await waitFor(() => expect(createAIReferentLetter).toHaveBeenCalledWith("token", expect.objectContaining({
      recipientAddress: "a@exat.uz", mailingRecipients: [
        { address: "a@exat.uz", organization: "a@exat.uz" },
        { address: "b@example.test", organization: "b@example.test" },
      ],
    })));
    expect(list.getAllByRole("listitem")).toHaveLength(2);
    expect(list.getByText("b@example.test")).toBeVisible();
    expect(screen.getByRole("button", { name: "Открыть выбранное письмо selected.docx" })).toBeVisible();
    expect(uploadWorkspaceAttachment).not.toHaveBeenCalled();
  });

  it("rejects an invalid address in a list without saving the valid part", async () => {
    vi.mocked(loadAIReferentAuthority).mockResolvedValue({ writable: true, mode: "legacy", leaseUntil: null, detail: "", mailingEnabled: true });
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate preferOutgoing /></FluentProvider>);
    await openComposer();
    const input = screen.getByRole("textbox", { name: "Ввести email" });
    fireEvent.change(input, { target: { value: "a@exat.uz; broken" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить черновик" }));
    expect((await screen.findAllByText("Проверьте адрес broken.")).length).toBeGreaterThan(0);
    expect(input).toHaveValue("a@exat.uz; broken");
    expect(screen.queryByRole("list", { name: "Выбранные получатели" })).not.toBeInTheDocument();
    expect(createAIReferentLetter).not.toHaveBeenCalled();
  });

  it("rejects a 51-recipient batch without adding a partial list", async () => {
    vi.mocked(loadAIReferentAuthority).mockResolvedValue({ writable: true, mode: "legacy", leaseUntil: null, detail: "", mailingEnabled: true });
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate preferOutgoing /></FluentProvider>);
    await openComposer();
    const addresses = Array.from({ length: 51 }, (_, index) => `user${index}@example.test`).join("; ");
    const input = screen.getByRole("textbox", { name: "Ввести email" });
    fireEvent.change(input, { target: { value: addresses } });
    fireEvent.click(screen.getByRole("button", { name: "Добавить" }));
    expect(screen.getByText("В письме может быть до 50 получателей.")).toBeVisible();
    expect(input).toHaveValue(addresses);
    expect(screen.queryByRole("list", { name: "Выбранные получатели" })).not.toBeInTheDocument();
    expect(createAIReferentLetter).not.toHaveBeenCalled();
  });

  it("retries a failed DOCX upload without creating a second mailing", async () => {
    vi.mocked(loadAIReferentAuthority).mockResolvedValue({ writable: true, mode: "legacy", leaseUntil: null, detail: "", mailingEnabled: true });
    vi.mocked(checkAIReferentDocument).mockResolvedValue(readyDraft.documentCheck!);
    vi.mocked(createAIReferentLetter).mockResolvedValue(readyDraft);
    vi.mocked(loadAIReferentLetter).mockResolvedValue(readyDraft);
    vi.mocked(uploadWorkspaceAttachment).mockRejectedValueOnce(new Error("Не удалось загрузить DOCX"));
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate preferOutgoing /></FluentProvider>);
    await openComposer();
    fireEvent.change(screen.getByRole("textbox", { name: "Ввести email" }), { target: { value: "a@exat.uz; b@example.test" } });
    const file = new File(["PK"], "selected.docx");
    fireEvent.change(screen.getByLabelText("Выбрать основной документ DOCX"), { target: { files: [file] } });
    await screen.findByText("С письмом всё в порядке.");
    fireEvent.click(screen.getByRole("button", { name: "Сохранить черновик" }));
    await screen.findAllByText("Не удалось загрузить DOCX");
    expect(within(screen.getByRole("list", { name: "Выбранные получатели" })).getAllByRole("listitem")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Сохранить черновик" }));
    await waitFor(() => expect(uploadWorkspaceAttachment).toHaveBeenCalledTimes(2));
    expect(createAIReferentLetter).toHaveBeenCalledTimes(1);
    expect(updateAIReferentLetter).not.toHaveBeenCalled();
    expect(uploadWorkspaceAttachment).toHaveBeenLastCalledWith("token", "ai_referent_letter", readyDraft.id, file, "primary", undefined, readyDraft.revision);
  });

  it.each(["one@example.org", "one@example.org; ONE@example.org"])("saves one unique address as a single letter: %s", async (value) => {
    vi.mocked(loadAIReferentAuthority).mockResolvedValue({ writable: true, mode: "legacy", leaseUntil: null, detail: "", mailingEnabled: true });
    vi.mocked(createAIReferentLetter).mockRejectedValue(new Error("Ошибка сохранения"));
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate preferOutgoing /></FluentProvider>);
    await openComposer();
    fireEvent.change(screen.getByRole("textbox", { name: "Ввести email" }), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Добавить" }));
    expect(within(screen.getByRole("list", { name: "Выбранные получатели" })).getAllByRole("listitem")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Сохранить черновик" }));
    await waitFor(() => expect(createAIReferentLetter).toHaveBeenCalledWith("token", expect.objectContaining({
      recipientAddress: value.includes(";") ? "ONE@example.org" : value, mailingRecipients: undefined,
    })));
  });

  it("adds separate addresses of one directory organization alongside pasted email", async () => {
    vi.mocked(loadAIReferentAuthority).mockResolvedValue({ writable: true, mode: "legacy", leaseUntil: null, detail: "", mailingEnabled: true });
    vi.mocked(loadAIReferentRecipients).mockResolvedValue({
      entries: [{ id: "ministry-1", name: "Министерство финансов", categoryKey: "ministries", addresses: ["FIN 001", "office@example.test"], route: "exat", addressBookOrganization: "Минфин" }],
      totalCount: 1, updatedAt: "2026-09-22T10:00:00Z",
    });
    vi.mocked(createAIReferentLetter).mockRejectedValueOnce(new Error("Сервер временно недоступен"));
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate preferOutgoing /></FluentProvider>);
    await openComposer();
    const input = screen.getByRole("textbox", { name: "Ввести email" });
    fireEvent.change(input, { target: { value: "third@exat.uz" } });
    fireEvent.click(screen.getByRole("button", { name: "Из справочника" }));
    fireEvent.click(await screen.findByRole("button", { name: "Добавить Министерство финансов, FIN 001" }));
    fireEvent.click(screen.getByRole("button", { name: "Добавить Министерство финансов, office@example.test" }));
    expect(screen.getByRole("button", { name: "Министерство финансов, FIN 001, добавлен" })).toHaveAttribute("aria-disabled", "true");
    expect(input).toHaveValue("third@exat.uz");
    fireEvent.click(screen.getByRole("button", { name: "Скрыть справочник" }));
    expect(input).toHaveValue("third@exat.uz");
    const list = within(screen.getByRole("list", { name: "Выбранные получатели" }));
    expect(list.getAllByRole("listitem")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Сохранить черновик" }));
    await waitFor(() => expect(createAIReferentLetter).toHaveBeenCalledWith("token", expect.objectContaining({
      mailingRecipients: [
        { address: "FIN 001", organization: "Минфин", directoryId: "ministry-1" },
        { address: "office@example.test", organization: "Минфин", directoryId: "ministry-1" },
        { address: "third@exat.uz", organization: "third@exat.uz" },
      ],
    })));
    expect(await screen.findAllByText("Сервер временно недоступен")).not.toHaveLength(0);
    expect(list.getAllByRole("listitem")).toHaveLength(3);
  });

  it("saves a single deduplicated address in the shared directory on explicit action", async () => {
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate preferOutgoing /></FluentProvider>);
    await openComposer();
    fireEvent.click(screen.getByRole("button", { name: "Указать организацию" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Организация" }), { target: { value: "Новый адресат" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Ввести email" }), { target: { value: "one@example.org; ONE@example.org" } });
    expect(addAIReferentManualRecipient).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Добавить в письмо и справочник" }));
    await waitFor(() => expect(addAIReferentManualRecipient).toHaveBeenCalledWith("token", { name: "Новый адресат", address: "ONE@example.org", categoryKey: "other" }));
    expect(await screen.findByText("Адрес сохранён в общем справочнике.")).toBeVisible();
  });

  it("keeps a directory identifier with spaces as a single recipient", async () => {
    vi.mocked(loadAIReferentRecipients).mockResolvedValue({ entries: [{ id: "ministry-1", name: "Министерство финансов", categoryKey: "ministries", addresses: ["FIN 001"], route: "exat", addressBookOrganization: "Минфин" }], totalCount: 1, updatedAt: null });
    vi.mocked(createAIReferentLetter).mockRejectedValue(new Error("Ошибка сохранения"));
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate preferOutgoing /></FluentProvider>);
    await openComposer();
    fireEvent.click(screen.getByRole("button", { name: "Из справочника" }));
    fireEvent.click(await screen.findByRole("button", { name: /Министерство финансов/ }));
    fireEvent.click(screen.getByRole("button", { name: "Сохранить черновик" }));
    await waitFor(() => expect(createAIReferentLetter).toHaveBeenCalledWith("token", expect.objectContaining({ recipientAddress: "FIN 001", route: "exat", mailingRecipients: undefined })));
  });

  it("disables the recipient controls while a draft is saving", async () => {
    vi.mocked(loadAIReferentAuthority).mockResolvedValue({
      writable: true, mode: "legacy", leaseUntil: null, detail: "", mailingEnabled: true,
    });
    vi.mocked(createAIReferentLetter).mockImplementationOnce(() => new Promise(() => {}));
    render(<FluentProvider theme={workspaceTheme}>
      <AIReferentView token="token" people={[]} canCreate preferOutgoing />
    </FluentProvider>);
    await openComposer();
    fireEvent.click(screen.getByRole("button", { name: "Из справочника" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Ввести email" }), { target: { value: "a@exat.uz b@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Добавить" }));
    fireEvent.click(screen.getByRole("button", { name: "Сохранить черновик" }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Поиск адресата" })).toBeDisabled());
    expect(screen.getByRole("textbox", { name: "Ввести email" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Убрать a@exat.uz" })).toBeDisabled();
  });

  it("submits a reconciliation for the selected recipient only", async () => {
    const letter: AIReferentLetter = {
      ...registry.letters[0]!, status: "delivery_unknown",
      availableActions: ["confirm_recipient_sent", "confirm_recipient_not_sent"],
      mailingRecipients: [
        { id: "a", organization: "Первый адресат", address: "a@example.test", route: "webmail", status: "sent", detail: "Принято сервером", attempts: 1 },
        { id: "b", organization: "Второй адресат", address: "b@exat.uz", route: "exat", status: "unknown", detail: "Связь потеряна", attempts: 1 },
      ],
    };
    vi.mocked(loadAIReferentLetter).mockResolvedValue(letter);
    vi.mocked(actOnAIReferentLetter).mockResolvedValueOnce(letter);
    render(<FluentProvider theme={workspaceTheme}>
      <AIReferentView token="token" people={[]} canCreate={false} canAdmin focusRequestId="letter-1" />
    </FluentProvider>);
    expect(await screen.findByText("Принято почтовым сервисом")).toBeVisible();
    expect(screen.getByText("Результат неизвестен")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Письмо не отправлено · b@exat.uz" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Результат сверки с внешним журналом" }), {
      target: { value: "Проверен журнал отправленных писем" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Подтвердить" }));
    await waitFor(() => expect(actOnAIReferentLetter).toHaveBeenCalledWith(
      "token", letter, "confirm_recipient_not_sent", "Проверен журнал отправленных писем",
      expect.any(String), undefined, "b",
    ));
  });

  it("opens personal outgoing first for reviewers and puts incoming before Telegram", async () => {
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate preferOutgoing /></FluentProvider>);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Входящие" })).toBeInTheDocument());
    const tabs = within(screen.getByRole("tablist", { name: "Реестры корреспонденции" })).getAllByRole("tab");
    expect(tabs.map(tab => tab.textContent)).toEqual(["Исходящие", "На подпись", "Архив и журналы", "Входящие", "Мой Telegram"]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "Мои", pressed: true })).toBeInTheDocument();
    await waitFor(() => expect(loadAIReferentRegistry).toHaveBeenCalledWith("token", expect.objectContaining({ participation: "mine", workflowKind: "delivery" }), expect.any(AbortSignal)));
    expect(loadAIReferentIncomingRegistry).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "Входящие" }));
    await waitFor(() => expect(loadAIReferentIncomingRegistry).toHaveBeenCalled());
  });

  it("keeps the incoming-first default for employees", async () => {
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Входящие", selected: true })).toBeInTheDocument());
    expect(within(screen.getByRole("tablist", { name: "Реестры корреспонденции" })).getAllByRole("tab")[0]).toHaveTextContent("Входящие");
    fireEvent.click(screen.getByRole("tab", { name: "Исходящие" }));
    expect(screen.getByRole("button", { name: "Все", pressed: true })).toBeInTheDocument();
  });

  it("waits for incoming visibility before showing the initial register tabs", async () => {
    let resolveVisibility!: (value: Awaited<ReturnType<typeof loadAIReferentVisibility>>) => void;
    let resolveAuthority!: (value: Awaited<ReturnType<typeof loadAIReferentAuthority>>) => void;
    vi.mocked(loadAIReferentVisibility).mockReturnValue(new Promise(resolve => { resolveVisibility = resolve; }));
    vi.mocked(loadAIReferentAuthority).mockReturnValue(new Promise(resolve => { resolveAuthority = resolve; }));
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    expect(screen.queryByRole("tablist", { name: "Реестры корреспонденции" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Проверяем доступ к входящим")).toBeInTheDocument();
    expect(loadAIReferentIncomingRegistry).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Новое письмо" })).not.toBeInTheDocument();
    await act(async () => resolveVisibility({ incomingMode: "all", canViewJournals: true, canManageVisibility: false, revision: 0 }));
    expect(screen.getByRole("tab", { name: "Входящие", selected: true })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Новое письмо" })).not.toBeInTheDocument();
    await act(async () => resolveAuthority({ writable: true, mode: "legacy", leaseUntil: null, detail: "" }));
    expect(screen.getByRole("button", { name: "Новое письмо" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Исходящие" }));
    expect(screen.getByRole("tab", { name: "Исходящие", selected: true })).toBeInTheDocument();
  });

  it("combines personal scope with search and status and clears stale rows on switch", async () => {
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate preferOutgoing /></FluentProvider>);
    await screen.findByRole("button", { name: /Ответ партнёру/ });
    fireEvent.change(screen.getByRole("textbox", { name: "Поиск исходящих писем" }), { target: { value: "номер" } });
    fireEvent.click(screen.getByRole("button", { name: "На согласовании" }));
    await waitFor(() => expect(loadAIReferentRegistry).toHaveBeenLastCalledWith("token", expect.objectContaining({ participation: "mine", query: "номер", status: "pending_review", offset: 0 }), expect.any(AbortSignal)));
    vi.mocked(loadAIReferentRegistry).mockRejectedValueOnce(new Error("Scope unavailable"));
    fireEvent.click(screen.getByRole("button", { name: "Все" }));
    expect(screen.queryByRole("button", { name: /Ответ партнёру/ })).not.toBeInTheDocument();
    await screen.findByText("Scope unavailable");
    expect(loadAIReferentRegistry).toHaveBeenLastCalledWith("token", expect.objectContaining({ participation: "all", query: "номер", status: "pending_review", offset: 0 }), expect.any(AbortSignal));
    fireEvent.click(screen.getByRole("button", { name: "Обновить" }));
    await screen.findByRole("button", { name: /Ответ партнёру/ });
  });

  it("keeps direct incoming links and sign-only scope independent of reviewer default", async () => {
    const view = render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate preferOutgoing focusIncomingId="incoming-1" /></FluentProvider>);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Входящие", selected: true })).toBeInTheDocument());
    view.unmount();
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate preferOutgoing /></FluentProvider>);
    fireEvent.click(await screen.findByRole("tab", { name: "На подпись" }));
    await waitFor(() => expect(loadAIReferentRegistry).toHaveBeenLastCalledWith("token", expect.objectContaining({ workflowKind: "sign_only", participation: undefined }), expect.any(AbortSignal)));
    expect(screen.queryByRole("group", { name: "Участие в исходящих письмах" })).not.toBeInTheDocument();
  });

  it("does not label an old server's unfiltered registry as personal", async () => {
    vi.mocked(loadAIReferentRegistry).mockResolvedValue(registry);
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate preferOutgoing /></FluentProvider>);
    await screen.findByText(/Сервер пока не поддерживает режим/);
    expect(screen.queryByRole("button", { name: /Ответ партнёру/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Все" }));
    await screen.findByRole("button", { name: /Ответ партнёру/ });
  });

  it("explains an empty personal registry without implying the shared registry is empty", async () => {
    vi.mocked(loadAIReferentRegistry).mockResolvedValue({ ...registry, participation: "mine", letters: [], totalCount: 0 });
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate={false} preferOutgoing /></FluentProvider>);
    await screen.findByRole("heading", { name: "Писем с вашим участием пока нет" });
    expect(screen.getByText(/Выберите «Все», чтобы посмотреть доступный общий список/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Все" })).toBeEnabled();
  });

  it("resets outgoing pagination when participation changes", async () => {
    const template = registry.letters[0];
    if (!template) throw new Error("Missing letter fixture");
    vi.mocked(loadAIReferentRegistry).mockImplementation(async (_token, filters) => ({
      ...registry, participation: filters?.participation ?? "all", totalCount: 51,
      letters: Array.from({ length: filters?.offset ? 1 : 50 }, (_, index) => ({ ...template, id: `letter-${(filters?.offset ?? 0) + index}` })),
    }));
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate preferOutgoing /></FluentProvider>);
    const pages = screen.getByRole("group", { name: "Страницы исходящих писем" });
    await waitFor(() => expect(within(pages).getByRole("button", { name: "Далее" })).toBeEnabled());
    fireEvent.click(within(pages).getByRole("button", { name: "Далее" }));
    await waitFor(() => expect(loadAIReferentRegistry).toHaveBeenLastCalledWith("token", expect.objectContaining({ participation: "mine", offset: 50 }), expect.any(AbortSignal)));
    fireEvent.click(screen.getByRole("button", { name: "Все" }));
    await waitFor(() => expect(loadAIReferentRegistry).toHaveBeenLastCalledWith("token", expect.objectContaining({ participation: "all", offset: 0 }), expect.any(AbortSignal)));
    expect(within(pages).getByText("Страница 1")).toBeInTheDocument();
  });

  it("shows immediate placeholders on scope changes until a real empty result or error arrives", async () => {
    let finishAll: ((value: AIReferentRegistry) => void) | undefined;
    let rejectMine: ((reason: Error) => void) | undefined;
    let mineReads = 0;
    vi.mocked(loadAIReferentRegistry).mockImplementation(async (_token, filters) => {
      if (filters?.participation === "all") return new Promise(resolve => { finishAll = resolve; });
      if (mineReads++ === 0) return { ...registry, participation: "mine" };
      return new Promise<AIReferentRegistry>((_, reject) => { rejectMine = reject; });
    });
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate preferOutgoing /></FluentProvider>);
    await screen.findByRole("button", { name: /Ответ партнёру/ });
    fireEvent.click(screen.getByRole("button", { name: "Все" }));
    expect(screen.getByRole("status", { name: "Загружаем письма" })).not.toHaveAttribute("data-skeleton-deferred");
    expect(screen.getByText("Загружаем письма…")).toBeInTheDocument();
    expect(screen.queryByText("Найдено 0")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Ответ партнёру/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Исходящих писем пока нет" })).not.toBeInTheDocument();
    await waitFor(() => expect(finishAll).toBeTypeOf("function"));
    await act(async () => finishAll?.({ ...registry, participation: "all", letters: [], totalCount: 0 }));
    expect(await screen.findByRole("heading", { name: "Исходящих писем пока нет" })).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Загружаем письма" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Мои" }));
    expect(screen.getByRole("status", { name: "Загружаем письма" })).not.toHaveAttribute("data-skeleton-deferred");
    expect(screen.queryByRole("heading", { name: "Исходящих писем пока нет" })).not.toBeInTheDocument();
    await waitFor(() => expect(rejectMine).toBeTypeOf("function"));
    await act(async () => rejectMine?.(new Error("Сеть недоступна")));
    expect(await screen.findByRole("alert")).toHaveTextContent("Сеть недоступна");
    expect(screen.queryByRole("status", { name: "Загружаем письма" })).not.toBeInTheDocument();
    expect(screen.queryByText("Найдено 0")).not.toBeInTheDocument();
  });

  it("ignores a late All response after returning to Mine", async () => {
    let finishAll: ((value: AIReferentRegistry) => void) | undefined;
    vi.mocked(loadAIReferentRegistry).mockImplementation(async (_token, filters) => {
      if (filters?.participation === "all") return new Promise(resolve => { finishAll = resolve; });
      return { ...registry, participation: "mine" };
    });
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate preferOutgoing /></FluentProvider>);
    await screen.findByRole("button", { name: /Ответ партнёру/ });
    fireEvent.click(screen.getByRole("button", { name: "Все" }));
    await waitFor(() => expect(finishAll).toBeTypeOf("function"));
    fireEvent.click(screen.getByRole("button", { name: "Мои" }));
    await screen.findByRole("button", { name: /Ответ партнёру/ });
    await act(async () => { finishAll?.({ ...registry, participation: "all", letters: registry.letters.map(letter => ({ ...letter, subject: "Чужое позднее письмо" })) }); });
    expect(screen.queryByRole("button", { name: /Чужое позднее письмо/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Ответ партнёру/ })).toBeInTheDocument();
  });

  it("shows the address-book manager only to administrators", async () => {
    const view = render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    expect(screen.queryByRole("tab", { name: "Адресная книга" })).not.toBeInTheDocument();
    view.unmount();
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate canAdmin /></FluentProvider>);
    fireEvent.click(await screen.findByRole("tab", { name: "Адресная книга" }));
    expect(await screen.findByText("Пока нет добавленных адресов. Справочник робота продолжает работать как прежде.")).toBeInTheDocument();
  });

  it("hides incoming and global journals for a denied employee without loading mail", async () => {
    vi.mocked(loadAIReferentVisibility).mockResolvedValue({ incomingMode: "none", canViewJournals: false, canManageVisibility: false, revision: 0 });
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Исходящие" })).toHaveAttribute("aria-selected", "true"));
    expect(screen.queryByRole("tab", { name: "Входящие" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Архив и журналы" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Видимость писем" })).not.toBeInTheDocument();
    expect(loadAIReferentIncomingRegistry).not.toHaveBeenCalled();
  });

  it("shows only a personal incoming register and no global journal for Exat assignments", async () => {
    vi.mocked(loadAIReferentVisibility).mockResolvedValue({ incomingMode: "assigned", canViewJournals: false, canManageVisibility: false, revision: 2 });
    vi.mocked(loadAIReferentIncomingRegistry).mockResolvedValue({ ...incomingRegistry, journal: { available: false } });
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    expect(await screen.findByRole("tab", { name: "Входящие" })).toBeInTheDocument();
    expect(await screen.findByText(/Здесь только письма, назначенные вам/)).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Архив и журналы" })).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Excel-журнал" })).toBeDisabled();
  });

  it("does not assume incoming access when the visibility check fails", async () => {
    vi.mocked(loadAIReferentVisibility).mockRejectedValueOnce(new Error("Не удалось проверить права"))
      .mockResolvedValue({ incomingMode: "all", canViewJournals: true, canManageVisibility: false, revision: 0 });
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate canAdmin /></FluentProvider>);
    expect(await screen.findByRole("alert")).toHaveTextContent("Не удалось проверить права");
    expect(screen.queryByRole("tab", { name: "Входящие" })).not.toBeInTheDocument();
    expect(loadAIReferentIncomingRegistry).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Повторить проверку доступа" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Исходящие", selected: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Повторить проверку доступа" }));
    expect(await screen.findByRole("tab", { name: "Входящие" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Исходящие", selected: true })).toBeInTheDocument();
  });

  it("searches the shared address book and fills the selected destination", async () => {
    const onAdd = vi.fn();
    render(<FluentProvider theme={workspaceTheme}><AIReferentRecipientPicker
      token="token" addedAddresses={new Set()} disabled={false} onAdd={onAdd}
    /></FluentProvider>);
    const search = screen.getByRole("textbox", { name: "Поиск адресата" });
    fireEvent.change(search, { target: { value: "финанс" } });
    await waitFor(() => expect(loadAIReferentRecipients).toHaveBeenCalledWith("token", expect.objectContaining({ query: "финанс" })));
    fireEvent.click(await screen.findByRole("button", { name: /Министерство финансов/ }));
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ addressBookOrganization: "Минфин" }), "FIN-001");
  });

  it("loads every recipient while scrolling and keeps the category icons", async () => {
    const entries = Array.from({ length: 65 }, (_unused, index) => ({
      id: `recipient-${index + 1}`,
      name: `Организация ${index + 1}`,
      categoryKey: (["ministries", "agencies", "committees", "international", "other"] as const)[index % 5]!,
      addresses: [`recipient-${index + 1}@exat.uz`],
      route: "exat" as const,
      addressBookOrganization: `Организация ${index + 1}`,
    }));
    vi.mocked(loadAIReferentRecipients).mockImplementation(async (_token, filters) => ({
      entries: entries.slice(filters?.offset ?? 0, (filters?.offset ?? 0) + (filters?.limit ?? 8)),
      totalCount: entries.length,
      updatedAt: "2026-09-30T08:00:00Z",
    }));
    const { container } = render(<FluentProvider theme={workspaceTheme}><AIReferentRecipientPicker
      token="token" addedAddresses={new Set()} disabled={false} onAdd={vi.fn()}
    /></FluentProvider>);
    const list = container.querySelector<HTMLDivElement>(".ai-referent-picker-results");
    if (!list) throw new Error("Recipient results were not rendered");
    Object.defineProperties(list, {
      clientHeight: { value: 246 },
      scrollHeight: { value: 1000 },
      scrollTop: { value: 754, writable: true },
    });
    await waitFor(() => expect(list.querySelectorAll(".ai-referent-picker-result")).toHaveLength(30));
    fireEvent.scroll(list);
    await waitFor(() => expect(list.querySelectorAll(".ai-referent-picker-result")).toHaveLength(60));
    fireEvent.scroll(list);
    await waitFor(() => expect(list.querySelectorAll(".ai-referent-picker-result")).toHaveLength(65));
    expect(loadAIReferentRecipients).toHaveBeenCalledWith("token", { query: "", category: "", offset: 60, limit: 30 });
    expect(within(list).getByRole("button", { name: /Организация 65/ })).toBeVisible();
    const icons = list.querySelectorAll(".ai-referent-picker-result-mark svg");
    expect(icons).toHaveLength(65);
    expect(icons[0]?.innerHTML).not.toBe(icons[1]?.innerHTML);
    expect(screen.queryByRole("button", { name: "Ещё →" })).not.toBeInTheDocument();
  });

  it("retains loaded recipients and retries a failed next page", async () => {
    const entries = Array.from({ length: 31 }, (_unused, index) => ({
      id: `recipient-${index}`,
      name: `Адресат ${index}`,
      categoryKey: "other" as const,
      addresses: [`recipient-${index}@exat.uz`],
      route: "exat" as const,
      addressBookOrganization: `Адресат ${index}`,
    }));
    let nextPageAttempts = 0;
    vi.mocked(loadAIReferentRecipients).mockImplementation(async (_token, filters) => {
      if (filters?.offset === 30 && ++nextPageAttempts === 1) throw new Error("network");
      return {
        entries: entries.slice(filters?.offset ?? 0, (filters?.offset ?? 0) + (filters?.limit ?? 8)),
        totalCount: entries.length,
        updatedAt: "2026-09-30T08:00:00Z",
      };
    });
    const { container } = render(<FluentProvider theme={workspaceTheme}><AIReferentRecipientPicker
      token="token" addedAddresses={new Set()} disabled={false} onAdd={vi.fn()}
    /></FluentProvider>);
    const list = container.querySelector<HTMLDivElement>(".ai-referent-picker-results");
    if (!list) throw new Error("Recipient results were not rendered");
    Object.defineProperties(list, {
      clientHeight: { value: 246 },
      scrollHeight: { value: 1000 },
      scrollTop: { value: 754, writable: true },
    });
    await waitFor(() => expect(list.querySelectorAll(".ai-referent-picker-result")).toHaveLength(30));
    fireEvent.scroll(list);
    expect(await screen.findByRole("alert")).toHaveTextContent("Не удалось загрузить адресную книгу");
    expect(list.querySelectorAll(".ai-referent-picker-result")).toHaveLength(30);
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    await waitFor(() => expect(list.querySelectorAll(".ai-referent-picker-result")).toHaveLength(31));
    expect(nextPageAttempts).toBe(2);
  });

  it("keeps manual entry available when the catalog has not synced", async () => {
    vi.mocked(loadAIReferentRecipients).mockResolvedValue({ entries: [], totalCount: 0, updatedAt: null });
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    await openComposer();
    fireEvent.click(screen.getByRole("button", { name: "Из справочника" }));
    expect(await screen.findByText("Справочник ещё не синхронизирован с ПК референта.")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Ввести email" }), { target: { value: "office@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Добавить" }));
    expect(within(screen.getByRole("list", { name: "Выбранные получатели" })).getByText("office@example.test")).toBeVisible();
    expect(addAIReferentManualRecipient).not.toHaveBeenCalled();
  });

  it("adds an organization to the letter without changing the address book", async () => {
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    await openComposer();
    fireEvent.click(screen.getByRole("button", { name: "Указать организацию" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Организация" }), { target: { value: "Новый адресат" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Ввести email" }), { target: { value: "office@example.org" } });
    expect(screen.getByRole("button", { name: "Добавить в письмо и справочник" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Добавить" }));
    expect(within(screen.getByRole("list", { name: "Выбранные получатели" })).getByText("Новый адресат")).toBeVisible();
    expect(addAIReferentManualRecipient).not.toHaveBeenCalled();
  });

  it("preserves manual input after a shared directory write fails and allows adding it to the letter", async () => {
    vi.mocked(addAIReferentManualRecipient).mockRejectedValue(new Error("Справочник временно недоступен"));
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    await openComposer();
    fireEvent.click(screen.getByRole("button", { name: "Указать организацию" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Организация" }), { target: { value: "Новый адресат" } });
    const input = screen.getByRole("textbox", { name: "Ввести email" });
    fireEvent.change(input, { target: { value: "office@example.org" } });
    fireEvent.click(screen.getByRole("button", { name: "Добавить в письмо и справочник" }));
    expect(await screen.findByText("Справочник временно недоступен")).toBeVisible();
    expect(screen.queryByText("Адрес сохранён в общем справочнике.")).not.toBeInTheDocument();
    expect(input).toHaveValue("office@example.org");
    fireEvent.click(screen.getByRole("button", { name: "Добавить" }));
    expect(within(screen.getByRole("list", { name: "Выбранные получатели" })).getByText("office@example.org")).toBeVisible();
  });

  it("uses a readable Windows-safe packet name", () => {
    expect(referentDownloadName('0439/26-AI — Материалы: "Навои"', "zip"))
      .toBe("0439-26-AI — Материалы Навои.zip");
  });

  it("keeps AI Referent view-only after the bot lease expires", async () => {
    vi.mocked(loadAIReferentAuthority).mockResolvedValue({
      writable: false, mode: "replay_required", leaseUntil: "2026-09-25T10:00:00Z",
      detail: "Связь с роботом потеряна. Доступен только просмотр.",
    });
    render(<FluentProvider theme={workspaceTheme}><AIReferentView
      token="token" people={[]} canCreate focusRequestId="letter-1"
    /></FluentProvider>);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Доступен только просмотр"));
    expect(screen.queryByRole("button", { name: "Новое письмо" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Согласовать" })).not.toBeInTheDocument();
    expect(actOnAIReferentLetter).not.toHaveBeenCalled();
  });

  it("accepts dropped DOCX and blocks saving until the robot finishes", async () => {
    vi.mocked(checkAIReferentDocument).mockResolvedValue({ id: "check", status: "pending", reviewerKeys: [], detail: "" });
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    await openComposer();
    const input = screen.getByLabelText("Выбрать основной документ DOCX");
    const zone = input.closest("label")!;
    const file = new File(["PK"], "Letter.docx");
    fireEvent.drop(zone, { dataTransfer: { files: [file] } });
    await waitFor(() => expect(checkAIReferentDocument).toHaveBeenCalledWith("token", file, "delivery"));
    expect(screen.getByRole("button", { name: "Сохранить черновик" })).toBeDisabled();
    expect(screen.getByText(/Подождите: робот проверяет/)).toBeInTheDocument();
    const attachment = new File(["PDF"], "Appendix.pdf");
    fireEvent.drop(screen.getByLabelText("Выбрать дополнительные вложения").closest("label")!, { dataTransfer: { files: [attachment] } });
    expect(screen.getByText("Appendix.pdf")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Заменить вложение Appendix.pdf"), { target: { files: [new File(["PDF"], "Revised.pdf")] } });
    expect(screen.getByText("Revised.pdf")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Удалить вложение Revised.pdf" }));
    expect(screen.queryByText("Revised.pdf")).not.toBeInTheDocument();
  });

  it("reopens selected primary and additional documents without creating or uploading a letter", async () => {
    vi.mocked(checkAIReferentDocument).mockResolvedValue({ id: "check", status: "pending", reviewerKeys: [], detail: "" });
    vi.mocked(previewAIReferentLocalFile).mockResolvedValue({ kind: "word", blocks: [{ kind: "paragraph", text: "Просмотр выбранного оригинала", rows: [] }], sheets: [], sheetIndex: 0, rowOffset: 0, totalRows: 0, rows: [], truncated: false });
    vi.mocked(createAIReferentLetter).mockClear();
    vi.mocked(uploadWorkspaceAttachment).mockClear();
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    await openComposer();
    const primary = new File(["PK"], "selected.docx");
    const additional = new File(["PK"], "appendix.docx");
    fireEvent.change(screen.getByLabelText("Выбрать основной документ DOCX"), { target: { files: [primary] } });
    fireEvent.change(screen.getByLabelText("Выбрать дополнительные вложения"), { target: { files: [additional] } });
    expect(previewAIReferentLocalFile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Открыть выбранное письмо selected.docx" }));
    // The real viewer is lazy-loaded; wait for its content, including a cold worker import.
    expect(await screen.findByText("Просмотр выбранного оригинала", {}, { timeout: 5_000 })).toBeInTheDocument();
    // Model browser autofocus: JSDOM has no geometry for Tabster's modal focus search.
    act(() => document.querySelector<HTMLButtonElement>(".file-viewer-header button")?.focus());
    expect(previewAIReferentLocalFile).toHaveBeenLastCalledWith("token", primary, 0, 0, expect.any(AbortSignal));
    fireEvent.click(await screen.findByRole("button", { name: "Закрыть просмотрщик" }));
    act(() => document.querySelector<HTMLInputElement>('.ai-referent-form-dialog input[placeholder="Если пропустить — будет автоматически поставлен исходящий номер"]')?.focus());
    expect(screen.getByRole("button", { name: "Открыть выбранное письмо selected.docx" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Просмотреть выбранное вложение appendix.docx" }));
    expect(await screen.findByText("Просмотр выбранного оригинала", {}, { timeout: 5_000 })).toBeInTheDocument();
    expect(previewAIReferentLocalFile).toHaveBeenLastCalledWith("token", additional, 0, 0, expect.any(AbortSignal));
    expect(createAIReferentLetter).not.toHaveBeenCalled();
    expect(uploadWorkspaceAttachment).not.toHaveBeenCalled();
  });

  it("shows failed checks, retries them and removes the checking message on success", async () => {
    vi.mocked(checkAIReferentDocument).mockResolvedValueOnce({ id: "check", status: "failed", reviewerKeys: [], detail: "Обратитесь к IT-специалисту." })
      .mockResolvedValueOnce({ id: "check", status: "passed", reviewerKeys: ["askar"], detail: "" });
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    await openComposer();
    fireEvent.change(screen.getByLabelText("Выбрать основной документ DOCX"), { target: { files: [new File(["PK"], "letter.docx")] } });
    expect(await screen.findByText("Обратитесь к IT-специалисту.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Сохранить черновик" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Повторить проверку" }));
    await waitFor(() => expect(checkAIReferentDocument).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Сохранить черновик" })).toBeEnabled(), { timeout: 5000 });
    expect(screen.queryByText(/Подождите: робот проверяет/)).not.toBeInTheDocument();
    expect(screen.getByText("С письмом всё в порядке.")).toBeInTheDocument();
  });

  it("keeps a valid DOCX as draft but blocks a mismatching signer", async () => {
    vi.mocked(loadAIReferentReviewers).mockResolvedValue(reviewerCatalog);
    vi.mocked(checkAIReferentDocument).mockResolvedValue({ id: "check", status: "passed", reviewerKeys: ["askar"], detail: "" });
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    await openComposer();
    const reviewer = screen.getByRole("combobox", { name: "Согласующий" });
    await waitFor(() => expect(reviewer).toBeEnabled());
    fireEvent.change(reviewer, { target: { value: "user-2" } });
    fireEvent.change(screen.getByLabelText("Выбрать основной документ DOCX"), { target: { files: [new File(["PK"], "askar.docx")] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("В DOCX не найдено место для подписи выбранного руководителя.");
    expect(screen.queryByText("С письмом всё в порядке.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Отправить на согласование" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Сохранить черновик" })).toBeEnabled();
    expect(actOnAIReferentLetter).not.toHaveBeenCalled();
  });

  it("loads reviewers from Incoming, reports failure and retries without changing tabs", async () => {
    vi.mocked(loadAIReferentReviewers).mockRejectedValue(new Error("Список временно недоступен"));
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    await openComposer();
    expect(await screen.findByText("Список временно недоступен")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Согласующий" })).toBeDisabled();
    vi.mocked(loadAIReferentReviewers).mockResolvedValue(reviewerCatalog);
    fireEvent.click(screen.getByRole("button", { name: "Обновить согласующих" }));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Согласующий" })).toBeEnabled());
    const reviewer = screen.getByRole("combobox", { name: "Согласующий" });
    // Popup focus/layout is exercised in the real-browser smoke test.
    fireEvent.change(reviewer, { target: { value: "user-2" } });
    expect(reviewer).toHaveTextContent("Умид Ражабов");
  });

  it.each([["office@example.test", "Webmail"], ["  office@EXAT.UZ  ", "E-XAT"]])(
    "shows the destination channel for %s in the recipient list",
    async (address, selectedChannel) => {
      render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
      await openComposer();
      fireEvent.change(screen.getByRole("textbox", { name: "Ввести email" }), { target: { value: address } });
      fireEvent.click(screen.getByRole("button", { name: "Добавить" }));
      expect(within(screen.getByRole("list", { name: "Выбранные получатели" })).getByText(selectedChannel)).toBeVisible();
      expect(screen.queryByRole("combobox", { name: "Канал отправки" })).not.toBeInTheDocument();
    },
  );

  it.each(["draft", "submit", "submit-error"])("saves documents before optional submission (%s)", async (mode) => {
    const submit = mode !== "draft";
    vi.mocked(loadAIReferentReviewers).mockResolvedValue(reviewerCatalog);
    vi.mocked(checkAIReferentDocument).mockResolvedValue(readyDraft.documentCheck!);
    vi.mocked(createAIReferentLetter).mockResolvedValue({ ...readyDraft, revision: 1 });
    vi.mocked(loadAIReferentLetter).mockResolvedValue(readyDraft);
    vi.mocked(actOnAIReferentLetter).mockResolvedValue({ ...readyDraft, status: "pending_review", canEdit: false, availableActions: [], revision: 4 });
    if (mode === "submit-error") vi.mocked(actOnAIReferentLetter).mockRejectedValue(new Error("Согласование временно недоступно"));
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    await openComposer();
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Согласующий" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Указать организацию" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Организация" }), { target: { value: "Партнёр" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Ввести email" }), { target: { value: "office@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Добавить" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Согласующий" }), { target: { value: "user-2" } });
    const file = new File(["PK"], "letter.docx");
    fireEvent.change(screen.getByLabelText("Выбрать основной документ DOCX"), { target: { files: [file] } });
    const attachment = new File(["PDF"], "appendix.pdf");
    fireEvent.change(screen.getByLabelText("Выбрать дополнительные вложения"), { target: { files: [attachment] } });
    await screen.findByText("С письмом всё в порядке.");
    const action = await screen.findByRole("button", { name: submit ? "Отправить на согласование" : "Сохранить черновик" });
    fireEvent.click(action);
    fireEvent.click(action);
    await waitFor(() => expect(uploadWorkspaceAttachment).toHaveBeenCalledTimes(2));
    expect(createAIReferentLetter).toHaveBeenCalledTimes(1);
    expect(createAIReferentLetter).toHaveBeenCalledWith("token", expect.objectContaining({ route: "webmail", reviewerUserId: "user-2", recipientAddress: "office@example.test" }));
    if (submit) {
      await waitFor(() => expect(actOnAIReferentLetter).toHaveBeenCalledTimes(1));
      expect(actOnAIReferentLetter).toHaveBeenCalledWith("token", expect.objectContaining({ revision: 3 }), "submit", "", expect.any(String));
      expect(vi.mocked(uploadWorkspaceAttachment).mock.invocationCallOrder.at(-1)).toBeLessThan(vi.mocked(actOnAIReferentLetter).mock.invocationCallOrder[0]!);
      if (mode === "submit-error") {
        expect(await screen.findAllByText("Согласование временно недоступно")).not.toHaveLength(0);
        await focusSavedDetail();
        expect(screen.getByRole("button", { name: "Редактировать" })).toBeEnabled();
        expect(screen.getByRole("button", { name: "Отправить на согласование" })).toBeEnabled();
      }
    } else {
      await focusSavedDetail();
      await screen.findByRole("button", { name: "Редактировать" });
      expect(actOnAIReferentLetter).not.toHaveBeenCalled();
    }
  });

  it("explains a blocked draft and keeps submission unavailable without bypassing preflight", async () => {
    const letter = { ...readyDraft, availableActions: ["cancel"] as const, submissionBlockReason: "В DOCX нет подписи выбранного руководителя." };
    vi.mocked(loadAIReferentLetter).mockResolvedValue(letter);
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate focusRequestId="letter-1" /></FluentProvider>);
    expect(await screen.findByText(letter.submissionBlockReason)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Отправить на согласование" })).toBeDisabled();
    for (const tab of ["Документы · 0", "История · 0", "Обзор"]) {
      fireEvent.click(screen.getByRole("tab", { name: tab }));
      expect(screen.getByRole("button", { name: "Редактировать" }).closest(".ai-referent-detail-content")).toBeNull();
    }
    expect(actOnAIReferentLetter).not.toHaveBeenCalled();
  });

  it.each([false, true])("shows stored documents in edit mode without reuploading them (replace=%s)", async (replace) => {
    const letter: AIReferentLetter = { ...readyDraft, attachments: [
      { id: "primary", ownerId: readyDraft.id, ownerType: "ai_referent_letter", fileName: "Saved.docx", contentType: "application/octet-stream", byteSize: 50, sha256: "hash", uploadedByUserId: "user-1", documentRole: "primary", createdAt: readyDraft.createdAt },
      { id: "additional", ownerId: readyDraft.id, ownerType: "ai_referent_letter", fileName: "Appendix.pdf", contentType: "application/pdf", byteSize: 50, sha256: "hash2", uploadedByUserId: "user-1", documentRole: "additional", createdAt: readyDraft.createdAt },
    ] };
    vi.mocked(loadAIReferentReviewers).mockResolvedValue(reviewerCatalog);
    vi.mocked(loadAIReferentLetter).mockResolvedValue(letter);
    vi.mocked(updateAIReferentLetter).mockResolvedValue(letter);
    vi.mocked(checkAIReferentDocument).mockResolvedValue(readyDraft.documentCheck!);
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate focusRequestId="letter-1" /></FluentProvider>);
    const edit = await screen.findByRole("button", { name: "Редактировать" });
    act(() => edit.focus());
    fireEvent.click(edit);
    const subject = await screen.findByPlaceholderText("Если пропустить — будет автоматически поставлен исходящий номер");
    act(() => subject.focus());
    expect(within(screen.getByRole("list", { name: "Сохранённое письмо" })).getByText("Saved.docx")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Сохранённые вложения" })).getByText("Appendix.pdf")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Скачать Saved.docx" })).toBeEnabled();
    const file = new File(["PK"], "Replacement.docx");
    if (replace) {
      fireEvent.change(screen.getByLabelText("Выбрать основной документ DOCX"), { target: { files: [file] } });
      await screen.findByText("С письмом всё в порядке.");
      expect(screen.getByText("Будет заменено выбранным DOCX после сохранения.")).toBeInTheDocument();
    }
    fireEvent.change(subject, { target: { value: "Updated subject" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить черновик" }));
    await waitFor(() => expect(updateAIReferentLetter).toHaveBeenCalledWith("token", "letter-1", expect.objectContaining({ subject: "Updated subject" }), 3));
    await focusSavedDetail();
    await screen.findByRole("button", { name: "Редактировать" });
    expect(uploadWorkspaceAttachment).toHaveBeenCalledTimes(replace ? 1 : 0);
    if (replace) expect(uploadWorkspaceAttachment).toHaveBeenCalledWith("token", "ai_referent_letter", "letter-1", file, "primary", undefined, 3);
    expect(createAIReferentLetter).not.toHaveBeenCalled();
    expect(actOnAIReferentLetter).not.toHaveBeenCalled();
  });

  it("requires a preliminary reviewer for Bobur and does not wrap dropdowns in labels", async () => {
    vi.mocked(loadAIReferentReviewers).mockResolvedValue({ revision: 1, updatedAt: "2026-09-25", runtimes: [], reviewers: [
      { key: "bobur", userId: "bobur", username: "bobur", fullName: "Бобур", telegramId: null, enabled: true, canApprove: true, suggestedUsername: "bobur", label: "Бобур", accountActive: true },
      { key: "askar", userId: "askar", username: "askar", fullName: "Аскар", telegramId: null, enabled: true, canApprove: true, suggestedUsername: "askar", label: "Аскар", accountActive: true },
    ] });
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    fireEvent.click(await screen.findByRole("tab", { name: "Исходящие" }));
    await waitFor(() => expect(loadAIReferentReviewers).toHaveBeenCalled());
    await openComposer();
    const reviewer = screen.getByRole("combobox", { name: "Согласующий" });
    fireEvent.change(reviewer, { target: { value: "bobur" } });
    expect(screen.getByRole("combobox", { name: /Предварительный согласующий/ })).toHaveTextContent("Выберите предварительного согласующего");
    expect(screen.queryByRole("option", { name: "Только Бобур" })).not.toBeInTheDocument();
    expect(reviewer.closest("label")).toBeNull();
  });

  it("opens a notification target and requires a reason before returning a letter", async () => {
    vi.mocked(actOnAIReferentLetter).mockRejectedValue(new Error("Письмо уже изменилось"));
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate focusRequestId="letter-1" /></FluentProvider>);
    const comment = await screen.findByLabelText("Комментарий к решению");
    // JSDOM has no layout for Tabster's initial focus search; model the user's focus.
    comment.focus();
    const action = await screen.findByRole("button", { name: "Вернуть на доработку" });
    expect(action).toBeEnabled();
    fireEvent.click(action);
    const reason = screen.getByRole("textbox", { name: "Причина возврата на доработку" });
    expect(reason).toHaveFocus();
    const confirm = screen.getByRole("button", { name: "Подтвердить возврат" });
    expect(confirm).toBeDisabled();
    expect(actOnAIReferentLetter).not.toHaveBeenCalled();
    fireEvent.change(reason, { target: { value: "  " } });
    expect(confirm).toBeDisabled();
    fireEvent.change(reason, { target: { value: "Уточните адрес" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(actOnAIReferentLetter).toHaveBeenCalledWith("token", expect.objectContaining({ id: "letter-1", revision: 2 }), "return_for_revision", "Уточните адрес", expect.any(String), undefined));
    expect(await screen.findAllByText("Письмо уже изменилось")).not.toHaveLength(0);
    expect(comment).toHaveValue("Уточните адрес");
    expect(reason).toHaveValue("Уточните адрес");
    expect(reason).toBeEnabled();
  });

  it("lets the chairman's preliminary reviewer return a letter from the team dialog", async () => {
    const letter: AIReferentLetter = { ...registry.letters[0]!, reviewerUserId: "askar", reviewerName: "Аскар", initialReviewerUserId: "askar", finalReviewerUserId: "bobur", finalReviewerName: "Бобур" };
    vi.mocked(loadAIReferentLetter).mockResolvedValue(letter);
    vi.mocked(actOnAIReferentLetter).mockResolvedValue({ ...letter, status: "needs_revision", revision: 3, availableActions: [] });
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate={false} dialogOnly focusRequestId="letter-1" /></FluentProvider>);
    const action = await screen.findByRole("button", { name: "Вернуть на доработку" });
    await waitFor(() => expect(screen.getByText(/Аскар → Бобур → отправитель/)).toBeInTheDocument());
    fireEvent.click(action);
    const reason = screen.getByRole("textbox", { name: "Причина возврата на доработку" });
    fireEvent.change(reason, { target: { value: "Уточните содержание письма" } });
    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
    expect(actOnAIReferentLetter).not.toHaveBeenCalled();
    expect(action).toHaveFocus();
    fireEvent.click(action);
    expect(screen.getByRole("textbox", { name: "Причина возврата на доработку" })).toHaveValue("Уточните содержание письма");
    fireEvent.click(screen.getByRole("button", { name: "Подтвердить возврат" }));
    await waitFor(() => expect(actOnAIReferentLetter).toHaveBeenCalledExactlyOnceWith("token", letter, "return_for_revision", "Уточните содержание письма", expect.any(String), undefined));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Подтвердить возврат" })).not.toBeInTheDocument());
    expect(screen.getByText("На доработке", { selector: ".ai-referent-status" })).toBeInTheDocument();
  });

  it("requires a written reason and explicit confirmation for final rejection", async () => {
    const letter: AIReferentLetter = { ...registry.letters[0]!, availableActions: ["approve", "return_for_revision", "reject"] };
    vi.mocked(loadAIReferentLetter).mockResolvedValue(letter);
    vi.mocked(actOnAIReferentLetter).mockRejectedValue(new Error("Письмо уже изменилось"));
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate focusRequestId="letter-1" /></FluentProvider>);
    const comment = await screen.findByLabelText("Комментарий к решению");
    act(() => comment.focus());
    const reject = screen.getByRole("button", { name: "Отклонить" });
    expect(reject).toBeDisabled();
    expect(screen.getByRole("button", { name: "Вернуть на доработку" })).toBeVisible();
    fireEvent.change(comment, { target: { value: "Письмо потеряло актуальность" } });
    fireEvent.click(reject);
    expect(actOnAIReferentLetter).not.toHaveBeenCalled();
    expect(screen.getByText(/Отклонить письмо окончательно/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Подтвердить" }));
    await waitFor(() => expect(actOnAIReferentLetter).toHaveBeenCalledWith(
      "token", expect.objectContaining({ id: "letter-1", revision: 2 }), "reject",
      "Письмо потеряло актуальность", expect.any(String), undefined,
    ));
    expect(await screen.findAllByText("Письмо уже изменилось")).not.toHaveLength(0);
    expect(comment).toHaveValue("Письмо потеряло актуальность");
  });

  it("shows the final rejection reason and no further approval actions", async () => {
    const letter: AIReferentLetter = { ...registry.letters[0]!, status: "rejected", availableActions: [],
      events: [{ id: "rejection", eventType: "letter.reject", actorName: "Согласующий", fromStatus: "pending_review", toStatus: "rejected", comment: "Письмо потеряло актуальность", createdAt: "2026-11-03T10:00:00Z" }] };
    vi.mocked(loadAIReferentLetter).mockResolvedValue(letter);
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate focusRequestId="letter-1" /></FluentProvider>);
    expect(await screen.findByText("Письмо отклонено. Согласование завершено.")).toBeVisible();
    expect(screen.getByText("Письмо потеряло актуальность")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Согласовать" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Вернуть на доработку" })).not.toBeInTheDocument();
  });

  it("lets an administrator replace the document without asking a reviewer again", async () => {
    const letter: AIReferentLetter = { ...registry.letters[0]!, status: "operator_revision",
      revision: 12, canReplaceDocument: true, canEdit: false, availableActions: [],
      displayNumber: "0441/26-AI" };
    vi.mocked(loadAIReferentLetter).mockResolvedValue(letter);
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate focusRequestId="letter-1" /></FluentProvider>);
    const input = await screen.findByLabelText("Новый документ администратора");
    input.focus();
    const pdf = new File(["%PDF-1.4 replacement"], "corrected.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [pdf] } });
    vi.mocked(loadAIReferentLetter).mockResolvedValue({ ...letter, revision: 13, availableActions: ["prepare_replacement"] });
    vi.mocked(uploadWorkspaceAttachment).mockResolvedValue({ id: "replacement", ownerType: "ai_referent_letter", ownerId: letter.id, fileName: pdf.name, contentType: pdf.type, byteSize: pdf.size, sha256: "a".repeat(64), documentRole: "primary", uploadedByUserId: "admin", createdAt: "2026-09-24T12:00:00Z" });
    fireEvent.click(screen.getByRole("button", { name: "Загрузить замену" }));
    await waitFor(() => expect(uploadWorkspaceAttachment).toHaveBeenCalledWith("token", "ai_referent_letter", letter.id, pdf, "primary", undefined, 12));
    const apply = await screen.findByRole("button", { name: "Применить замену без согласования" });
    fireEvent.click(apply);
    expect(actOnAIReferentLetter).not.toHaveBeenCalled();
    vi.mocked(actOnAIReferentLetter).mockResolvedValue({ ...letter, revision: 14, status: "queued", availableActions: [], canReplaceDocument: false });
    fireEvent.click(screen.getByRole("button", { name: "Подтвердить" }));
    await waitFor(() => expect(actOnAIReferentLetter).toHaveBeenCalledWith("token", expect.objectContaining({ revision: 13 }), "prepare_replacement", "", expect.any(String), undefined));
    expect(screen.queryByRole("button", { name: "Отправить на согласование" })).not.toBeInTheDocument();
  });

  it("requires external delivery verification and confirmation for an administrative retry", async () => {
    const letter: AIReferentLetter = { ...registry.letters[0]!, status: "failed", revision: 7,
      displayNumber: "0487/26-AI", recipientAddress: "office@example.test",
      availableActions: ["retry_failed_delivery"], canEdit: false };
    vi.mocked(loadAIReferentLetter).mockResolvedValue(letter);
    vi.mocked(actOnAIReferentLetter).mockRejectedValue(new Error("Результат отправки требует сверки"));
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate={false} canAdmin focusRequestId="letter-1" /></FluentProvider>);
    const comment = await screen.findByRole("textbox", { name: "Результат проверки доставки" });
    act(() => comment.focus());
    const retry = screen.getByRole("button", { name: "Повторить после ошибки" });
    expect(retry).toBeDisabled();
    fireEvent.change(comment, { target: { value: "В отправленных Webmail письма нет, журнал проверен" } });
    fireEvent.click(retry);
    expect(actOnAIReferentLetter).not.toHaveBeenCalled();
    const confirmation = screen.getByRole("group", { name: "Подтверждение действия" });
    expect(confirmation).toHaveTextContent("0487/26-AI");
    expect(confirmation).toHaveTextContent("office@example.test");
    expect(confirmation).toHaveTextContent("без нового согласования");
    expect(confirmation).toHaveTextContent("робот может отправить письмо адресату");
    fireEvent.click(within(confirmation).getByRole("button", { name: "Подтвердить" }));
    await waitFor(() => expect(actOnAIReferentLetter).toHaveBeenCalledWith("token", letter,
      "retry_failed_delivery", "В отправленных Webmail письма нет, журнал проверен", expect.any(String), undefined));
    expect(await within(confirmation).findByRole("alert")).toHaveTextContent("Результат отправки требует сверки");
    expect(comment).toHaveValue("В отправленных Webmail письма нет, журнал проверен");
    expect(screen.queryByRole("button", { name: "Отправить на согласование" })).not.toBeInTheDocument();
  });

  it("explains a blocked retry instead of offering a duplicate send", async () => {
    vi.mocked(loadAIReferentLetter).mockResolvedValue({ ...registry.letters[0]!, status: "failed",
      availableActions: [], retryBlockReason: "Робот уже подтвердил отправку. Повтор заблокирован." });
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate={false} canAdmin focusRequestId="letter-1" /></FluentProvider>);
    expect(await screen.findByText("Робот уже подтвердил отправку. Повтор заблокирован.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Повторить после ошибки" })).not.toBeInTheDocument();
    expect(actOnAIReferentLetter).not.toHaveBeenCalled();
  });

  it("opens the incoming packet and offers retry without pretending files exist", async () => {
    vi.mocked(loadAIReferentPacket).mockRejectedValueOnce(new Error("Хранилище недоступно"))
      .mockResolvedValue({ files: [] });
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    const opener = await screen.findByRole("button", { name: "Пакет документов" });
    opener.focus();
    fireEvent.click(opener);
    (await screen.findByLabelText("Закрыть пакет")).focus();
    expect(await screen.findByText("Хранилище недоступно")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Скачать пакет ZIP" })).toBeDisabled();
    const packet = await screen.findByRole("dialog", { name: "Пакет документов" });
    fireEvent.click(await within(packet).findByRole("button", { name: "Обновить" }));
    expect(await screen.findByText("Робот ещё не передал файлы этого письма.")).toBeInTheDocument();
    expect(loadAIReferentPacket).toHaveBeenLastCalledWith("token", "incoming", "incoming-1");
    fireEvent.keyDown(within(packet).getByRole("button", { name: "Закрыть пакет" }), { key: "Escape", code: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Пакет документов" })).not.toBeInTheDocument());
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("retains loaded incoming rows during background refresh without a page preloader", async () => {
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    await screen.findByText("Входящее письмо");
    vi.mocked(loadAIReferentIncomingRegistry).mockImplementationOnce(() => new Promise(() => {}));
    fireEvent.click(screen.getByRole("button", { name: "Обновить" }));
    await waitFor(() => expect(screen.getByRole("region", { name: "Реестр входящих писем" })).toHaveAttribute("aria-busy", "true"));
    expect(screen.getByText("Входящее письмо")).toBeVisible();
    expect(screen.queryByRole("status", { name: "Загружаем входящие письма" })).toBeNull();
  });

  it("keeps confirmed empty incoming mail on refresh rather than flashing fake table rows", async () => {
    vi.mocked(loadAIReferentIncomingRegistry).mockResolvedValueOnce({ ...incomingRegistry, letters: [], filteredCount: 0, totalCount: 0 });
    const { container } = render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    const empty = await screen.findByRole("heading", { name: "Входящих писем пока нет" });
    vi.mocked(loadAIReferentIncomingRegistry).mockImplementationOnce(() => new Promise(() => {}));
    fireEvent.click(screen.getByRole("button", { name: "Обновить" }));
    expect(empty).toBeVisible();
    expect(container.querySelector(".ws-skeleton-table-body")).toBeNull();
  });

  it("uses the real incoming registry header and four columns while the initial request is pending", async () => {
    vi.mocked(loadAIReferentIncomingRegistry).mockImplementationOnce(() => new Promise(() => {}));
    const { container } = render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    const region = await screen.findByRole("region", { name: "Реестр входящих писем" });
    expect(region).toHaveAttribute("data-skeleton-frame");
    expect(within(region).getAllByRole("columnheader").map(cell => cell.textContent)).toEqual(["Входящий №", "Отправитель и тема", "Документы", "Статус"]);
    expect(container.querySelectorAll(".ai-incoming-table tbody tr:first-child td")).toHaveLength(4);
    expect(container.querySelector(".ai-incoming-table tbody")).toHaveAttribute("data-skeleton-deferred");
    expect(screen.queryByRole("heading", { name: "Входящих писем пока нет" })).toBeNull();
    await waitFor(() => expect(loadAIReferentIncomingRegistry).toHaveBeenCalled());
  });

  it("keeps incoming pagination above the list and resets it when filtering", async () => {
    vi.mocked(loadAIReferentIncomingRegistry).mockResolvedValue({ ...incomingRegistry, filteredCount: 260 });
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    await screen.findByText("Входящее письмо");
    const pages = screen.getByRole("group", { name: "Страницы входящих писем" });
    expect(pages.closest(".ai-referent-list-bar")).not.toBeNull();
    expect(pages.compareDocumentPosition(screen.getByRole("region", { name: "Реестр входящих писем" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: "Пакет документов" })).toHaveTextContent("2 файла");
    fireEvent.click(within(pages).getByRole("button", { name: "Далее" }));
    await waitFor(() => expect(loadAIReferentIncomingRegistry).toHaveBeenLastCalledWith("token", expect.objectContaining({ offset: 100 }), expect.any(AbortSignal)));
    fireEvent.click(screen.getByRole("button", { name: /требуют внимания/ }));
    await waitFor(() => expect(loadAIReferentIncomingRegistry).toHaveBeenLastCalledWith("token", expect.objectContaining({ offset: 0, category: "attention" }), expect.any(AbortSignal)));
  });

  it("shows incoming letters from the robot and keeps the outgoing register available", async () => {
    render(
      <FluentProvider theme={workspaceTheme}>
        <AIReferentView token="token" people={[]} canCreate />
      </FluentProvider>,
    );

    expect(screen.getByRole("heading", { name: "AI Referent" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Входящее письмо")).toBeInTheDocument());
    expect(screen.getByText(/Организация-отправитель · Ответственный:/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Excel-журнал/ })).toBeEnabled();
    const incomingRefresh = screen.getByRole("button", { name: "Обновить" });
    expect(incomingRefresh.closest(".ai-referent-toolbar-actions")).not.toBeNull();
    expect(incomingRefresh.closest(".ai-referent-register-tools")?.parentElement).toHaveClass("ai-referent-register-bar");

    fireEvent.click(screen.getByRole("tab", { name: "Исходящие" }));
    await waitFor(() => expect(screen.getByText("Ответ партнёру")).toBeInTheDocument());
    expect(screen.getByText("Организация-получатель")).toBeInTheDocument();
    expect(screen.getAllByText("На согласовании")).not.toHaveLength(0);
    const registerBar = screen.getByRole("tablist", { name: "Реестры корреспонденции" }).parentElement;
    const header = screen.getByRole("heading", { name: "AI Referent" }).closest("header");
    const newLetter = screen.getByRole("button", { name: /Новое письмо/ });
    const signOnly = screen.getByRole("button", { name: "На подпись" });
    expect(newLetter).toBeEnabled();
    expect(newLetter.closest(".ai-referent-register-actions")?.parentElement).toBe(header);
    expect(signOnly.closest(".ai-referent-register-actions")?.parentElement).toBe(header);
    expect(registerBar).not.toContainElement(newLetter);
    const outgoingRefresh = screen.getByRole("button", { name: "Обновить" });
    expect(outgoingRefresh.closest(".ai-referent-toolbar-actions")).not.toBeNull();
    expect(outgoingRefresh.closest(".ai-referent-register-tools")?.parentElement).toHaveClass("ai-referent-register-bar");
    expect(outgoingRefresh.closest(".ai-referent-header-actions")).toBeNull();
  });

  it("uses the summary cards as the only incoming filters and keeps their totals stable", async () => {
    vi.mocked(loadAIReferentIncomingRegistry).mockImplementation(async (_token, options) => ({
      ...incomingRegistry,
      letters: options?.category === "attention" ? [] : incomingRegistry.letters,
      filteredCount: options?.category === "attention" ? 0 : 1,
    }));
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate /></FluentProvider>);
    const totalCard = await screen.findByRole("button", { name: /всего входящих/ });
    await waitFor(() => expect(totalCard).toHaveTextContent("1"));
    expect(screen.queryByRole("button", { name: "Все" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /требуют внимания/ }));
    await waitFor(() => expect(loadAIReferentIncomingRegistry).toHaveBeenCalledWith(
      "token", expect.objectContaining({ category: "attention" }), expect.any(AbortSignal),
    ));
    expect(totalCard).toHaveTextContent("1");
    expect(screen.getByText("Страница 1 · Найдено 0")).toBeInTheDocument();
  });

  it("opens a saved DOCX through the letter route without requiring a global attachment callback", async () => {
    const attachment = { id: "original-1", ownerType: "ai_referent_letter" as const, ownerId: "letter-1", fileName: "original.docx", contentType: "application/docx", byteSize: 1024, sha256: "a".repeat(64), documentRole: "primary" as const, uploadedByUserId: "user-1", createdAt: "2026-09-22T08:00:00Z" };
    vi.mocked(loadAIReferentLetter).mockResolvedValue({ ...registry.letters[0]!, attachments: [attachment] });
    vi.mocked(previewAIReferentPacketFile).mockResolvedValue(new Blob(["%PDF-1.7"], { type: "application/pdf" }));
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate={false} focusRequestId="letter-1" /></FluentProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Открыть в Workspace" }));
    await screen.findByTestId("letter-preview-pdf");
    expect(previewAIReferentPacketFile).toHaveBeenCalledWith("token", "outgoing", "letter-1", expect.objectContaining({ id: "original-1", source: "attachment" }), 0, 0, expect.any(AbortSignal));
  });

  it("previews the linked original before the reviewer explicitly approves signing", async () => {
    const attachment = { id: "original-1", ownerType: "ai_referent_letter" as const, ownerId: "letter-1", fileName: "original.docx", contentType: "application/docx", byteSize: 1024, sha256: "a".repeat(64), documentRole: "primary" as const, uploadedByUserId: "user-1", createdAt: "2026-09-22T08:00:00Z" };
    const letter: AIReferentLetter = { ...registry.letters[0]!, workflowKind: "sign_only", attachments: [attachment] };
    vi.mocked(loadAIReferentLetter).mockResolvedValue(letter);
    vi.mocked(previewAIReferentPacketFile).mockResolvedValue(new Blob(["%PDF-1.7"], { type: "application/pdf" }));
    vi.mocked(actOnAIReferentLetter).mockResolvedValue({ ...letter, status: "queued", revision: 3, availableActions: [] });
    render(<FluentProvider theme={workspaceTheme}>
      <AIReferentView token="token" people={[]} canCreate={false} focusRequestId={letter.id} focusAttachmentId={attachment.id} />
    </FluentProvider>);
    await screen.findByTestId("letter-preview-pdf");
    expect(previewAIReferentPacketFile).toHaveBeenCalledWith("token", "outgoing", letter.id, expect.objectContaining({ id: attachment.id, source: "attachment" }), 0, 0, expect.any(AbortSignal));
    expect(actOnAIReferentLetter).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Закрыть просмотрщик" }));
    fireEvent.click(await screen.findByRole("button", { name: "Одобрить подпись" }));
    await waitFor(() => expect(actOnAIReferentLetter).toHaveBeenCalledExactlyOnceWith("token", letter, "approve", "", expect.any(String), undefined));
    expect(screen.queryByTestId("letter-preview-pdf")).not.toBeInTheDocument();
  });

  it("opens only the published final PDF and reports when it is not available", async () => {
    const pdf = { id: "signed-1", source: "packet" as const, name: "signed.pdf", byteSize: 1024, sha256: "a".repeat(64), createdAt: "2026-09-22T08:00:00Z" };
    vi.mocked(loadAIReferentLetter).mockResolvedValue({ ...registry.letters[0]!, finalPdfFileId: "signed-1" });
    vi.mocked(loadAIReferentPacket).mockResolvedValueOnce({ files: [] }).mockResolvedValue({ files: [pdf] });
    vi.mocked(downloadAIReferentPacket).mockResolvedValue(new Blob(["%PDF-1.7"], { type: "application/pdf" }));
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate={false} focusRequestId="letter-1" /></FluentProvider>);
    const detail = await screen.findByRole("dialog", { name: /Ответ партнёру/ });
    fireEvent.click(within(detail).getByRole("button", { name: "Открыть в Workspace" }));
    expect(await within(detail).findByRole("alert")).toHaveTextContent("Итоговый PDF ещё недоступен");
    expect(downloadAIReferentPacket).not.toHaveBeenCalled();
    fireEvent.click(within(detail).getByRole("button", { name: "Открыть в Workspace" }));
    await screen.findByTestId("letter-preview-pdf");
    expect(downloadAIReferentPacket).toHaveBeenCalledWith("token", "outgoing", "letter-1", pdf, expect.any(AbortSignal));
  });

  it("prioritizes the signed letter and keeps attachments inside the packet", async () => {
    vi.mocked(loadAIReferentPacket).mockResolvedValue({ files: [] });
    const attachment = {
      id: "original-1", ownerType: "ai_referent_letter" as const,
      ownerId: "letter-1", fileName: "unsigned.docx", contentType: "application/docx",
      byteSize: 1024, sha256: "a".repeat(64), documentRole: "primary" as const,
      uploadedByUserId: "user-1", createdAt: "2026-09-22T08:00:00Z",
    };
    vi.mocked(loadAIReferentLetter).mockResolvedValue({
      ...registry.letters[0]!, finalPdfFileId: "signed-1", attachments: [attachment],
    });
    render(<FluentProvider theme={workspaceTheme}><AIReferentView token="token" people={[]} canCreate focusRequestId="letter-1" /></FluentProvider>);
    const detail = await screen.findByRole("dialog", { name: /Ответ партнёру/ });
    expect(within(detail).getByRole("button", { name: "Скачать подписанное письмо" })).toBeInTheDocument();
    expect(within(detail).queryByText("unsigned.docx")).not.toBeInTheDocument();
    fireEvent.click(within(detail).getByRole("tab", { name: /Документы/ }));
    fireEvent.click(within(detail).getByRole("button", { name: "Пакет документов" }));
    const packet = await screen.findByRole("dialog", { name: "Пакет документов" });
    expect(within(packet).getByText("Организация-получатель")).toBeInTheDocument();
    expect(within(packet).queryByText("unsigned.docx")).not.toBeInTheDocument();
  });

  it("creates a sign-only request without delivery controls", async () => {
    render(<FluentProvider theme={workspaceTheme}>
      <AIReferentView token="token" people={[]} canCreate />
    </FluentProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "На подпись" }));
    const dialog = await screen.findByRole("dialog", { name: "Подписать без отправки" });
    expect(within(dialog).getByText(/каждый лист отдельным подписанным PDF/)).toBeInTheDocument();
    expect(within(dialog).queryByText("Канал отправки")).toBeNull();
    expect(within(dialog).queryByText("Второй согласующий (необязательно)")).toBeNull();
    expect(within(dialog).queryByText("Кому отправить")).toBeNull();
  });
});
