import { FluentProvider } from "@fluentui/react-components";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { disposeTabster, getTabster } from "tabster";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspacePerson } from "@yuksalish/contracts";
import LeadershipSuggestionsDialog from "./LeadershipSuggestionsDialog";
import { workspaceTheme } from "./workspace-theme";
import {
  loadLeadershipSuggestion, loadLeadershipSuggestionAccess, saveLeadershipSuggestionRecipients,
  sendLeadershipSuggestion,
} from "./workspace-api";

vi.mock("./workspace-api", () => ({
  loadLeadershipSuggestion: vi.fn(),
  loadLeadershipSuggestionAccess: vi.fn(),
  loadLeadershipSuggestions: vi.fn(),
  saveLeadershipSuggestionRecipients: vi.fn(),
  sendLeadershipSuggestion: vi.fn(),
}));

function open(initialId?: string) {
  const people = [{ id: "manager", name: "Руководитель", jobTitle: "Председатель", status: "active" }] as WorkspacePerson[];
  render(<FluentProvider theme={workspaceTheme}>
    <LeadershipSuggestionsDialog token="token" people={people} initialId={initialId} onClose={vi.fn()} />
  </FluentProvider>);
}

function clickWithFocus(control: HTMLElement) {
  act(() => control.focus());
  fireEvent.click(control);
}

beforeEach(() => vi.resetAllMocks());
afterEach(() => {
  cleanup();
  const tabster = getTabster(window);
  if (tabster) disposeTabster(tabster, true);
});

describe("Предложения руководству", () => {
  it("defaults to anonymous and lets an employee explicitly sign a second proposal", async () => {
    vi.mocked(loadLeadershipSuggestionAccess).mockResolvedValue({
      canSend: true, canReadInbox: false, recipientIds: null,
    });
    vi.mocked(sendLeadershipSuggestion).mockResolvedValue();
    open();
    const body = await screen.findByRole("textbox", { name: "Сообщение" });
    const option = screen.getByRole("checkbox", { name: "Отправить анонимно" });
    const send = screen.getByRole("button", { name: "Отправить" });
    expect(option).toBeChecked();
    expect(screen.queryByRole("button", { name: "Получатели" })).toBeNull();
    fireEvent.change(body, { target: { value: "Предложение" } });
    fireEvent.click(send);
    await screen.findByText("Предложение отправлено.");
    expect(sendLeadershipSuggestion).toHaveBeenLastCalledWith("token", "Предложение", true);
    expect(body).toHaveValue("");
    fireEvent.click(option);
    fireEvent.change(body, { target: { value: "С подписью" } });
    fireEvent.click(send);
    await waitFor(() => expect(sendLeadershipSuggestion).toHaveBeenLastCalledWith("token", "С подписью", false));
    await waitFor(() => expect(option).toBeChecked());
  });

  it("opens the exact anonymous message from a notification", async () => {
    vi.mocked(loadLeadershipSuggestionAccess).mockResolvedValue({
      canSend: true, canReadInbox: true, recipientIds: null,
    });
    vi.mocked(loadLeadershipSuggestion).mockResolvedValue({
      id: "proposal", body: "Предложение из уведомления", authorName: null,
      authorPosition: null, createdAt: "2026-12-21T07:10:00Z",
    });
    open("proposal");
    expect(await screen.findByText("Предложение из уведомления")).toBeVisible();
    expect(screen.getByText("Анонимно")).toBeVisible();
    expect(loadLeadershipSuggestion).toHaveBeenCalledWith("token", "proposal", expect.any(AbortSignal));
  });

  it("only administrators get recipient settings and can add the first recipient", async () => {
    vi.mocked(loadLeadershipSuggestionAccess).mockResolvedValue({
      canSend: false, canReadInbox: false, recipientIds: [],
    });
    vi.mocked(saveLeadershipSuggestionRecipients).mockResolvedValue(["manager"]);
    open();
    expect(await screen.findByRole("button", { name: "Отправить" })).toBeDisabled();
    clickWithFocus(await screen.findByRole("button", { name: "Получатели" }));
    clickWithFocus(await screen.findByRole("checkbox", { name: /Руководитель/ }));
    clickWithFocus(await screen.findByRole("button", { name: "Сохранить получателей" }));
    expect(await screen.findByText("Получатели сохранены.")).toBeVisible();
    expect(saveLeadershipSuggestionRecipients).toHaveBeenCalledWith("token", ["manager"]);
  });
});
