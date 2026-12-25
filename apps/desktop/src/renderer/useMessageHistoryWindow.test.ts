// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage, ChatMessagePage, ChatMessagePreview, WorkspaceAttachment } from "@yuksalish/contracts";
import { ApiHttpError, loadChatMessagePage, type ChatMessagePageOptions } from "./workspace-api";
import type * as WorkspaceApi from "./workspace-api";
import { MESSAGE_HISTORY_PAGE_SIZE, MESSAGE_HISTORY_WINDOW_SIZE, clearRecentMessageWindows, useMessageHistoryWindow } from "./useMessageHistoryWindow";

vi.mock("./workspace-api", async importOriginal => ({
  ...await importOriginal<typeof WorkspaceApi>(),
  loadChatMessagePage: vi.fn(),
}));

const history = Array.from({ length: 1000 }, (_, index): ChatMessage => ({
  id: `message-${index}`, chatId: "dialog", authorId: "person", body: `Text ${index}`, time: "10:00",
  ...(index === 999 ? { replyToMessageId: "message-45" } : {}),
  ...(index === 45 ? { isPinned: true } : {}),
}));
const pin: ChatMessagePreview = {
  id: "message-45", chatId: "dialog", authorId: "person", body: "Text 45", time: "10:00",
  createdAt: "2026-10-10T10:00:00Z", isPinned: true, pinHiddenForMe: false,
};
const fixtureAttachments = history.map((message): WorkspaceAttachment => ({
  id: `file-${message.id}`, ownerId: message.id, ownerType: "message", fileName: `${message.id}.txt`,
  byteSize: 10, contentType: "text/plain", createdAt: "2026-10-10T10:00:00Z",
  sha256: "", uploadedByUserId: "person", documentRole: "general",
}));
const request = vi.mocked(loadChatMessagePage);
const sourceMessages: readonly ChatMessage[] = [];
const sourceAttachments: readonly WorkspaceAttachment[] = [];

function simulatedPage(options: ChatMessagePageOptions = {}, records = history): ChatMessagePage {
  const { limit = MESSAGE_HISTORY_PAGE_SIZE, before, after, around, pinned, query } = options;
  const matches = records.filter(message => (!pinned || message.isPinned) && (!query || message.body.includes(query)));
  const at = (id: string) => {
    const index = matches.findIndex(message => message.id === id);
    if (index < 0) throw new ApiHttpError(404, "Not found");
    return index;
  };
  const end = before ? at(before) : matches.length;
  const start = after ? at(after) + 1 : around ? Math.max(0, Math.min(matches.length - limit, at(around) - 7)) : Math.max(0, end - limit);
  const messages = matches.slice(start, Math.min(end, start + limit));
  const ids = new Set(messages.map(message => message.id));
  return {
    messages, attachments: fixtureAttachments.filter(item => ids.has(item.ownerId)),
    hasOlder: start > 0, hasNewer: start + messages.length < matches.length,
    pins: [pin], replyPreviews: messages.some(message => message.replyToMessageId === pin.id) && !ids.has(pin.id) ? [pin] : [],
  };
}

interface Scope {
  active: boolean;
  chatId: string;
  token: string;
  query: string;
  pinned: boolean;
  revision?: number;
  initialAround?: string;
}
const defaults: Scope = { active: true, chatId: "dialog", token: "token", query: "", pinned: false };
const openHistory = (initial: Partial<Scope> = {}) => renderHook(
  (scope: Scope) => useMessageHistoryWindow({
    ...scope, paged: true, sourceMessages, sourceAttachments, onBeforeChange: vi.fn(),
    getInitialTarget: () => scope.initialAround ? { id: scope.initialAround } : undefined,
  }), { initialProps: { ...defaults, ...initial } },
);

describe("bounded chat history", () => {
  beforeEach(() => {
    request.mockReset();
    request.mockImplementation(async (_token, _chatId, options) => simulatedPage(options));
  });

  it("loads 15 latest messages, reads 1,000 in both directions and retains 30 records with their attachments", async () => {
    const { result } = openHistory();
    await waitFor(() => expect(result.current.page.messages).toHaveLength(15));
    expect(result.current.page.messages[0]?.id).toBe("message-985");
    const ids = () => result.current.page.messages.map(message => message.id);
    const page = async (kind: "older" | "newer") => {
      await act(async () => { result.current.navigate({ kind }); });
      expect(result.current.page.messages.length).toBeLessThanOrEqual(MESSAGE_HISTORY_WINDOW_SIZE);
      expect(new Set(result.current.page.attachments.map(item => item.ownerId))).toEqual(new Set(ids()));
      expect(new Set(ids()).size).toBe(ids().length);
    };
    for (let index = 0; index < 66; index++) await page("older");
    expect(result.current.page.hasOlder).toBe(false);
    expect(ids().at(0)).toBe("message-0");
    expect(ids()).not.toContain("message-999");
    for (let index = 0; index < 65; index++) await page("newer");
    expect(result.current.page.hasNewer).toBe(false);
    expect(ids().at(-1)).toBe("message-999");
    expect(ids()).not.toContain("message-0");
    expect(request.mock.calls.every(([, , options]) => options?.limit === 15)).toBe(true);
    expect(request.mock.calls[1]?.[2]?.before).toBe("message-985");
    expect(request.mock.calls[67]?.[2]?.after).toBeDefined();
  });

  it("keeps the window in place on a failed edge request and retries only on explicit action", async () => {
    const { result } = openHistory();
    await waitFor(() => expect(result.current.ready).toBe(true));
    const previous = result.current.page;
    request.mockRejectedValueOnce(new Error("Connection interrupted"));
    await act(async () => { result.current.navigate({ kind: "older" }); });
    expect(result.current.error).toBe("Не удалось загрузить сообщения");
    expect(result.current.page).toBe(previous);
    await act(async () => { await Promise.resolve(); });
    expect(request).toHaveBeenCalledTimes(2);
    await act(async () => result.current.retry());
    expect(result.current.error).toBeUndefined();
    expect(result.current.page.messages).toHaveLength(30);
    expect(request.mock.calls.at(-1)?.[2]?.before).toBe(previous.messages[0]?.id);
  });

  it("aborts and rejects late chat, search and hidden panel responses", async () => {
    const pending: { finish: (page: ChatMessagePage) => void; signal?: AbortSignal }[] = [];
    request.mockImplementation((_token, _chatId, _options, signal) => new Promise(finish => pending.push({ finish, signal })));
    const { result, rerender, unmount } = openHistory({ active: false });
    expect(request).not.toHaveBeenCalled();
    rerender(defaults);
    expect(request).toHaveBeenCalledTimes(1);
    rerender({ ...defaults, chatId: "other" });
    expect(pending[0]?.signal?.aborted).toBe(true);
    rerender({ ...defaults, chatId: "other", token: "next-session", query: "Text 98" });
    expect(pending[1]?.signal?.aborted).toBe(true);
    await act(async () => pending[1]?.finish(simulatedPage()));
    expect(result.current.page.messages).toHaveLength(0);
    await act(async () => pending[2]?.finish(simulatedPage({ query: "Text 98" })));
    expect(result.current.page.messages.every(message => message.body.includes("Text 98"))).toBe(true);
    rerender({ ...defaults, active: false });
    expect(result.current.page.messages).toHaveLength(0);
    expect(result.current.page.attachments).toHaveLength(0);
    rerender(defaults);
    unmount();
    expect(pending[3]?.signal?.aborted).toBe(true);
  });

  it("requests pinned results and jumps directly to an evicted quote or deep link", async () => {
    const { result, rerender } = openHistory({ initialAround: "message-45" });
    await waitFor(() => expect(result.current.page.messages.some(message => message.id === pin.id)).toBe(true));
    expect(request.mock.calls[0]?.[2]).toMatchObject({ around: pin.id, limit: 15 });
    await act(async () => { result.current.navigate({ kind: "latest" }); });
    expect(result.current.page.replyPreviews).toEqual([pin]);
    await act(async () => { result.current.navigate({ kind: "around", id: pin.id }); });
    expect(result.current.page.messages.some(message => message.id === pin.id)).toBe(true);
    rerender({ ...defaults, pinned: true, query: "Text" });
    await waitFor(() => expect(result.current.page.messages.map(message => message.id)).toEqual([pin.id]));
    expect(request.mock.calls.at(-1)?.[2]).toMatchObject({ pinned: true, query: "Text", limit: 15 });
  });

  it("keeps an acknowledged send visible while a stale history read is still pending", async () => {
    const { result, rerender } = openHistory({ revision: 1 });
    await waitFor(() => expect(result.current.ready).toBe(true));
    const confirmed: ChatMessage = { ...history[999]!, id: "confirmed", body: "Sent text" };
    const pending: { finish: (page: ChatMessagePage) => void; signal?: AbortSignal }[] = [];
    request.mockImplementation((_token, _chatId, _options, signal) => new Promise(finish => pending.push({ finish, signal })));
    rerender({ ...defaults, revision: 2 });
    expect(pending).toHaveLength(1);

    act(() => result.current.confirm(confirmed));
    expect(result.current.page.messages).toHaveLength(15);
    expect(result.current.page.messages.at(-1)).toEqual(confirmed);
    expect(pending[0]?.signal?.aborted).toBe(true);
    expect(pending).toHaveLength(2);
    await act(async () => pending[0]?.finish(simulatedPage()));
    expect(result.current.page.messages.at(-1)).toEqual(confirmed);
    await act(async () => pending[1]?.finish(simulatedPage({}, [...history, confirmed])));
    expect(result.current.page.messages.filter(message => message.id === confirmed.id)).toEqual([confirmed]);
  });

  it("retains the existing history window when a background response is unchanged", async () => {
    const { result, rerender } = openHistory({ revision: 1 });
    await waitFor(() => expect(result.current.ready).toBe(true));
    const { page, serial } = result.current;
    await act(async () => rerender({ ...defaults, revision: 2 }));
    expect(request).toHaveBeenCalledTimes(2);
    expect(result.current.requestKind).toBeUndefined();
    expect(result.current.page).toBe(page);
    expect(result.current.serial).toBe(serial);
  });

  it("keeps the open window through a silent session renewal", async () => {
    const { result, rerender } = openHistory();
    await waitFor(() => expect(result.current.ready).toBe(true));
    const page = result.current.page;
    rerender({ ...defaults, token: "renewed" });
    expect(result.current.page).toBe(page);
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => { result.current.navigate({ kind: "older" }); });
    expect(request.mock.calls.at(-1)?.[0]).toBe("renewed");
  });

  it("repaints a recently opened chat at once, reconciles it and forgets it on sign-out", async () => {
    clearRecentMessageWindows();
    const open = () => renderHook(() => useMessageHistoryWindow({
      ...defaults, paged: true, sourceMessages, sourceAttachments, onBeforeChange: vi.fn(), recentKey: "me:dialog",
    }));
    const first = open();
    await waitFor(() => expect(first.result.current.ready).toBe(true));
    first.unmount();
    const again = open();
    expect(again.result.current.page.messages).toHaveLength(15);
    expect(again.result.current.change).toBe("restore");
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    again.unmount();
    clearRecentMessageWindows();
    expect(open().result.current.ready).toBe(false);
  });

  it("refreshes deletions inside an older window without replacing it with recent history", async () => {
    const { result, rerender } = openHistory({ revision: 1, initialAround: "message-45" });
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => { result.current.navigate({ kind: "newer" }); });
    const deleted = result.current.page.messages[7]!;
    request.mockImplementation(async (_token, _chatId, options) => simulatedPage(options, history.filter(message => message.id !== deleted.id)));
    rerender({ ...defaults, revision: 2 });
    await waitFor(() => expect(result.current.page.messages.some(message => message.id === deleted.id)).toBe(false));
    expect(result.current.page.messages).toHaveLength(30);
    expect(result.current.page.hasNewer).toBe(true);
    expect(result.current.page.messages.some(message => message.id === "message-999")).toBe(false);
  });
});
