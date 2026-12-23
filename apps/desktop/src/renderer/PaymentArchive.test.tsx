import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FluentProvider } from "@fluentui/react-components";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApprovalsView } from "./ApprovalsView";
import { workspaceTheme } from "./workspace-theme";
import { photoPayment } from "./test-fixtures/profile-photo-scenarios";
import * as api from "./workspace-api";

const completed = { ...photoPayment, id: "archive-payment", title: "Архивный платёж", status: "approved" as const };
function surface(focusRequestId?: string, dialogOnly = false, onDialogClose = vi.fn()) {
  return render(<FluentProvider theme={workspaceTheme}><ApprovalsView token="qa" dialogOnly={dialogOnly} onDialogClose={onDialogClose} focusRequestId={focusRequestId} canManage={false} canCreateRequest={false} isSuperadmin={false} currentUserId="qa" people={[]} positions={[]}
    requests={[photoPayment, completed]} archiveCounts={{ completed: 1, cancelled: 0 }} calendarEvents={[]} attachments={[]} onSaveWorkflow={vi.fn()} onPublishWorkflow={vi.fn()} onCreateRequest={vi.fn()} onAction={vi.fn()} onDeleteRequest={vi.fn()} onReviseRequest={vi.fn()} onUploadAttachments={vi.fn()} onDownloadAttachment={vi.fn()} /></FluentProvider>);
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("payment archive", () => {
  it("keeps terminal records out of the board and opens a paged archive, then restores the previous presentation", async () => {
    const archive = vi.spyOn(api, "loadPaymentArchive").mockResolvedValue({ items: [completed], total: 1, offset: 0 });
    vi.spyOn(api, "loadPaymentRequestDetail").mockResolvedValue({ request: completed, attachments: [] });
    vi.spyOn(api, "loadPaymentArchiveCounts").mockResolvedValue({ completed: 1, cancelled: 0 });
    vi.spyOn(api, "loadPaymentArchiveYears").mockResolvedValue({ currentYear: 2026, totals: [
      { year: 2026, status: "completed", currency: "UZS", amount: "110000" },
    ] });
    surface();
    expect(screen.getByRole("region", { name: "Доска заявок по стадиям" }).querySelector(".column-end")).toBeNull();
    expect(within(screen.getByRole("region", { name: "Доска заявок по стадиям" })).queryByText("Архивный платёж")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Список" }));
    fireEvent.click(screen.getByRole("button", { name: /Выполненные/ }));
    expect(screen.queryByLabelText("Список заявок")).not.toBeInTheDocument();
    expect(await screen.findByText("Архивный платёж")).toBeInTheDocument();
    expect(archive).toHaveBeenCalledWith("qa", expect.objectContaining({ status: "completed", year: 2026, offset: 0 }), expect.any(AbortSignal));
    expect(await screen.findByText(/110\s000 UZS/)).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Год архива" })).toBeDisabled();
    fireEvent.click(screen.getByText("Архивный платёж"));
    expect(await screen.findByRole("dialog", { name: "Архивный платёж" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Закрыть карточку заявки" }));
    fireEvent.click(screen.getByRole("button", { name: "Все" }));
    expect(screen.getByLabelText("Список заявок")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Завершённые" }));
    await waitFor(() => expect(archive).toHaveBeenCalledWith("qa", expect.objectContaining({ status: "finished", offset: 0 }), expect.any(AbortSignal)));
  });

  it("changes the year for the total and list and shows cancelled savings separately", async () => {
    const archive = vi.spyOn(api, "loadPaymentArchive").mockResolvedValue({ items: [], total: 0, offset: 0 });
    vi.spyOn(api, "loadPaymentArchiveCounts").mockResolvedValue({ completed: 2, cancelled: 1 });
    const years = vi.spyOn(api, "loadPaymentArchiveYears").mockResolvedValue({ currentYear: 2026, totals: [
      { year: 2026, status: "completed", currency: "UZS", amount: "9007199254741001" },
      { year: 2026, status: "completed", currency: "USD", amount: "120" },
      { year: 2025, status: "completed", currency: "UZS", amount: "42000" },
      { year: 2026, status: "cancelled", currency: "UZS", amount: "22000" },
    ] });
    surface();
    expect(years).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Выполненные/ }));
    expect(await screen.findByText(/9\s007\s199\s254\s741\s001 UZS/)).toBeVisible();
    expect(screen.getByText("120 USD")).toBeVisible();

    const chooser = screen.getByRole("combobox", { name: "Год архива" });
    fireEvent.click(chooser);
    fireEvent.click(await screen.findByRole("option", { name: "2025" }));
    expect(await screen.findByText(/42\s000 UZS/)).toBeVisible();
    expect(screen.queryByText("120 USD")).not.toBeInTheDocument();
    await waitFor(() => expect(archive).toHaveBeenCalledWith("qa",
      expect.objectContaining({ status: "completed", year: 2025, offset: 0 }), expect.any(AbortSignal)));

    fireEvent.click(screen.getByRole("button", { name: /Отменённые/ }));
    expect(screen.getByText("Экономия по отменённым")).toBeVisible();
    expect(screen.getByText(/22\s000 UZS/)).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Год архива" })).toBeDisabled();
    await waitFor(() => expect(archive).toHaveBeenCalledWith("qa",
      expect.objectContaining({ status: "cancelled", year: 2026, offset: 0 }), expect.any(AbortSignal)));
    expect(years).toHaveBeenCalledTimes(1);
  });

  it("shows pending and failed search counts without inventing zeroes", async () => {
    let resolveSearch!: (value: { completed: number; cancelled: number }) => void;
    const pending = new Promise<{ completed: number; cancelled: number }>((resolve) => { resolveSearch = resolve; });
    vi.spyOn(api, "loadPaymentArchiveCounts").mockImplementation(async (_token, options) => {
      if (options?.q === "поиск") return pending;
      if (options?.q === "ошибка") throw new Error("offline");
      return { completed: 8, cancelled: 2 };
    });
    surface();
    const filters = screen.getByRole("group", { name: "Фильтр заявок" });
    const archive = screen.getByRole("group", { name: "Архив заявок" });
    const finished = within(filters).getByRole("button", { name: "Завершённые" });
    const completedButton = within(archive).getByRole("button", { name: /Выполненные/ });
    const cancelledButton = within(archive).getByRole("button", { name: /Отменённые/ });
    await waitFor(() => expect(finished).toHaveTextContent("10"));
    fireEvent.change(screen.getByLabelText("Поиск заявок"), { target: { value: "поиск" } });
    expect(finished).toHaveTextContent("…");
    expect(completedButton).toHaveTextContent("…");
    expect(cancelledButton).toHaveTextContent("…");
    resolveSearch({ completed: 3, cancelled: 1 });
    await waitFor(() => expect(finished).toHaveTextContent("4"));
    expect(completedButton).toHaveTextContent("3");
    expect(cancelledButton).toHaveTextContent("1");
    fireEvent.change(screen.getByLabelText("Поиск заявок"), { target: { value: "ошибка" } });
    expect(finished).toHaveTextContent("…");
    await waitFor(() => expect(finished).toHaveTextContent("—"));
    expect(completedButton).toHaveTextContent("—");
    expect(cancelledButton).toHaveTextContent("—");
  });

  it("shows unavailable in a deep-link dialog and retries the detail request", async () => {
    let rejectFirst!: (reason: Error) => void;
    const detail = vi.spyOn(api, "loadPaymentRequestDetail").mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectFirst = reject; })).mockResolvedValueOnce({ request: { ...completed, id: "deep-link" }, attachments: [] });
    const onClose = vi.fn();
    surface("deep-link", true, onClose);
    expect(screen.getByRole("status")).toHaveTextContent("Загружаем карточку");
    rejectFirst(new Error("404"));
    expect(await screen.findByRole("dialog", { name: /Запрос недоступен/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Обновить данные" }));
    expect(await screen.findByRole("dialog", { name: "Архивный платёж" })).toBeInTheDocument();
    expect(detail).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Закрыть карточку заявки" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });
  it("closes an unavailable dialog and ignores an aborted late detail", async () => {
    let resolve!: (value: { request: typeof completed; attachments: [] }) => void;
    const detail = vi.spyOn(api, "loadPaymentRequestDetail").mockImplementation(() => new Promise(done => { resolve = done; }));
    const onClose = vi.fn();
    const view = surface("deep-link", true, onClose);
    const signal = detail.mock.calls[0]![2]!;
    fireEvent.click(screen.getByRole("button", { name: "Закрыть" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(signal.aborted).toBe(true);
    resolve({ request: { ...completed, id: "deep-link" }, attachments: [] });
    await Promise.resolve();
    expect(screen.queryByRole("dialog", { name: "Архивный платёж" })).not.toBeInTheDocument();
    view.unmount();
  });

  it("loads a deep-linked request absent from the active set by ID", async () => {
    vi.spyOn(api, "loadPaymentRequestDetail").mockResolvedValue({ request: { ...completed, id: "deep-link" }, attachments: [] });
    vi.spyOn(api, "loadPaymentArchiveCounts").mockResolvedValue({ completed: 1, cancelled: 0 });
    surface("deep-link");
    expect(await screen.findByRole("dialog", { name: "Архивный платёж" })).toBeInTheDocument();
    expect(api.loadPaymentRequestDetail).toHaveBeenCalledWith("qa", "deep-link", expect.any(AbortSignal));
  });
});
