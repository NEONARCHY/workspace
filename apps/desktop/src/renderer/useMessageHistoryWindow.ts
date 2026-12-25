import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChatMessage, ChatMessagePage, ChatMessagePreview, WorkspaceAttachment } from "@yuksalish/contracts";
import { ApiHttpError, loadChatMessagePage, type ChatMessagePageOptions } from "./workspace-api";

export const MESSAGE_HISTORY_PAGE_SIZE = 15;
export const MESSAGE_HISTORY_WINDOW_SIZE = MESSAGE_HISTORY_PAGE_SIZE * 2;

type Direction = "older" | "newer";
type Command =
  | { kind: Direction | "latest" | "refresh" }
  | { kind: "around"; id: string; fallback?: boolean };

type WindowChange = Direction | "latest" | "around" | "refresh" | "initial" | "confirm" | "remove" | "reset";
type HistoryScope = { active: boolean; paged: boolean; token: string; chatId: string; query: string; pinned: boolean };
type StoredWindow = { scope: HistoryScope; page: ChatMessagePage; change: WindowChange; serial: number };
type RequestState = { scope: HistoryScope; command: Command; error?: string };

const emptyPage: ChatMessagePage = { messages: [], attachments: [], pins: [], replyPreviews: [], hasOlder: false, hasNewer: false };

function messageExcerpt(message: ChatMessage, attachments: readonly WorkspaceAttachment[]): ChatMessagePreview {
  const attachmentName = attachments.filter(item => item.ownerId === message.id).map(item => item.fileName).join(", ");
  return {
    id: message.id, chatId: message.chatId, authorId: message.authorId, body: message.body.slice(0, 240),
    time: message.time, createdAt: message.createdAt ?? "", pinnedAt: message.pinnedAt,
    isPinned: Boolean(message.isPinned), pinHiddenForMe: Boolean(message.pinHiddenForMe), attachmentName: attachmentName || undefined,
  };
}

function retainedPage(
  messages: readonly ChatMessage[], attachments: readonly WorkspaceAttachment[],
  pins: readonly ChatMessagePreview[], previews: readonly ChatMessagePreview[],
  hasOlder: boolean, hasNewer: boolean,
): ChatMessagePage {
  const ids = new Set(messages.map(message => message.id));
  const parentIds = new Set(messages.map(message => message.replyToMessageId).filter(id => id && !ids.has(id)));
  return {
    messages, attachments: attachments.filter(item => item.ownerType === "message" && ids.has(item.ownerId)),
    pins, replyPreviews: previews.filter(item => parentIds.has(item.id)), hasOlder, hasNewer,
  };
}

function mergePages(current: ChatMessagePage, incoming: ChatMessagePage, direction: Direction): ChatMessagePage {
  const received = new Set(incoming.messages.map(message => message.id));
  const unchanged = current.messages.filter(message => !received.has(message.id));
  const messages = direction === "older" ? [...incoming.messages, ...unchanged] : [...unchanged, ...incoming.messages];
  const retained = direction === "older" ? messages.slice(0, MESSAGE_HISTORY_WINDOW_SIZE) : messages.slice(-MESSAGE_HISTORY_WINDOW_SIZE);
  const attachments = new Map([...current.attachments, ...incoming.attachments].map(item => [item.id, item]));
  const previews = new Map([...current.replyPreviews, ...incoming.replyPreviews].map(item => [item.id, item]));
  const retainedIds = new Set(retained.map(message => message.id));
  const parentIds = new Set(retained.map(message => message.replyToMessageId));
  const allAttachments = [...attachments.values()];
  for (const message of messages) {
    if (parentIds.has(message.id) && !retainedIds.has(message.id) && !previews.has(message.id)) {
      previews.set(message.id, messageExcerpt(message, allAttachments));
    }
  }
  return retainedPage(retained, allAttachments, incoming.pins, [...previews.values()],
    direction === "older" ? incoming.hasOlder : current.hasOlder || messages.length > retained.length,
    direction === "newer" ? incoming.hasNewer : current.hasNewer || messages.length > retained.length);
}

function legacyWindow(
  chatId: string, messages: readonly ChatMessage[], attachments: readonly WorkspaceAttachment[],
  query: string, pinned: boolean, endId?: string, editingId?: string,
) {
  const chatMessages = messages.filter(message => message.chatId === chatId && !message.deletedAt);
  const allPins = chatMessages.filter(message => message.isPinned && !message.pinHiddenForMe);
  const matching = (pinned ? allPins : chatMessages)
    .filter(message => message.id === editingId || !query || message.body.toLowerCase().includes(query));
  const requestedEnd = endId ? matching.findIndex(message => message.id === endId) + 1 : 0;
  const end = requestedEnd || matching.length;
  const start = Math.max(0, end - MESSAGE_HISTORY_WINDOW_SIZE);
  const rows = matching.slice(start, end);
  const parentIds = new Set(rows.map(message => message.replyToMessageId).filter(Boolean));
  const pins = allPins.sort((a, b) => (Date.parse(b.pinnedAt || b.createdAt || "") || 0)
    - (Date.parse(a.pinnedAt || a.createdAt || "") || 0) || b.id.localeCompare(a.id)).slice(0, 50);
  const page = retainedPage(rows, attachments,
    pins.map(message => messageExcerpt(message, attachments)),
    chatMessages.filter(message => parentIds.has(message.id)).map(message => messageExcerpt(message, attachments)),
    start > 0, end < matching.length);
  return { page, start, end, matching };
}

async function refreshedWindow(
  previous: ChatMessagePage, request: (options?: ChatMessagePageOptions) => Promise<ChatMessagePage>,
): Promise<ChatMessagePage> {
  let page: ChatMessagePage | undefined;
  if (previous.hasNewer && previous.messages.length) {
    // Center a short page near the old leading edge, then extend it forward.
    // A concurrent deletion can invalidate the first cursor. Try the next
    // nearby one before falling back to the newest page.
    const middle = Math.min(7, Math.floor(previous.messages.length / 2));
    const anchors = new Set([previous.messages[middle]?.id, previous.messages[middle + 1]?.id, previous.messages[0]?.id]);
    for (const around of anchors) {
      if (!around) continue;
      try { page = await request({ around }); break; }
      catch (error) { if (!(error instanceof ApiHttpError) || error.status !== 404) throw error; }
    }
  }
  page ??= await request();
  if (previous.messages.length <= MESSAGE_HISTORY_PAGE_SIZE) return page;
  if (previous.hasNewer && page.hasNewer && page.messages.length) {
    return mergePages(page, await request({ after: page.messages.at(-1)!.id }), "newer");
  }
  if (page.hasOlder && page.messages.length) {
    return mergePages(page, await request({ before: page.messages[0]!.id }), "older");
  }
  return page;
}

export function useMessageHistoryWindow({
  token, chatId, active, paged, query, pinned, revision, getInitialTarget, sourceMessages,
  sourceAttachments, editingId, onBeforeChange,
}: {
  token: string;
  chatId: string;
  active: boolean;
  paged: boolean;
  query: string;
  pinned: boolean;
  revision?: number;
  getInitialTarget?: () => { id: string; fallback?: boolean } | undefined;
  sourceMessages: readonly ChatMessage[];
  sourceAttachments: readonly WorkspaceAttachment[];
  editingId?: string;
  onBeforeChange: (change: WindowChange, ids: ReadonlySet<string>) => void;
}) {
  const scope = useMemo(() => ({ active, paged, token, chatId, query, pinned }), [active, paged, token, chatId, query, pinned]);
  const [stored, setStored] = useState<StoredWindow>();
  const [requestState, setRequestState] = useState<RequestState>();
  const [previousScope, setPreviousScope] = useState(scope);
  if (previousScope !== scope) {
    setPreviousScope(scope);
    setStored(undefined);
    setRequestState(undefined);
  }
  const [legacyPosition, setLegacyPosition] = useState<{ scope: HistoryScope; endId?: string; serial: number; change: WindowChange }>();
  const legacyEndId = legacyPosition?.scope === scope ? legacyPosition.endId : undefined;
  const legacyPage = useMemo(() => !paged && active
    ? legacyWindow(chatId, sourceMessages, sourceAttachments, query.toLowerCase(), pinned, legacyEndId, editingId).page : emptyPage,
  [active, chatId, editingId, legacyEndId, paged, pinned, query, sourceAttachments, sourceMessages]);
  const lifecycle = useRef<{ scope: HistoryScope; controller?: AbortController; command?: Command; stored?: StoredWindow } | undefined>(undefined);
  const serial = useRef(0);
  const callbacks = useRef({ getInitialTarget, onBeforeChange });
  useLayoutEffect(() => { callbacks.current = { getInitialTarget, onBeforeChange }; }, [getInitialTarget, onBeforeChange]);

  const run = useCallback((command: Command, replaceRunning = false) => {
    const session = lifecycle.current;
    if (!active || !paged || !session || session.scope !== scope || (session.controller && !replaceRunning && session.command?.kind !== "refresh")) return false;
    const current = session.stored;
    const previous = current?.page ?? emptyPage;
    if ((command.kind === "older" && !previous.hasOlder) || (command.kind === "newer" && !previous.hasNewer)) return false;
    const controller = new AbortController();
    session.controller?.abort();
    session.controller = controller;
    session.command = command;
    setRequestState({ scope, command });
    const { token, chatId, pinned, query } = scope;
    const request = (options?: ChatMessagePageOptions) => loadChatMessagePage(token, chatId,
      { limit: MESSAGE_HISTORY_PAGE_SIZE, pinned, query: query || undefined, ...options }, controller.signal);
    void (async () => {
      try {
        let next: ChatMessagePage;
        if (command.kind === "refresh") {
          next = await refreshedWindow(previous, request);
        } else if (command.kind === "older" || command.kind === "newer") {
          const older = command.kind === "older";
          const edge = older ? previous.messages[0] : previous.messages.at(-1);
          if (!edge) next = await request();
          else {
            try {
              next = mergePages(previous, await request(older ? { before: edge.id } : { after: edge.id }), command.kind);
            } catch (error) {
              if (!(error instanceof ApiHttpError) || error.status !== 404) throw error;
              next = await refreshedWindow(previous, request);
            }
          }
        } else {
          try {
            next = await request(command.kind === "around" ? { around: command.id } : undefined);
          } catch (error) {
            if (command.kind !== "around" || !command.fallback || !(error instanceof ApiHttpError) || error.status !== 404) throw error;
            next = await request();
          }
        }
        if (controller.signal.aborted || session.controller !== controller) return;
        if (command.kind === "refresh" && current && JSON.stringify(next) === JSON.stringify(current.page)) {
          setRequestState(undefined);
          return;
        }
        const change = !current && command.kind === "latest" ? "initial" : command.kind;
        callbacks.current.onBeforeChange(change, new Set(next.messages.map(message => message.id)));
        session.stored = { scope, page: next, serial: ++serial.current, change };
        setStored(session.stored);
        setRequestState(undefined);
      } catch (error) {
        if (controller.signal.aborted || session.controller !== controller) return;
        if (error instanceof ApiHttpError && (error.status === 403 || (error.status === 404 && command.kind !== "around"))) {
          session.stored = undefined;
          setStored(undefined);
        }
        const missingTarget = error instanceof ApiHttpError && error.status === 404 && command.kind === "around";
        setRequestState({ scope, command, error: missingTarget ? "Сообщение больше недоступно" : "Не удалось загрузить сообщения" });
      } finally {
        if (session.controller === controller) session.controller = undefined;
      }
    })();
    return true;
  }, [active, paged, scope]);

  const syncValue = revision ?? sourceMessages;
  const lastSync = useRef(syncValue);
  const latestSync = useRef(syncValue);
  useLayoutEffect(() => { latestSync.current = syncValue; }, [syncValue]);
  useLayoutEffect(() => {
    callbacks.current.onBeforeChange("reset", new Set());
    lastSync.current = latestSync.current;
    if (!active || !paged) return;
    const session = { scope };
    lifecycle.current = session;
    const target = callbacks.current.getInitialTarget?.();
    run(target ? { kind: "around", ...target } : { kind: "latest" });
    return () => {
      lifecycle.current?.controller?.abort();
      lifecycle.current = undefined;
    };
  }, [active, paged, run, scope]);
  const pending = requestState?.scope === scope ? requestState : undefined;
  const state = stored?.scope === scope ? stored : undefined;
  useEffect(() => {
    if (!active || !paged || lastSync.current === syncValue || pending) return;
    lastSync.current = syncValue;
    if (state) run({ kind: "refresh" });
  }, [active, paged, pending, run, state, syncValue]);

  const navigate = useCallback((command: Command) => {
    if (!active) return;
    if (paged) { run(command, command.kind === "latest" || command.kind === "around"); return; }
    const { page, matching, start, end } = legacyWindow(chatId, sourceMessages, sourceAttachments, query.toLowerCase(), pinned, legacyEndId, editingId);
    let nextEnd = matching.length;
    if (command.kind === "older") {
      if (!page.hasOlder) return;
      nextEnd = Math.min(matching.length, Math.max(0, start - MESSAGE_HISTORY_PAGE_SIZE) + MESSAGE_HISTORY_WINDOW_SIZE);
    } else if (command.kind === "newer") {
      if (!page.hasNewer) return;
      nextEnd = Math.min(matching.length, end + MESSAGE_HISTORY_PAGE_SIZE);
    } else if (command.kind === "around") {
      const index = matching.findIndex(message => message.id === command.id);
      if (index < 0) return;
      nextEnd = Math.min(matching.length, Math.max(MESSAGE_HISTORY_WINDOW_SIZE, index + MESSAGE_HISTORY_PAGE_SIZE));
    }
    callbacks.current.onBeforeChange(command.kind, new Set(matching.slice(Math.max(0, nextEnd - MESSAGE_HISTORY_WINDOW_SIZE), nextEnd).map(message => message.id)));
    setLegacyPosition({ scope, endId: nextEnd === matching.length ? undefined : matching[nextEnd - 1]?.id, serial: ++serial.current, change: command.kind });
  }, [active, chatId, editingId, legacyEndId, paged, pinned, query, run, scope, sourceAttachments, sourceMessages]);
  const confirm = useCallback((message: ChatMessage) => {
    const session = lifecycle.current;
    const current = session?.stored;
    if (!session || !current || session.scope !== scope || scope.chatId !== message.chatId
      || scope.pinned || scope.query || current.page.hasNewer || message.deletedAt
      || (session.controller && session.command?.kind !== "refresh")) return;
    const page = current.page;
    if (page.messages.some(item => item.id === message.id)) return;

    // Insert a server-confirmed send into the live end without waiting for a page read.
    // A refresh started before the acknowledgement can still contain the old window.
    const needsRefresh = Boolean(session.controller);
    session.controller?.abort();
    session.controller = undefined;
    setRequestState(undefined);
    const sentAt = Date.parse(message.createdAt ?? "");
    const insertion = page.messages.findIndex(item => Date.parse(item.createdAt ?? "") > sentAt);
    const rows = [...page.messages];
    rows.splice(insertion < 0 ? rows.length : insertion, 0, message);
    const limit = page.messages.length > MESSAGE_HISTORY_PAGE_SIZE
      ? MESSAGE_HISTORY_WINDOW_SIZE : MESSAGE_HISTORY_PAGE_SIZE;
    const retained = rows.slice(-limit);
    const evictedReply = message.replyToMessageId && rows.slice(0, -limit).find(item => item.id === message.replyToMessageId);
    const previews = evictedReply ? [...page.replyPreviews, messageExcerpt(evictedReply, page.attachments)] : page.replyPreviews;
    const next = retainedPage(retained, page.attachments, page.pins, previews,
      page.hasOlder || rows.length > retained.length, false);
    callbacks.current.onBeforeChange("confirm", new Set(retained.map(item => item.id)));
    session.stored = { scope, page: next, serial: ++serial.current, change: "confirm" };
    setStored(session.stored);
    if (needsRefresh) run({ kind: "refresh" });
  }, [run, scope]);
  const remove = useCallback((id: string) => {
    const session = lifecycle.current;
    const current = session?.stored;
    if (!session || !current || session.scope !== scope || !current.page.messages.some(message => message.id === id)) return;
    session.controller?.abort();
    session.controller = undefined;
    setRequestState(undefined);
    const page = current.page;
    const remaining = retainedPage(page.messages.filter(message => message.id !== id), page.attachments,
      page.pins.filter(message => message.id !== id), page.replyPreviews.filter(message => message.id !== id), page.hasOlder, page.hasNewer);
    callbacks.current.onBeforeChange("remove", new Set(remaining.messages.map(message => message.id)));
    session.stored = { scope, page: remaining, serial: ++serial.current, change: "remove" };
    setStored(session.stored);
  }, [scope]);
  return {
    page: active ? paged ? state?.page ?? emptyPage : legacyPage : emptyPage,
    serial: paged ? state?.serial : legacyPosition?.scope === scope ? legacyPosition.serial : undefined,
    change: paged ? state?.change : legacyPosition?.scope === scope ? legacyPosition.change : undefined,
    loading: !!pending && !pending.error && pending.command.kind !== "refresh",
    requestKind: pending?.command.kind,
    requestedId: pending?.command.kind === "around" ? pending.command.id : undefined,
    error: pending?.error,
    ready: active && (!paged || !!state),
    navigate,
    retry: () => { if (pending?.error) run(pending.command); },
    confirm,
    remove,
  };
}
