import { AnimatePresence } from "framer-motion";
import { translateText } from "@yuksalish/i18n";
import { useInterfaceLocale, useInterfaceMessages } from "./useInterfaceLocale";
import { localizeSystemChatMessage } from "./chat-system-localization";
import { formatRussianDate, formatRussianDateTime } from "./date-time-format";
import { EmployeeAvatar as Avatar } from "./EmployeeAvatar";
import { RichMessageEditor } from "./RichMessageEditor";
import { RichMessageText, EMPTY_ENTITIES, editorSelection, setEditorSelection, trimRichDocument } from "./message-rich-text";
import { decodeRichDraft, encodeRichDraft, useRichComposer } from "./useRichComposer";
import "./message-rich-text.css";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { ReactionEmoji } from "./ReactionEmoji";
import { MessageSelectionContext, SelectableMessage, useMessageSelectionVisibility } from "./SelectableMessage";
import { useMessagePaintSelection } from "./useMessagePaintSelection";
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { RefObject, SetStateAction } from "react";
import { ArrowDown, CheckSquare, Copy, Forward, ListTodo, Pencil, Pin, PinOff, Reply, Smile, Trash2, UserRound, UsersRound, WandSparkles } from "lucide-react";
import { useMessageArrivalMotion } from "./useMessageArrivalMotion";
import { useMessageScrollNavigation } from "./useMessageScrollNavigation";
import { captureMessageAnchor, restoreMessageAnchor, type MessageScrollAnchor } from "./message-scroll";
import { MESSAGE_HISTORY_WINDOW_SIZE, useMessageHistoryWindow } from "./useMessageHistoryWindow";
import "./message-history-window.css";
import { useStableHandler } from "./use-stable-handler";
import { ComposerSendTransition, MessageTextAnimate } from "./MessageTextAnimate";
import type {
  AssistantActionDraft,
  ChatMessage,
  ChatSummary,
  ChatAvatarIconKey,
  MessageReaction,
  MessageReactionEmoji,
  PersonalPreferences,
  PersonalChatAction,
  MessageOptions,
  MessageEntity,
  MessageQuote,
  WorkspaceAttachment,
  WorkspacePerson,
  WorkspaceDepartment,
  WorkspaceTask,
  WorkspaceTaskCreateInput,
} from "@yuksalish/contracts";
import {
  Button,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  DialogTrigger,
  Textarea,
  PopoverSurface,
  PopoverTrigger,
  Tooltip,
  useRestoreFocusTarget,
} from "@fluentui/react-components";
import { Input } from "./WorkspaceInput";
import {
  Attach24Regular,
  CalendarLtr24Regular,
  PeopleTeam24Regular,
  ChevronLeft20Regular,
  Color24Regular,
  Open24Regular,
  Dismiss24Regular,
  Mic24Regular,
  MoreHorizontal20Regular,
  Pin24Regular,
  Search24Regular,
  Send24Filled,
} from "@fluentui/react-icons";
import { AttachmentChips } from "./AttachmentPanel";
import { AttachmentImage, attachmentImageFrame } from "./AttachmentImage";
import { PendingMessageFiles } from "./PendingMessageFiles";
import { MessageAttachmentsDialog } from "./MessageAttachmentsDialog";
import { ChatManagement, type ChatActions } from "./ChatManagement";
import { OrganizedChatList } from "./OrganizedChatList";
import { BrowserChatActions } from "./BrowserChatActions";
import { useBrowserCompactLayout } from "./browser-layout";
import { UndoActionsToast, useUndoActions } from "./UndoActions";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { defaultPersonalPreferences } from "./personal-organization";
import { TaskComposer } from "./TaskComposer";
import { sendMessengerRecording, VoiceMessagePlayer, VoiceRecorder } from "./VoiceMessage";
import { workspacePlatform } from "./platform-adapter";
import { ProfileAvatar } from "./ProfileAvatar";
import { ReactionPicker } from "./ReactionPicker";
import { MessageContextMenu, menuPortalContainerFor } from "./MessageContextMenu";
import { ReactionPeople, ReactionDetailsMenu, type ReactionDetailsTarget } from "./ReactionPeople";
import { MessageLinkPreviews } from "./MessageLinkPreviews";
import { loadChatMessagePage, rewriteMessengerDraft, validateWorkspaceAttachmentFile, type AssistantRewriteStyle } from "./workspace-api";
import { MessengerFileDropSurface, useMessengerFileNavigationGuard } from "./MessengerFileDrop";
import { EmployeeProfileLink } from "./EmployeeProfileLink";
import { ForwardDialog, type ForwardContentAction } from "./ForwardDialog";
import { ForwardedMessage } from "./ForwardedMessage";
import { ZoomInvitationCard } from "./ZoomInvitationCard";
import { fileViewerKind } from "./file-viewer-kind";
import { workspaceImageGallery, type GalleryImage } from "./image-gallery";
import { MessageMetadata } from "./MessageMetadata";
import { MessageReadReceipts } from "./MessageReadReceipts";
import { messageDetailsLeaveDelay, messageDetailsPositioning } from "./message-details-popover";
import { ConfirmActionDialog } from "./ConfirmActionDialog";
import { EmployeeScopeSwitch } from "./EmployeeScopeSwitch";
import { WorkspaceDateTimePicker } from "./WorkspaceDateTimePicker";
import { employeeScope, type EmployeeScope } from "./employee-scope";
import { chatBackgrounds, readChatBackground, saveChatBackground } from "./chat-backgrounds";
import { ChatAvatar, ChatIconPicker, defaultChatIcon } from "./ChatAvatar";
import { Popover } from "./workspace-motion";

function replyPreview(message: Pick<ChatMessage, "id" | "body"> & { attachmentName?: string | null }, attachments: readonly WorkspaceAttachment[], quote?: MessageQuote | null) {
  if (quote) return quote.text;
  if (message.body.trim() && message.body.trim() !== "Файл") return message.body;
  return attachments.filter(item => item.ownerType === "message" && item.ownerId === message.id)
    .map(item => item.fileName).join(", ") || message.attachmentName || message.body;
}

function messagesShareBubbleGroup(first?: ChatMessage, second?: ChatMessage): boolean {
  if (!first || !second || first.systemKind || second.systemKind || first.chatId !== second.chatId
    || first.authorId !== second.authorId || !first.createdAt || !second.createdAt
    || first.replyToMessageId || second.replyToMessageId || first.isPinned || second.isPinned
    || first.forwarded || second.forwarded || first.zoomInvitation || second.zoomInvitation
    || first.reactions?.length || first.deletedAt || second.deletedAt) return false;
  const firstAt = Date.parse(first.createdAt);
  const secondAt = Date.parse(second.createdAt);
  return Number.isFinite(firstAt) && Number.isFinite(secondAt)
    && secondAt >= firstAt && secondAt - firstAt <= 5 * 60_000
    && new Date(firstAt).toDateString() === new Date(secondAt).toDateString();
}

// A refresh or hover rebuilds the row list; only rows whose inputs changed render again.
const MessageRow = memo(function MessageRow({ render }: { readonly inputs: readonly unknown[]; readonly render: () => ReactNode }) {
  return render();
}, (previous, next) => previous.inputs.length === next.inputs.length
  && previous.inputs.every((value, index) => Object.is(value, next.inputs[index])));

interface OutgoingMessage {
  readonly id: number;
  readonly message: ChatMessage;
  readonly fileNames: readonly string[];
  /** Server id. The bubble stays until the history window contains that message. */
  readonly confirmedId?: string;
}
const NO_OUTGOING: readonly OutgoingMessage[] = [];

function useComposerState<T>(initial: T | (() => T), revisionRef: RefObject<number>) {
  const [value, setValue] = useState(initial);
  const update = useCallback((next: SetStateAction<T>) => { revisionRef.current += 1; setValue(next); }, [revisionRef]);
  return [value, update] as const;
}

type ReplyTarget = Pick<ChatMessage, "id" | "authorId" | "body"> & { readonly selectedQuote?: MessageQuote };
type SendViewport = { showLatest?: () => void };

function messageActionTarget({ id, chatId, authorId, time, revision }: ChatMessage): ChatMessage {
  return { id, chatId, authorId, time, revision, body: "" };
}

interface OutgoingDraft {
  readonly entities: readonly MessageEntity[];
  readonly id: number;
  readonly text: string;
  readonly files: readonly File[];
  readonly reply?: ReplyTarget;
  readonly mentions: readonly string[];
  readonly error: string;
}

export interface MessengerViewProps {
  readonly compact?: boolean;
  readonly visible?: boolean;
  /** Logical panel visibility: release the list and history without discarding the conversation draft. */
  readonly listActive?: boolean;
  /** The floating full-page host has measured its destination bounds. */
  readonly layoutReady?: boolean;
  readonly onActiveChatChange?: (chatId: string | undefined) => void;
  readonly onForwardContent?: ForwardContentAction;
  readonly onOpenFeedPost?: (id: string) => void | Promise<void>;
  readonly canUseAssistant?: boolean;
  readonly assistantDraft?: AssistantActionDraft;
  readonly assistantRecipientId?: string;
  readonly token: string;
  readonly personalPreferences?: PersonalPreferences;
  readonly onPersonalChat?: (id: string, action: PersonalChatAction) => Promise<void>;
  readonly onPinnedOrder?: (order: readonly string[]) => Promise<void>;
  readonly focusChatId?: string;
  readonly focusMessageId?: string;
  readonly focusRevision?: number;
  readonly currentUserId: string;
  readonly currentUserRole: string;
  readonly chats: readonly ChatSummary[];
  readonly messages: readonly ChatMessage[];
  readonly messageHistoryPaged?: boolean;
  readonly messageHistoryRevision?: number;
  readonly onHistoryMediaChange?: (chatId: string, images: readonly GalleryImage<WorkspaceAttachment>[]) => void;
  readonly tasks: readonly WorkspaceTask[];
  readonly attachments: readonly WorkspaceAttachment[];
  readonly people: readonly WorkspacePerson[];
  readonly departments?: readonly WorkspaceDepartment[];
  readonly chatActions: ChatActions;
  readonly onSendMessage: (
    chatId: string,
    body: string,
    files: readonly File[],
    options: MessageOptions,
  ) => ChatMessage | undefined | Promise<ChatMessage | undefined>;
  readonly onSendVoiceMessage: (
    chatId: string,
    file: File,
    durationMs: number,
    options: MessageOptions,
  ) => Promise<ChatMessage | undefined>;
  readonly onReactMessage: (message: ChatMessage, emoji: MessageReactionEmoji) => Promise<void>;
  readonly onPinMessage: (message: ChatMessage, pinned: boolean, scope?: "all" | "self") => Promise<void>;
  readonly onEditMessage: (message: ChatMessage, body: string, mentionUserIds: readonly string[], entities?: readonly MessageEntity[]) => Promise<void>;
  readonly onDeleteMessage: (message: ChatMessage) => Promise<void>;
  readonly onCreateTaskFromMessage: (
    message: ChatMessage,
    payload: WorkspaceTaskCreateInput,
  ) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly onRequestTaskDeadline?: (
    task: WorkspaceTask, proposedDueAt: string, reason: string,
  ) => Promise<WorkspaceTask | undefined>;
  readonly onDecideTaskDeadline?: (
    task: WorkspaceTask, requestId: string, approved: boolean,
  ) => Promise<WorkspaceTask | undefined>;
  readonly onCreateCalendarEventFromChat?: (chat: ChatSummary) => void;
  readonly onDownloadAttachment: (
    attachment: WorkspaceAttachment,
  ) => void | Promise<void>;
  readonly onLoadAttachment: (attachment: WorkspaceAttachment) => Promise<Blob>;
  readonly onMarkRead: (chatId: string) => void | Promise<void>;
  readonly onOpenContext?: (contextType: "task" | "project" | "project_hub" | "trip" | "grant", contextId: string) => void;
  readonly onOpenPersonProfile?: (userId: string) => void;
}

function MessageReactionChip({ reaction, people, token, disabled, onToggle, onOpenDetails }: {
  readonly reaction: MessageReaction;
  readonly people: readonly WorkspacePerson[];
  readonly token: string;
  readonly disabled: boolean;
  readonly onToggle: () => void;
  readonly onOpenDetails: (event: React.MouseEvent<HTMLButtonElement> | React.KeyboardEvent<HTMLButtonElement>) => void;
}) {
  const reactors = (reaction.reactorUserIds ?? [])
    .map((userId) => people.find((person) => person.id === userId))
    .filter((person): person is WorkspacePerson => person !== undefined);
  const additionalReactors = reactors.length > 1 ? reactors.slice(1, 4) : [];
  const names = reactors.length
    ? reactors.map((person) => person.name)
    : [`${reaction.count} ${reaction.count === 1 ? "реакция" : "реакции"}`];

  return <span
    className="message-reaction-chip"
  >
    <Button
      size="small"
      appearance={reaction.reactedByCurrentUser ? "primary" : "subtle"}
      disabled={disabled}
      aria-label={`${reaction.emoji}: ${names.join(", ")}`}
      aria-haspopup="dialog"
      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); onOpenDetails(event); }}
      onKeyDown={(event) => {
        if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
        event.preventDefault(); event.stopPropagation(); onOpenDetails(event);
      }}
      onClick={onToggle}
    >
      <span className="message-reaction-emoji" aria-hidden="true"><ReactionEmoji emoji={reaction.emoji} /></span>
      {additionalReactors.length ? <span className="message-reaction-avatars" aria-hidden="true">
        {additionalReactors.map((person) => <ProfileAvatar key={person.id} person={person} token={token} size={20} />)}
      </span> : null}
    </Button>
  </span>;
}

function Conversation({
  token,
  chat,
  availableChats,
  messages,
  messageHistoryPaged = false,
  messageHistoryRevision,
  onHistoryMediaChange: latestOnHistoryMediaChange,
  attachments: workspaceAttachments,
  people,
  departments,
  tasks,
  currentUserId,
  currentUserRole,
  chatActions,
  onSendMessage,
  onForwardContent: latestOnForwardContent,
  onOpenFeedPost: latestOnOpenFeedPost,
  onSendVoiceMessage,
  onReactMessage: latestOnReactMessage,
  onPinMessage,
  onEditMessage,
  onDeleteMessage,
  onCreateTaskFromMessage,
  onRequestTaskDeadline,
  onDecideTaskDeadline: latestOnDecideTaskDeadline,
  onCreateCalendarEventFromChat,
  onDownloadAttachment: latestOnDownloadAttachment,
  onLoadAttachment: latestOnLoadAttachment,
  onManage,
  onBack,
  personalPreferences,
  onPersonalChat,
  onOpenContext,
  onOpenPersonProfile,
  embedded = false,
  assistantDraft,
  canUseAssistant = false,
  fileDropDisabledReason,
  focusMessageId,
  focusRevision,
  compact = false,
  visible = true,
  listActive,
  layoutReady = true,
  opened = true,
}: Omit<MessengerViewProps, "chats" | "onMarkRead"> & {
  readonly chat: ChatSummary;
  readonly availableChats: readonly ChatSummary[];
  readonly onManage: () => void;
  readonly onBack: () => void;
  readonly embedded?: boolean;
  readonly opened?: boolean;
  readonly fileDropDisabledReason?: string;
}) {
  // The host recreates these closures on every workspace refresh; rows must not.
  const onHistoryMediaChange = useStableHandler(latestOnHistoryMediaChange);
  const onForwardContent = useStableHandler(latestOnForwardContent);
  const onOpenFeedPost = useStableHandler(latestOnOpenFeedPost);
  const onReactMessage = useStableHandler(latestOnReactMessage);
  const onDecideTaskDeadline = useStableHandler(latestOnDecideTaskDeadline);
  const onDownloadAttachment = useStableHandler(latestOnDownloadAttachment);
  const onLoadAttachment = useStableHandler(latestOnLoadAttachment);
  const interfaceMessage = useInterfaceMessages();
  const locale = useInterfaceLocale();
  const composerRevision = useRef(0);
  const [draft, setDraft, draftEntities, setDraftDocument] = useRichComposer(assistantDraft?.kind === "message" ? assistantDraft.fields.body ?? "" : "", composerRevision);
  const draftKey = `chat:${currentUserId}:${chat.id}`;
  const draftEdited = useRef(assistantDraft?.kind === "message");
  const persistDraft = useRef(() => {});
  const [reply, setReply] = useComposerState<ReplyTarget | undefined>(undefined, composerRevision);
  const [mentions, setMentions] = useComposerState<readonly string[]>([], composerRevision);
  const [mentionPicker, setMentionPicker] = useState(false);
  const [mentionScope, setMentionScope] = useState<EmployeeScope>("central");
  const [pendingFiles, setPendingFiles] = useComposerState<readonly File[]>([], composerRevision);
  const [attachmentReviewOpen, setAttachmentReviewOpen] = useState(false);
  const [taskSource, setTaskSource] = useState<{ target: ChatMessage; draft: string }>();
  const [forwarding, setForwarding] = useState<{ ids: readonly string[]; preview: string }>();
  const selectedOrder = useRef(new Map<string, { time: number; index: number }>());
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const cancelSelection = useCallback(() => setSelectedIds(new Set()), []);
  const toggleSelection = useCallback((id: string) => setSelectedIds(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  }), []);
  const [editing, setEditing] = useComposerState<ChatMessage | undefined>(undefined, composerRevision);
  const [editBody, setEditBody, editEntities, setEditDocument] = useRichComposer("", composerRevision);
  const [editMentions, setEditMentions] = useState<readonly string[]>([]);
  const [deleting, setDeleting] = useState<ChatMessage>();
  const deleteReturnFocus = useRef<HTMLElement | null>(null);
  const deleteDescriptionId = useId();
  const [removingMessage, setRemovingMessage] = useState<{ message: ChatMessage; index: number; height: number; phase: "ready" | "exiting" | "done" }>();
  const removalTimer = useRef<number | undefined>(undefined);
  const previousRowScope = useRef<string | undefined>(undefined);
  const previousRows = useRef(new Map<string, { message: ChatMessage; index: number; height: number }>());
  const locallyRemovedIds = useRef(new Set<string>());
  const [contextMenu, setContextMenu] = useState<{ messageId: string; x: number; y: number; portalContainer: HTMLElement; trigger?: HTMLButtonElement; selectedQuote?: MessageQuote }>();
  const [reactionQuick, setReactionQuick] = useState<ReactionDetailsTarget & { messageId: string }>();
  const [reactionDialogId, setReactionDialog] = useState<string>();
  const [reactionTargetId, setReactionTargetId] = useState<string>();
  const reactionHoverTimer = useRef<number | undefined>(undefined);
  const paintSelection = useCallback((ids: readonly string[]) => {
    window.clearTimeout(reactionHoverTimer.current);
    setSelectedIds(current => {
      const next = new Set(current);
      for (const id of ids) { if (next.has(id)) next.delete(id); else next.add(id); }
      return next;
    });
  }, []);
  useEffect(() => () => window.clearTimeout(reactionHoverTimer.current), []);
  const [chatBackground, setChatBackground] = useState(() => readChatBackground(currentUserId));
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);
  const [avatarDraft, setAvatarDraft] = useState<ChatAvatarIconKey>(chat.avatarIconKey ?? defaultChatIcon(chat));
  const [query, setQuery] = useState("");
  const [messageToReveal, setMessageToReveal] = useState<{ id: string }>();
  const compactViewport = useBrowserCompactLayout(workspacePlatform.kind === "web", "(max-width: 800px)");
  const compactBrowser = compact || compactViewport;
  const [searchOpen, setSearchOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [deadlineOpen, setDeadlineOpen] = useState(false);
  const [deadlineDate, setDeadlineDate] = useState("");
  const [deadlineReason, setDeadlineReason] = useState("");
  const [deadlineBusy, setDeadlineBusy] = useState(false);
  const [deadlineDecisionId, setDeadlineDecisionId] = useState<string>();
  const [deadlineError, setDeadlineError] = useState("");
  const [sendingText, setSendingText] = useState<{ id: number; text: string; entities: readonly MessageEntity[]; scrollLeft: number; scrollTop: number; height: number }>();
  const sendingSequence = useRef(0);
  const sendQueue = useRef<Promise<void>>(Promise.resolve());
  const sendViewport = useRef<SendViewport | undefined>(undefined);
  const submittedRevision = useRef(-1);
  const [pendingSendCount, setPendingSendCount] = useState(0);
  const [outgoing, setOutgoing] = useState<readonly OutgoingMessage[]>(NO_OUTGOING);
  const [settledIds, setSettledIds] = useState<ReadonlySet<string>>(new Set());
  const [failedSends, setFailedSends] = useState<readonly OutgoingDraft[]>([]);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [voiceVisible, setVoiceVisible] = useState(false);
  const [rewriteOpen, setRewriteOpen] = useState(false);
  const [rewriteBusy, setRewriteBusy] = useState(false);
  const [rewriteError, setRewriteError] = useState("");
  const [rewriteSuggestion, setRewriteSuggestion] = useState<{
    source: string; style: AssistantRewriteStyle; text: string;
  }>();
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const pinnedTriggerRef = useRef<HTMLButtonElement>(null);
  const pinnedBackRef = useRef<HTMLButtonElement>(null);
  const [pinCursor, setPinCursor] = useState<{ latestKey: string; id: string }>();
  const ordinaryScrollTop = useRef<number | undefined>(undefined);
  const ordinaryAnchor = useRef<MessageScrollAnchor | undefined>(undefined);
  const returningAnchor = useRef<MessageScrollAnchor | undefined>(undefined);
  const lastViewportAnchor = useRef<MessageScrollAnchor | undefined>(undefined);
  const pagingAnchor = useRef<MessageScrollAnchor | undefined>(undefined);
  const lastScrollTop = useRef(0);
  const lastExternalReveal = useRef<string | undefined>(undefined);
  const lastRevealAttempt = useRef<{ id: string } | undefined>(undefined);
  const handledReveal = useRef<{ id: string } | undefined>(undefined);
  const revealHighlightTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(revealHighlightTimer.current), []);
  const [ordinaryQuery, setOrdinaryQuery] = useState("");
  const focusComposerOnReturn = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const composerInputRef = useRef<HTMLDivElement>(null);
  const rewriteRef = useRef<HTMLDivElement>(null);
  const wasEditing = useRef(false);
  const focusAfterSend = useRef(false);
  const restoreFocusTarget = useRestoreFocusTarget();
  const avatarRestoreFocusTarget = useRestoreFocusTarget();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [menuPortalContainer, setMenuPortalContainer] = useState<HTMLElement>(document.body);
  const bindScrollPane = useCallback((node: HTMLDivElement | null) => {
    scrollRef.current = node;
    if (node) setMenuPortalContainer(menuPortalContainerFor(node));
  }, []);
  useEffect(() => {
    if (deleting || busy || !deleteReturnFocus.current) return;
    const frame = requestAnimationFrame(() => {
      const target = deleteReturnFocus.current;
      deleteReturnFocus.current = null;
      (target?.isConnected ? target : composerInputRef.current)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [deleting, busy]);
  const followLatest = useRef(true);
  const editShortcut = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => editShortcut.current?.abort(), [token, chat.id, visible, opened]);
  useEffect(() => {
    const bridge = workspacePlatform;
    let active = true;
    void bridge.loadDraft(draftKey).then((saved) => {
      if (active && saved !== null && (assistantDraft?.kind === "message" || !draftEdited.current)) {
        const decoded = decodeRichDraft(saved);
        if (assistantDraft?.kind === "message") setDraft(current => decoded.text.trim() ? `${decoded.text.trimEnd()}\n\n${current}` : current);
        else setDraftDocument(decoded.text, decoded.entities);
      }
    }).catch(() => undefined);
    return () => { active = false; };
  }, [assistantDraft, draftKey, setDraft, setDraftDocument]);
  useLayoutEffect(() => {
    const bridge = workspacePlatform;
    persistDraft.current = () => {
      if (!draftEdited.current) return;
      void (draft ? bridge.saveDraft(draftKey, encodeRichDraft(draft, draftEntities)) : bridge.clearDraft(draftKey))
        .catch(() => undefined);
    };
  }, [draft, draftKey, draftEntities]);
  useEffect(() => () => persistDraft.current(), [draftKey]);
  useEffect(() => {
    const save = () => persistDraft.current();
    const timer = window.setTimeout(() => {
      save();
    }, 350);
    window.addEventListener("yuksalish:prepare-web-update", save);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("yuksalish:prepare-web-update", save);
    };
  }, [draft, draftKey, draftEntities]);
  const canSend = chat.permissions.sendMessages;
  const fileDropBlocked = fileDropDisabledReason || (!canSend ? "В этом чате нельзя отправлять сообщения"
    : !chat.permissions.uploadFiles ? "Вложения запрещены владельцем группы"
    : busy ? "Дождитесь завершения текущего действия"
    : editing ? "Сначала завершите редактирование сообщения"
    : voiceOpen ? "Сначала завершите голосовое сообщение"
    : taskSource || forwarding || deleting || avatarPickerOpen || reactionDialogId
      ? "Сначала закройте открытое окно чата" : undefined);
  const acceptFiles = useCallback((files: readonly File[]) => {
    if (fileDropBlocked || !files.length) return false;
    try { files.forEach(file => validateWorkspaceAttachmentFile(file)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось прикрепить файлы"); return false; }
    focusAfterSend.current = false;
    // Distinct files can share all metadata; never discard one on that basis.
    setPendingFiles(current => [...new Set([...current, ...files])]);
    setAttachmentReviewOpen(true);
    setError("");
    return true;
  }, [fileDropBlocked, setPendingFiles, setError]);
  const peopleById = useMemo(() => new Map(people.map(person => [person.id, person])), [people]);
  const personById = useCallback((id: string) => peopleById.get(id), [peopleById]);
  const personName = useCallback((id: string) => personById(id)?.name ?? "Сотрудник", [personById]);
  // An open popup or window only pauses reading: the messages behind it stay in place.
  const historyActive = (listActive ?? visible) && opened;
  const externalRevealKey = focusMessageId ? `${focusMessageId}:${focusRevision ?? ""}` : undefined;
  const firstUnread = messageHistoryPaged && chat.unread > 15 ? chat.firstUnreadMessageId ?? undefined : undefined;
  const history = useMessageHistoryWindow({
    token, chatId: chat.id, active: historyActive, paged: messageHistoryPaged, query: query.trim(), pinned: pinnedOpen,
    revision: messageHistoryRevision, sourceMessages: messages, sourceAttachments: workspaceAttachments, editingId: editing?.id,
    recentKey: `${currentUserId}:${chat.id}`, preferRecent: !chat.unread,
    getInitialTarget: () => {
      if (pinnedOpen || query.trim()) return;
      const explicitId = (messageToReveal !== handledReveal.current ? messageToReveal?.id : undefined)
        ?? (externalRevealKey !== lastExternalReveal.current ? focusMessageId : undefined);
      const id = explicitId ?? returningAnchor.current?.id ?? lastViewportAnchor.current?.id ?? firstUnread;
      if (id) return { id, fallback: !explicitId };
    },
    onBeforeChange: (change, ids) => {
      if (contextMenu && !ids.has(contextMenu.messageId)) setContextMenu(undefined);
      if (reactionQuick && !ids.has(reactionQuick.messageId)) setReactionQuick(undefined);
      if (reactionDialogId && !ids.has(reactionDialogId)) setReactionDialog(undefined);
      if (reactionTargetId && !ids.has(reactionTargetId)) setReactionTargetId(undefined);
      if (removingMessage && (change === "reset" || ((change === "older" || change === "newer" || change === "latest" || change === "around")
        && !ids.has(removingMessage.message.id)))) setRemovingMessage(undefined);
      const pane = scrollRef.current;
      const keepAnchor = change === "older" || change === "newer" || change === "remove"
        || ((change === "refresh" || change === "confirm") && !followLatest.current);
      if (keepAnchor) cancelArrivalMotion();
      pagingAnchor.current = pane && keepAnchor ? captureMessageAnchor(pane, ids) : undefined;
      if (change === "latest") { followLatest.current = true; lastViewportAnchor.current = undefined; returningAnchor.current = undefined; }
    },
  });
  const ordinaryHistory = historyActive && !pinnedOpen && !query.trim();
  const { loading: historyLoading, requestKind: historyRequestKind, navigate: navigateHistory } = history;
  const hasNewerMessages = history.page.hasNewer;
  useLayoutEffect(() => {
    if (!ordinaryHistory) return;
    const viewport: SendViewport = {};
    sendViewport.current = viewport;
    return () => {
      viewport.showLatest = undefined;
      sendViewport.current = undefined;
    };
  }, [chat.id, ordinaryHistory]);
  useLayoutEffect(() => {
    const viewport = sendViewport.current;
    if (!viewport) return;
    const alreadyLoadingLatest = historyLoading && historyRequestKind === "latest";
    viewport.showLatest = hasNewerMessages && !alreadyLoadingLatest ? () => navigateHistory({ kind: "latest" }) : undefined;
  }, [chat.id, ordinaryHistory, hasNewerMessages, historyLoading, historyRequestKind, navigateHistory]);
  const followConfirmedSend = (submittedViewport: SendViewport | undefined, submittedScrollTop: number | undefined) => {
    const pane = scrollRef.current;
    if (!pane || !submittedViewport || submittedViewport !== sendViewport.current || submittedScrollTop !== pane.scrollTop) return false;
    const showLatest = submittedViewport.showLatest;
    submittedViewport.showLatest = undefined;
    if (showLatest) {
      showLatest();
    } else {
      followLatest.current = true;
      pane.scrollTop = pane.scrollHeight;
    }
    return true;
  };
  // The writer always sees their own message: go to the live end when it is sent,
  // not when the server answers. Scrolling away afterwards is respected.
  const followOwnSend = () => {
    const viewport = sendViewport.current;
    if (!viewport) return;
    const showLatest = viewport.showLatest;
    viewport.showLatest = undefined;
    if (showLatest) showLatest();
    else followLatest.current = true;
  };
  const activeMessages = history.page.messages;
  const attachments = history.page.attachments;
  const activeMessagesById = useMemo(() => new Map(activeMessages.map(message => [message.id, message])), [activeMessages]);
  const replyPreviews = useMemo(() => new Map(history.page.replyPreviews.map(message => [message.id, message])), [history.page.replyPreviews]);
  const attachmentsByMessage = useMemo(() => {
    const grouped = new Map<string, WorkspaceAttachment[]>();
    for (const attachment of attachments) {
      const group = grouped.get(attachment.ownerId) ?? []; group.push(attachment);
      grouped.set(attachment.ownerId, group);
    }
    return grouped;
  }, [attachments]);
  useEffect(() => {
    if (!messageHistoryPaged || !historyActive || !onHistoryMediaChange) return;
    return () => onHistoryMediaChange(chat.id, []);
  }, [chat.id, historyActive, messageHistoryPaged, onHistoryMediaChange]);
  useEffect(() => {
    if (!messageHistoryPaged || !historyActive || !onHistoryMediaChange) return;
    const image = attachments.find(item => fileViewerKind(item) === "image");
    onHistoryMediaChange(chat.id, image ? workspaceImageGallery(image, attachments, activeMessages, people) : []);
  }, [activeMessages, attachments, chat.id, historyActive, messageHistoryPaged, onHistoryMediaChange, people]);
  const visibleMessages = activeMessages;
  const selectedMessages = useMemo(() => activeMessages.filter(message => selectedIds.has(message.id) && !message.systemKind), [activeMessages, selectedIds]);
  const selectionCount = messageHistoryPaged ? selectedIds.size : selectedMessages.length;
  const selectionMode = selectionCount > 0;
  const reactionDialog = reactionDialogId ? activeMessagesById.get(reactionDialogId) : undefined;
  const reactionQuickMessage = reactionQuick ? activeMessagesById.get(reactionQuick.messageId) : undefined;
  useLayoutEffect(() => {
    for (const id of selectedOrder.current.keys()) if (!selectedIds.has(id)) selectedOrder.current.delete(id);
    activeMessages.forEach((message, index) => {
      if (selectedIds.has(message.id) && !selectedOrder.current.has(message.id)) {
        selectedOrder.current.set(message.id, { time: Date.parse(message.createdAt ?? "") || 0, index });
      }
    });
  }, [activeMessages, selectedIds]);
  const forwardSelected = () => {
    const ids = messageHistoryPaged ? [...selectedIds].sort((left, right) => {
      const a = selectedOrder.current.get(left);
      const b = selectedOrder.current.get(right);
      return (a?.time ?? 0) - (b?.time ?? 0)
        || (a?.time && b?.time ? left.localeCompare(right) : (a?.index ?? 0) - (b?.index ?? 0));
    }) : selectedMessages.map(message => message.id);
    const preview = ids.length === 1 ? activeMessagesById.get(ids[0]!)?.body.slice(0, 240) ?? "Сообщение" : interfaceMessage("Сообщений: {0}", [ids.length]);
    if (ids.length) setForwarding({ ids, preview });
  };
  const navigatedHistory = history.change === "older" || history.change === "newer"
    || history.change === "around" || history.change === "latest";
  const renderedMessages = useMemo(() => {
    if (!removingMessage || pinnedOpen || !historyActive || (navigatedHistory && !activeMessagesById.has(removingMessage.message.id))) return visibleMessages;
    const rows = visibleMessages.filter(message => message.id !== removingMessage.message.id);
    if (removingMessage.phase !== "done") {
      if (rows.length === MESSAGE_HISTORY_WINDOW_SIZE) rows.pop();
      rows.splice(Math.min(removingMessage.index, rows.length), 0, removingMessage.message);
    }
    return rows;
  }, [visibleMessages, removingMessage, pinnedOpen, historyActive, navigatedHistory, activeMessagesById]);
  const pendingOutgoing = useMemo(() => ordinaryHistory && history.ready && !hasNewerMessages && outgoing.length
    ? outgoing.filter(item => !item.confirmedId || !activeMessagesById.has(item.confirmedId)) : NO_OUTGOING,
  [ordinaryHistory, history.ready, hasNewerMessages, outgoing, activeMessagesById]);
  // Forget a send once history holds it, so deleting it later cannot bring the bubble back.
  if (outgoing.some(item => item.confirmedId && activeMessagesById.has(item.confirmedId))) {
    setOutgoing(items => items.filter(item => !item.confirmedId || !activeMessagesById.has(item.confirmedId)));
  }
  const arrivalMessages = useMemo(() => pendingOutgoing.length
    ? [...renderedMessages, ...pendingOutgoing.map(item => item.message)] : renderedMessages, [renderedMessages, pendingOutgoing]);
  const visibleSelectionIds = useMessageSelectionVisibility(scrollRef, renderedMessages);
  const paint = useMessagePaintSelection({ paneRef: scrollRef, messages: renderedMessages, enabled: !!onForwardContent, onPaint: paintSelection });
  const stopPaint = paint.stop;
  const isPaintPending = paint.isPending;
  const selection = useMemo(() => ({ active: selectionMode, ids: selectedIds, visibleIds: visibleSelectionIds, toggle: toggleSelection, cancel: cancelSelection }),
    [selectionMode, selectedIds, visibleSelectionIds, toggleSelection, cancelSelection]);
  const { arrivingIds, unreadMessageId, motionDisabled, cancelArrivalMotion, revealMessage: scrollToMessage } = useMessageArrivalMotion({
    paneRef: scrollRef, messages: arrivalMessages, settledIds, scope: `${chat.id}:${pinnedOpen ? ordinaryQuery : query}`,
    followLatest, currentUserId, active: historyActive && !pinnedOpen, opened: opened && (!messageHistoryPaged || historyActive), ready: layoutReady, unread: chat.unread,
    movingWindow: navigatedHistory, hasNewer: history.page.hasNewer, unreadAnchorId: !query.trim() ? firstUnread : undefined,
  });
  const scrollNavigation = useMessageScrollNavigation({ paneRef: scrollRef, messages: activeMessages,
    currentUserId, initialUnreadMessageId: unreadMessageId, opened: opened && historyActive,
    active: historyActive && layoutReady && !query.trim() && !pinnedOpen, hasNewer: history.page.hasNewer, movingWindow: navigatedHistory });
  useLayoutEffect(() => {
    const pane = scrollRef.current;
    if (!historyActive) { previousRows.current.clear(); return; }
    const rowScope = JSON.stringify([query.trim(), pinnedOpen]);
    if (previousRowScope.current !== rowScope) previousRows.current.clear();
    previousRowScope.current = rowScope;
    const currentRows = new Map<string, { message: ChatMessage; index: number; height: number }>();
    const measuredRows = new Map([...pane?.querySelectorAll<HTMLElement>(".message-row") ?? []]
      .map((element) => [element.querySelector<HTMLElement>("[data-message-id]")?.dataset.messageId, element.getBoundingClientRect().height] as const));
    activeMessages.forEach((message, index) => {
      currentRows.set(message.id, { message, index, height: measuredRows.get(message.id) ?? 0 });
    });
    const retained = [...previousRows.current].filter(([id]) => currentRows.has(id));
    const firstRetained = retained[0]?.[1].index;
    const lastRetained = retained.at(-1)?.[1].index;
    const vanished = [...previousRows.current].find(([id, entry]) =>
      !currentRows.has(id) && !locallyRemovedIds.current.has(id) && !entry.message.systemKind && entry.height > 0
      && (!messageHistoryPaged || (firstRetained !== undefined && lastRetained !== undefined
        && (!history.page.hasOlder || entry.index >= firstRetained)
        && (!history.page.hasNewer || entry.index <= lastRetained))),
    )?.[1];
    for (const id of locallyRemovedIds.current) {
      if (!currentRows.has(id)) locallyRemovedIds.current.delete(id);
    }
    previousRows.current = currentRows;
    if (!vanished || navigatedHistory || (messageHistoryPaged && history.change !== "refresh")
      || (removingMessage && removingMessage.phase !== "done")
      || !pane?.getClientRects().length || document.visibilityState !== "visible"
      || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    setRemovingMessage({ ...vanished, phase: "ready" });
    requestAnimationFrame(() => requestAnimationFrame(() => setRemovingMessage((current) => current?.message.id === vanished.message.id ? { ...current, phase: "exiting" } : current)));
    if (removalTimer.current) window.clearTimeout(removalTimer.current);
    removalTimer.current = window.setTimeout(() => setRemovingMessage((current) => current?.message.id === vanished.message.id ? { ...current, phase: "done" } : current), 230);
  }, [activeMessages, visibleMessages, removingMessage, historyActive, navigatedHistory, messageHistoryPaged, history.change, history.page.hasOlder, history.page.hasNewer, query, pinnedOpen]);
  if (removingMessage?.phase === "done" && !activeMessagesById.has(removingMessage.message.id)) setRemovingMessage(undefined);
  useEffect(() => () => { if (removalTimer.current) window.clearTimeout(removalTimer.current); }, []);
  const activeMemberIds = new Set(chat.members.map((member) => member.userId));
  const activeComposerBody = editing ? editBody : draft;
  useEffect(() => {
    if (!rewriteOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (!rewriteRef.current?.contains(event.target as Node)) setRewriteOpen(false);
    };
    window.addEventListener("pointerdown", closeOutside);
    return () => window.removeEventListener("pointerdown", closeOutside);
  }, [rewriteOpen]);
  const rewriteStyles: readonly { id: AssistantRewriteStyle; label: string }[] = [
    { id: "conversational", label: "Разговорный" },
    { id: "friendly", label: "Дружелюбный" },
    { id: "professional", label: "Профессиональный" },
    { id: "corporate", label: "Корпоративный" },
    { id: "caveman", label: "Пещерный мем" },
  ];
  const requestRewrite = async (style: AssistantRewriteStyle, source = activeComposerBody) => {
    if (!canUseAssistant || !source.trim() || rewriteBusy) return;
    setRewriteBusy(true);
    setRewriteError("");
    try {
      const suggestion = await rewriteMessengerDraft(token, source.trim(), style);
      setRewriteSuggestion({ source, style, text: suggestion.text });
    } catch (cause) {
      setRewriteError(cause instanceof Error ? cause.message : "Не удалось предложить вариант.");
    } finally {
      setRewriteBusy(false);
    }
  };
  const activeMentions = editing ? editMentions : mentions;
  const mentionMatch = activeComposerBody.match(/(?:^|\s)@([^\s@]*)$/u);
  const mentionQuery = (mentionMatch?.[1] ?? "").toLocaleLowerCase("ru");
  const mentionCandidates = chat.members.filter((member) => {
    if (member.userId === currentUserId) return false;
    const person = people.find((item) => item.id === member.userId);
    return (!departments || employeeScope(person?.departmentId, departments) === mentionScope)
      && (!mentionQuery || `${person?.name ?? ""} ${person?.username ?? ""}`.toLocaleLowerCase("ru").includes(mentionQuery));
  });
  const orderedPins = history.page.pins;
  const latestPinKey = orderedPins[0] ? `${orderedPins[0].id}:${orderedPins[0].pinnedAt ?? orderedPins[0].createdAt ?? ""}` : "";
  const latestPinned = (pinCursor?.latestKey === latestPinKey ? orderedPins.find(message => message.id === pinCursor.id) : undefined) ?? orderedPins[0];
  const latestPinnedAttachment = latestPinned ? attachmentsByMessage.get(latestPinned.id)?.[0] : undefined;
  const setPinnedMode = useCallback((open: boolean, focusComposer = false) => {
    stopPaint();
    cancelSelection();
    setContextMenu(undefined);
    if (open) {
      const pane = scrollRef.current;
      ordinaryScrollTop.current = pane?.scrollTop;
      ordinaryAnchor.current = pane && !followLatest.current ? captureMessageAnchor(pane) : undefined;
      setOrdinaryQuery(query);
      setQuery("");
    } else {
      returningAnchor.current = ordinaryAnchor.current;
      setQuery(ordinaryQuery);
      if (focusComposer) focusComposerOnReturn.current = true;
    }
    setPinnedOpen(open);
  }, [stopPaint, cancelSelection, query, ordinaryQuery]);
  useLayoutEffect(() => {
    if (pinnedOpen) { pinnedBackRef.current?.focus({ preventScroll: true }); return; }
    const returning = ordinaryScrollTop.current !== undefined;
    if (returning && scrollRef.current) {
      if (!messageHistoryPaged) scrollRef.current.scrollTop = ordinaryScrollTop.current!;
      ordinaryScrollTop.current = undefined;
    }
    if (focusComposerOnReturn.current) {
      focusComposerOnReturn.current = false;
      composerInputRef.current?.focus();
    } else if (returning) (pinnedTriggerRef.current ?? composerInputRef.current)?.focus({ preventScroll: true });
  }, [pinnedOpen, messageHistoryPaged]);
  const revealMessage = useCallback((messageId: string) => {
    if (pinnedOpen) setPinnedMode(false);
    setQuery("");
    setMessageToReveal({ id: messageId });
  }, [pinnedOpen, setPinnedMode]);
  const cyclePinned = () => {
    if (!latestPinned) return;
    revealMessage(latestPinned.id);
    const index = orderedPins.findIndex(message => message.id === latestPinned.id);
    const next = orderedPins[(index + 1) % orderedPins.length];
    if (next) setPinCursor({ latestKey: latestPinKey, id: next.id });
  };
  useLayoutEffect(() => {
    if (!historyActive || !focusMessageId || lastExternalReveal.current === externalRevealKey) return;
    lastExternalReveal.current = externalRevealKey;
    revealMessage(focusMessageId);
  }, [externalRevealKey, focusMessageId, historyActive, revealMessage]);
  useLayoutEffect(() => {
    const pane = scrollRef.current;
    if (!historyActive || !layoutReady || !pane || !history.ready) return;
    if (history.change === "latest") pane.scrollTop = pane.scrollHeight;
    if (pagingAnchor.current) {
      restoreMessageAnchor(pane, pagingAnchor.current);
      pagingAnchor.current = undefined;
    }
    if (!pinnedOpen && !query.trim() && (!messageToReveal || handledReveal.current === messageToReveal) && (history.change === "around" || history.change === "restore")) {
      const anchor = returningAnchor.current ?? lastViewportAnchor.current;
      if (anchor) restoreMessageAnchor(pane, anchor);
      returningAnchor.current = undefined;
    }
    lastScrollTop.current = pane.scrollTop;
    if (!pinnedOpen && !query.trim()) {
      const atLatest = !history.page.hasNewer && pane.scrollHeight - pane.scrollTop - pane.clientHeight < 80;
      followLatest.current = atLatest;
      lastViewportAnchor.current = atLatest ? undefined : captureMessageAnchor(pane);
    }
  }, [history.serial, history.change, history.ready, history.page.hasNewer, historyActive, layoutReady, pinnedOpen, query, messageToReveal]);
  // A page of short messages may not fill a tall window, leaving nothing to scroll.
  useEffect(() => {
    const pane = scrollRef.current;
    if (!historyActive || !layoutReady || !pane?.clientHeight || !history.ready || history.loading || history.error
      || !history.page.hasOlder || history.page.messages.length >= MESSAGE_HISTORY_WINDOW_SIZE) return;
    if (pane.scrollHeight <= pane.clientHeight + 200) navigateHistory({ kind: "older" });
  }, [history.serial, history.ready, history.loading, history.error, history.page, historyActive, layoutReady, navigateHistory]);
  // Photos, link cards and the composer change height after a message is placed.
  // Hold the live end, or the message being read, instead of letting it drift.
  useLayoutEffect(() => {
    const pane = scrollRef.current;
    if (!historyActive || !layoutReady || !pane || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (!pane.clientHeight) return;
      if (followLatest.current) pane.scrollTop = pane.scrollHeight;
      else if (Math.abs(pane.scrollTop - lastScrollTop.current) > 1) return;
      else if (lastViewportAnchor.current) restoreMessageAnchor(pane, lastViewportAnchor.current);
      lastScrollTop.current = pane.scrollTop;
    });
    observer.observe(pane);
    for (const row of pane.querySelectorAll("[data-message-row-id]")) observer.observe(row);
    return () => observer.disconnect();
  }, [historyActive, layoutReady, arrivalMessages]);
  useLayoutEffect(() => {
    if (!historyActive || !layoutReady || !messageToReveal || handledReveal.current === messageToReveal
      || pinnedOpen || query.trim() || !activeMessagesById.has(messageToReveal.id)) return;
    handledReveal.current = messageToReveal;
    returningAnchor.current = undefined;
    scrollToMessage(messageToReveal.id);
    const pane = scrollRef.current;
    if (pane) {
      lastScrollTop.current = pane.scrollTop;
      lastViewportAnchor.current = captureMessageAnchor(pane);
    }
    const oldHighlight = pane?.querySelector<HTMLElement>("[data-message-revealed]");
    oldHighlight?.removeAttribute("data-message-revealed");
    window.clearTimeout(revealHighlightTimer.current);
    const target = pane?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(messageToReveal.id)}"]`);
    target?.setAttribute("data-message-revealed", "");
    revealHighlightTimer.current = window.setTimeout(() => scrollRef.current?.querySelector("[data-message-revealed]")?.removeAttribute("data-message-revealed"), 1200);
  }, [historyActive, layoutReady, activeMessagesById, messageToReveal, pinnedOpen, query, scrollToMessage]);
  useEffect(() => {
    if (!historyActive || !messageToReveal || pinnedOpen || query.trim() || activeMessagesById.has(messageToReveal.id)
      || history.requestedId === messageToReveal.id || lastRevealAttempt.current === messageToReveal || handledReveal.current === messageToReveal) return;
    lastRevealAttempt.current = messageToReveal;
    history.navigate({ kind: "around", id: messageToReveal.id });
  }, [activeMessagesById, history, historyActive, messageToReveal, pinnedOpen, query]);
  const requestEdge = (pane: HTMLElement, direction: "older" | "newer") => {
    if (history.loading || history.error || !history.ready) return;
    // Ask one screen ahead, so ordinary scrolling does not run into an empty edge.
    const reach = Math.max(100, pane.clientHeight);
    const atEdge = (direction === "older" ? pane.scrollTop : pane.scrollHeight - pane.scrollTop - pane.clientHeight) <= reach;
    if (atEdge && (direction === "older" ? history.page.hasOlder : history.page.hasNewer)) history.navigate({ kind: direction });
  };
  useEffect(() => {
    if (editing) {
      const input = composerInputRef.current;
      input?.focus();
      if (input) setEditorSelection(input, input.textContent?.length ?? 0);
    } else if (wasEditing.current) {
      composerInputRef.current?.focus();
    }
    wasEditing.current = Boolean(editing);
  }, [editing]);
  useEffect(() => {
    if (!busy && focusAfterSend.current && !attachmentReviewOpen) {
      focusAfterSend.current = false;
      composerInputRef.current?.focus();
    }
  }, [busy, draft, pendingFiles, attachmentReviewOpen]);
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(undefined);
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || contextMenu.portalContainer.querySelector(".reaction-picker-context-popover")) return;
      event.preventDefault();
      event.stopPropagation();
      close();
      contextMenu.trigger?.focus({ preventScroll: true });
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", escape, true);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("blur", close); window.removeEventListener("keydown", escape, true); };
  }, [contextMenu]);
  const startEditing = (message: ChatMessage) => {
    if (busy || !canSend || message.authorId !== currentUserId || !message.canEdit || message.deletedAt) return;
    setSendingText(undefined);
    setEditing(messageHistoryPaged ? messageActionTarget(message) : message);
    setEditDocument(message.body, message.entities ?? EMPTY_ENTITIES);
    setEditMentions(message.mentionUserIds ?? []);
    setMentionPicker(false);
    setError("");
  };
  const run = useCallback(async (operation: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await operation();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Не удалось выполнить действие",
      );
    } finally {
      setBusy(false);
    }
  }, []);
  const requestMessageDelete = (message: ChatMessage, trigger?: HTMLButtonElement) => {
    if (busy) return;
    deleteReturnFocus.current = trigger ?? composerInputRef.current;
    deleteReturnFocus.current?.focus({ preventScroll: true });
    setDeleting(messageHistoryPaged ? messageActionTarget(message) : message);
    setContextMenu(undefined);
  };
  const send = () => {
    if (!canSend || busy || submittedRevision.current === composerRevision.current || (!draft.trim() && pendingFiles.length === 0)) return;
    const sentDocument = trimRichDocument(draft, draftEntities);
    const sentText = sentDocument.text;
    setAttachmentReviewOpen(false);
    const sentScrollLeft = composerInputRef.current?.scrollLeft ?? 0;
    const sentScrollTop = composerInputRef.current?.scrollTop ?? 0;
    const sentFiles = pendingFiles;
    const sentReply = reply;
    const sentMentions = mentions.filter((id) => activeMemberIds.has(id));
    sendingSequence.current += 1;
    const sendId = sendingSequence.current;
    const sentAt = new Date();
    followOwnSend();
    setOutgoing(items => [...items, { id: sendId, fileNames: sentFiles.map(file => file.name), message: {
      id: `sending:${sendId}`, chatId: chat.id, authorId: currentUserId, body: sentText, entities: sentDocument.entities,
      time: sentAt.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }), createdAt: sentAt.toISOString(),
      replyToMessageId: sentReply?.id, replyQuote: sentReply?.selectedQuote,
    } }]);
    if (sentText) {
      setSendingText({ id: sendingSequence.current, text: sentText, entities: sentDocument.entities, scrollLeft: sentScrollLeft, scrollTop: sentScrollTop, height: composerInputRef.current?.getBoundingClientRect().height ?? 0 });
    }
    // Snapshot and release the composer before any network work. Acknowledgements
    // must never clear text/files/reply belonging to the next message.
    setDraft(""); setPendingFiles([]); setReply(undefined); setMentions([]); setMentionPicker(false);
    draftEdited.current = true;
    void workspacePlatform.clearDraft(draftKey).catch(() => undefined);
    if (fileInputRef.current) fileInputRef.current.value = "";
    const revision = composerRevision.current;
    submittedRevision.current = revision;
    focusAfterSend.current = true;
    setError(""); setPendingSendCount((count) => count + 1);
    // Serialize explicit sends, not typing; no automatic retry after an uncertain response.
    sendQueue.current = sendQueue.current.then(async () => {
      try {
        const message = await onSendMessage(chat.id, sentText || "Файл", sentFiles, {
          replyToMessageId: sentReply?.id,
          replyQuote: sentReply?.selectedQuote,
          entities: sentDocument.entities,
          mentionUserIds: sentMentions,
        });
        if (!message)
          throw new Error(
            "Сообщение не отправлено. Текст сохранён — попробуйте снова.",
          );
        // Files are not part of the acknowledgement; the history read brings them.
        if (!sentFiles.length) history.confirm(message);
        setSettledIds(ids => new Set([...ids, message.id]));
        setOutgoing(items => items.map(item => item.id === sendId ? { ...item, confirmedId: message.id } : item));
      } catch (cause) {
        const failure = cause instanceof Error ? cause.message : "Не удалось отправить сообщение";
        setOutgoing(items => items.filter(item => item.id !== sendId));
        if (composerRevision.current === revision) {
          setSendingText(undefined);
          setDraftDocument(sentText, sentDocument.entities);
          setPendingFiles(sentFiles); setReply(sentReply); setMentions(sentMentions);
          setError(failure);
        } else {
          setFailedSends((items) => [...items, { id: sendId, text: sentText, entities: sentDocument.entities, files: sentFiles, reply: sentReply, mentions: sentMentions, error: failure }]);
        }
      } finally {
        setPendingSendCount((count) => count - 1);
      }
    });
  };
  const saveEdit = () => {
    if (!editing || busy || !editBody.trim()) return;
    focusAfterSend.current = true;
    void run(async () => {
      await onEditMessage(
        editing,
        editBody.trim(),
        editMentions.filter((id) => activeMemberIds.has(id)),
        trimRichDocument(editBody, editEntities).entities,
      );
      setEditing(undefined);
      setEditBody("");
      setEditMentions([]);
      setMentionPicker(false);
    });
  };
  const taskForChat = chat.contextType === "task"
    ? tasks.find((task) => task.id === chat.contextId) : undefined;
  const currentExecutor = taskForChat?.assigneeId === currentUserId
    || taskForChat?.participants.some((person) => person.userId === currentUserId && person.role === "co_assignee");
  const canRequestDeadline = !!onRequestTaskDeadline && !!taskForChat?.dueAt
    && !!currentExecutor && taskForChat.authorId !== currentUserId
    && !["completed", "cancelled"].includes(taskForChat.status)
    && !taskForChat.deadlineRequests?.some((item) => item.status === "pending");
  const canDecideDeadline = taskForChat?.authorId === currentUserId;
  const requestDeadline = async () => {
    if (!taskForChat?.dueAt || !onRequestTaskDeadline || deadlineBusy) return;
    const proposed = new Date(deadlineDate);
    if (!Number.isFinite(proposed.getTime()) || proposed.getTime() <= Math.max(Date.now(), new Date(taskForChat.dueAt).getTime())) {
      setDeadlineError("Выберите дату и время позже текущего срока и настоящего момента.");
      return;
    }
    if (!deadlineReason.trim()) { setDeadlineError("Укажите причину переноса."); return; }
    setDeadlineError("");
    setDeadlineBusy(true);
    try {
      if (await onRequestTaskDeadline(taskForChat, proposed.toISOString(), deadlineReason.trim())) {
        setDeadlineOpen(false);
        setDeadlineReason("");
      }
    } finally {
      setDeadlineBusy(false);
    }
  };
  const decideDeadline = useCallback(async (requestId: string, approved: boolean) => {
    if (!taskForChat || !onDecideTaskDeadline || deadlineDecisionId) return;
    setDeadlineDecisionId(requestId);
    setDeadlineError("");
    try {
      await onDecideTaskDeadline(taskForChat, requestId, approved);
    } finally {
      setDeadlineDecisionId(undefined);
    }
  }, [taskForChat, onDecideTaskDeadline, deadlineDecisionId]);
  // Keep typing local: unchanged history must not rebuild rich message subtrees.
  const sharedRowInputs = useMemo(() => [taskForChat, people, canDecideDeadline, onDecideTaskDeadline, deadlineDecisionId, decideDeadline, motionDisabled, currentUserId, query, pinnedOpen,
    onLoadAttachment, personName, personById, token, onOpenFeedPost, onDownloadAttachment, canSend, busy, run, onReactMessage, isPaintPending, revealMessage, interfaceMessage, locale],
  [taskForChat, people, canDecideDeadline, onDecideTaskDeadline, deadlineDecisionId, decideDeadline, motionDisabled, currentUserId, query, pinnedOpen,
    onLoadAttachment, personName, personById, token, onOpenFeedPost, onDownloadAttachment, canSend, busy, run, onReactMessage, isPaintPending, revealMessage, interfaceMessage, locale]);
  const messageRows = useMemo(() => renderedMessages.map((message, index) => {
          const parent = message.replyToMessageId
            ? activeMessagesById.get(message.replyToMessageId) ?? replyPreviews.get(message.replyToMessageId) : undefined;
          const date = message.createdAt
            ? formatRussianDate(new Date(message.createdAt))
            : "История переписки";
          const previous = renderedMessages[index - 1]?.createdAt;
          const previousDate = previous
            ? formatRussianDate(new Date(previous))
            : "История переписки";
          const deadlineRequest = message.systemKind === "task_deadline_request"
            ? taskForChat?.deadlineRequests?.find((item) => item.messageId === message.id) : undefined;
          const showDate = index === 0 || date !== previousDate;
          const arriving = arrivingIds.has(message.id);
          const removing = removingMessage?.message.id === message.id ? removingMessage : undefined;
          const reactionTarget = reactionTargetId === message.id;
          const messageAttachments = attachmentsByMessage.get(message.id) ?? [];
          const parentPreview = parent ? replyPreview(parent, attachments, message.replyQuote) : undefined;
          const own = message.authorId === currentUserId;
          const groupedWithPrevious = !query && message.id !== unreadMessageId && messagesShareBubbleGroup(renderedMessages[index - 1], message);
          const following = renderedMessages[index + 1] ?? pendingOutgoing[0]?.message;
          const groupedWithNext = !query && following?.id !== unreadMessageId && messagesShareBubbleGroup(message, following);
          const inputs = [...sharedRowInputs, message, parent, parentPreview, showDate, message.id === unreadMessageId, arriving, removing,
            reactionTarget, groupedWithPrevious, groupedWithNext, ...messageAttachments];
          return <MessageRow key={message.id} inputs={inputs} render={() => {
          const unreadDivider = !pinnedOpen && message.id === unreadMessageId
            ? <div className="message-unread-divider" role="separator" aria-label="Непрочитанные сообщения">Непрочитанные сообщения</div> : null;
          if (message.systemKind) {
            const systemText = localizeSystemChatMessage(message, locale, deadlineRequest?.reason);
            return <div data-message-row-id={message.id}>
              {showDate && <div className="date-separator">{date}</div>}
              {unreadDivider}
              {deadlineRequest ? <div className="task-deadline-message" data-message-id={message.id} role="group" aria-label="Запрос переноса срока">
                <strong>{interfaceMessage("Перенос срока · {0}", [translateText(deadlineRequest.status === "pending" ? "ожидает решения" : deadlineRequest.status === "approved" ? "подтверждён" : deadlineRequest.status === "rejected" ? "отклонён" : "неактуален", locale)])}</strong>
                <small>{interfaceMessage("Запросил: {0}", [people.find((person) => person.id === deadlineRequest.requesterUserId)?.name ?? "Исполнитель"])}</small>
                <p><MessageTextAnimate key={`${message.id}:${arriving}`} enabled={arriving} disabled={motionDisabled}>{systemText}</MessageTextAnimate></p>
                <div><span>{interfaceMessage("Было: {0}", [formatRussianDateTime(new Date(deadlineRequest.oldDueAt))])}</span><span>{interfaceMessage("Предложено: {0}", [formatRussianDateTime(new Date(deadlineRequest.proposedDueAt))])}</span></div>
                {deadlineRequest.status === "pending" && canDecideDeadline && onDecideTaskDeadline ? <div className="task-deadline-message-actions">
                  <Button appearance="primary" disabled={!!deadlineDecisionId} onClick={() => void decideDeadline(deadlineRequest.id, true)}>Подтвердить перенос</Button>
                  <Button appearance="secondary" disabled={!!deadlineDecisionId} onClick={() => void decideDeadline(deadlineRequest.id, false)}>Отклонить</Button>
                </div> : null}
                <time>{message.time}</time>
              </div> : <div className="message-system" data-message-id={message.id} role="note">
                <span><MessageTextAnimate key={`${message.id}:${arriving}`} enabled={arriving} disabled={motionDisabled}>{systemText}</MessageTextAnimate></span><time>{message.time}</time>
              </div>}
            </div>;
          }
          const groupPosition = groupedWithPrevious
            ? groupedWithNext ? "is-group-middle" : "is-group-last"
            : groupedWithNext ? "is-group-first" : "";
          const voiceAttachments = messageAttachments.filter((attachment) => attachment.mediaKind === "voice");
          const mediaOnly = !!onLoadAttachment && !message.deletedAt && !message.forwarded && !message.zoomInvitation
            && messageAttachments.length > 0 && messageAttachments.every(attachment => fileViewerKind(attachment) === "image");
          const mediaCaption = mediaOnly && message.body.trim() !== "Файл" ? message.body : "";
          const singlePhoto = mediaCaption.trim() && messageAttachments.length === 1 ? messageAttachments[0] : undefined;
          const photoWidth = singlePhoto ? attachmentImageFrame(singlePhoto, "media").width : 0;
          const documentOnly = !message.deletedAt && !message.forwarded && !message.zoomInvitation
            && messageAttachments.length > 0 && messageAttachments.every(attachment => attachment.mediaKind !== "voice"
              && !["image", "video", "audio"].includes(fileViewerKind(attachment)));
          const voiceOnly = !message.deletedAt && !message.zoomInvitation && message.forwarded?.kind !== "feed"
            && voiceAttachments.length > 0 && voiceAttachments.length === messageAttachments.length;
          const mentionFooter = !message.deletedAt && !!message.mentionUserIds?.length
            && !messageAttachments.length && !message.forwarded && !message.zoomInvitation;
          return (
            <div data-message-row-id={message.id} className={`message-row ${groupPosition}${removing ? ` is-removing is-${removing.phase}` : ""}`} style={removing ? { height: removing.phase === "exiting" ? 0 : removing.height } : undefined}>
              {showDate && (
                <div className="date-separator">{date}</div>
              )}
              {unreadDivider}
              <SelectableMessage
                messageId={message.id}
                label={interfaceMessage("Выделить сообщение: {0}", [message.body.slice(0, 80) || "Файл"])}
                data-message-id={message.id}
                className={`message ${own ? "own" : ""} ${message.isPinned ? "message-pinned" : ""} ${message.mentionUserIds?.includes(currentUserId) ? "message-mentioned" : ""}`}
                onContextMenu={(event) => {
                  event.preventDefault();
                  const textRoot = event.currentTarget.querySelector<HTMLElement>("[data-message-text]");
                  const selectedQuote = textRoot ? editorSelection(textRoot) : undefined;
                  setContextMenu({ messageId: message.id, selectedQuote, x: event.clientX, y: event.clientY, portalContainer: menuPortalContainerFor(event.currentTarget) });
                }}
                onKeyDown={(event) => {
                  if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                    event.preventDefault();
                    const rect = event.currentTarget.getBoundingClientRect();
                    setContextMenu({ messageId: message.id, x: rect.left + 28, y: rect.top + 28, portalContainer: menuPortalContainerFor(event.currentTarget) });
                  }
                }}
                tabIndex={0}
                onPointerEnter={(event) => {
                  window.clearTimeout(reactionHoverTimer.current);
                  if (event.pointerType === "touch" || event.buttons & 1 || event.currentTarget.contains(document.activeElement)) return;
                  setReactionTargetId(undefined);
                  reactionHoverTimer.current = window.setTimeout(() => setReactionTargetId(message.id), 500);
                }}
                onPointerLeave={(event) => {
                  window.clearTimeout(reactionHoverTimer.current);
                  if (isPaintPending()) return;
                  if (event.currentTarget.contains(document.activeElement)) return;
                  setReactionTargetId((current) => current === message.id ? undefined : current);
                }}
                onFocus={() => {
                  window.clearTimeout(reactionHoverTimer.current);
                  if (isPaintPending()) return;
                  setReactionTargetId(message.id);
                }}
                onBlur={(event) => {
                  if (isPaintPending()) return;
                  if (!event.currentTarget.contains(event.relatedTarget)) setReactionTargetId((current) => current === message.id ? undefined : current);
                }}
              >
                {!own && (groupedWithNext ? <span className="message-avatar-spacer" aria-hidden="true" /> :
                  <EmployeeProfileLink className="message-sender-avatar" userId={message.authorId} personName={personName(message.authorId)}>
                    {personById(message.authorId) ? <ProfileAvatar person={personById(message.authorId)!} token={token} size={32} /> : <Avatar name={personName(message.authorId)} size={32} color="colorful" />}
                  </EmployeeProfileLink>
                )}
                <div className="message-content">
                  <div style={photoWidth >= 220 ? { width: photoWidth } : undefined}
                    className={`message-body${message.forwarded || message.zoomInvitation || messageAttachments.length ? " has-rich-content" : ""}${messageAttachments.length ? " has-attachments" : ""}${mediaOnly ? ` is-media-message${mediaCaption || parent || message.mentionUserIds?.length ? " has-media-caption" : ""}` : ""}${documentOnly ? " is-document-message" : ""}${voiceOnly ? " is-voice-message" : ""}${message.zoomInvitation && !message.deletedAt ? " is-conference-message" : ""}`}>
                    {!own && (groupedWithPrevious
                      ? <span className="sr-only">{interfaceMessage("Сообщение от {0}", [personName(message.authorId)])}</span>
                      : <EmployeeProfileLink userId={message.authorId} personName={personName(message.authorId)}><strong>{personName(message.authorId)}</strong></EmployeeProfileLink>)}
                    {parent && (
                      <button type="button" className="message-quote" data-satin-excluded="true"
                        aria-label={interfaceMessage("К исходному сообщению от {0}", [personName(parent.authorId)])}
                        onClick={() => revealMessage(parent.id)}>
                        <strong>{personName(parent.authorId)}</strong>
                        <span translate="no">{parentPreview}</span>
                      </button>
                    )}
                    {message.zoomInvitation && !message.deletedAt ? <ZoomInvitationCard messageId={message.id} invitation={message.zoomInvitation} people={people} token={token} />
                      : message.forwarded ? <ForwardedMessage message={message} voice={voiceOnly} onOpenPost={onOpenFeedPost} animateText={arriving} motionDisabled={motionDisabled} />
                      : voiceAttachments.length === 0 && !mediaOnly && !(messageAttachments.length && message.body.trim() === "Файл") ? <p className="message-text" data-message-text><MessageTextAnimate entities={message.entities} key={`${message.id}:${arriving}`} enabled={arriving} disabled={motionDisabled}>{message.body}</MessageTextAnimate></p> : null}
                    {!message.deletedAt && (
                      <>
                        {!!message.mentionUserIds?.length && !mentionFooter && (
                          <div className="message-mentions">
                            {message.mentionUserIds.map((id) => (
                              <EmployeeProfileLink key={id} userId={id} personName={personName(id)}>@{personName(id)}</EmployeeProfileLink>
                            ))}
                          </div>
                        )}
                        {voiceAttachments.map((attachment, voiceIndex) => (
                          <VoiceMessagePlayer key={attachment.id} attachment={attachment} onLoad={onLoadAttachment}
                            metadata={voiceOnly && voiceIndex === voiceAttachments.length - 1 ? <MessageMetadata message={message} own={own} /> : undefined} />
                        ))}
                        {message.body && !message.zoomInvitation && message.forwarded?.kind !== "feed" ? <MessageLinkPreviews body={message.body} token={token} /> : null}
                        <AttachmentChips
                          attachments={messageAttachments.filter((attachment) => attachment.mediaKind !== "voice")}
                          onDownload={onDownloadAttachment}
                          onLoad={onLoadAttachment}
                          presentation={mediaOnly ? "media" : undefined}
                          documentMetadata={documentOnly ? <MessageMetadata message={message} own={own} /> : undefined}
                        />
                        {mediaCaption ? <p className="message-text message-media-caption" data-message-text><RichMessageText text={mediaCaption} entities={message.entities} /></p> : null}
                      </>
                    )}
                    {mentionFooter ? <div className="message-mentions-footer">
                      <div className="message-mentions">{message.mentionUserIds?.map(id =>
                        <EmployeeProfileLink key={id} userId={id} personName={personName(id)}>@{personName(id)}</EmployeeProfileLink>)}</div>
                      <MessageMetadata message={message} own={own} />
                    </div> : !voiceOnly && !documentOnly ? <MessageMetadata message={message} own={own} /> : null}
                    {!message.deletedAt && (
                      <div className={`message-actions message-reaction-trigger ${reactionTarget ? "is-visible" : ""}`} role="group" aria-label="Реакция на сообщение">
                        <ReactionPicker userId={currentUserId} disabled={!canSend || busy} ownMessage={own}
                          active={(message.reactions ?? []).filter((item) => item.reactedByCurrentUser).map((item) => item.emoji)}
                          onSelect={(emoji) => void run(() => onReactMessage(message, emoji))} />
                        <Button className="browser-message-menu" appearance="subtle" icon={<MoreHorizontal20Regular />}
                          aria-label="Действия сообщения" aria-haspopup="menu" onClick={(event) => {
                            const rect = event.currentTarget.getBoundingClientRect();
                            setContextMenu({ messageId: message.id, x: rect.left, y: rect.bottom, portalContainer: menuPortalContainerFor(event.currentTarget), trigger: event.currentTarget });
                          }} />
                      </div>
                    )}
                  </div>
                  {!!message.reactions?.length && (
                    <div className="message-reactions" aria-label="Реакции на сообщение">
                      {message.reactions.map((reaction) => (
                        <MessageReactionChip
                          key={reaction.emoji}
                          reaction={reaction}
                          people={people}
                          token={token}
                          disabled={!canSend || busy}
                          onOpenDetails={(event) => {
                            setContextMenu(undefined);
                            const rect = event.currentTarget.getBoundingClientRect();
                            setReactionQuick({ messageId: message.id, emoji: reaction.emoji, x: "clientX" in event ? event.clientX : rect.left, y: "clientY" in event ? event.clientY : rect.bottom, anchor: event.currentTarget });
                          }}
                          onToggle={() => void run(() => onReactMessage(message, reaction.emoji))}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </SelectableMessage>
            </div>
          );
          }} />;
        }), [renderedMessages, sharedRowInputs, pendingOutgoing, activeMessagesById, replyPreviews, attachmentsByMessage, arrivingIds, unreadMessageId, currentUserId, query, attachments, removingMessage, reactionTargetId,
    taskForChat, people, canDecideDeadline, onDecideTaskDeadline, deadlineDecisionId, decideDeadline, motionDisabled, pinnedOpen, onLoadAttachment, personName, personById, token, onOpenFeedPost, onDownloadAttachment, canSend, busy, run, onReactMessage, isPaintPending, revealMessage, interfaceMessage, locale]);
  const outgoingRows = pendingOutgoing.map((item, index) => {
    const { message } = item;
    const parent = message.replyToMessageId
      ? activeMessagesById.get(message.replyToMessageId) ?? replyPreviews.get(message.replyToMessageId) : undefined;
    const groupedWithPrevious = messagesShareBubbleGroup(pendingOutgoing[index - 1]?.message ?? renderedMessages.at(-1), message);
    const groupedWithNext = messagesShareBubbleGroup(message, pendingOutgoing[index + 1]?.message);
    return <div key={message.id} data-message-row-id={message.id} data-message-pending=""
      className={`message-row ${groupedWithPrevious ? groupedWithNext ? "is-group-middle" : "is-group-last" : groupedWithNext ? "is-group-first" : ""}`}>
      <div className="message own is-pending"><div className="message-content"><div className="message-body">
        {parent ? <div className="message-quote"><strong>{personName(parent.authorId)}</strong><span translate="no">{replyPreview(parent, attachments, message.replyQuote)}</span></div> : null}
        {message.body ? <p className="message-text"><MessageTextAnimate key={`${message.id}:${arrivingIds.has(message.id)}`} entities={message.entities} enabled={arrivingIds.has(message.id)} disabled={motionDisabled}>{message.body}</MessageTextAnimate></p> : null}
        {item.fileNames.map((name, fileIndex) => <span key={fileIndex} className="message-pending-file" translate="no"><Attach24Regular aria-hidden="true" />{name}</span>)}
        <MessageMetadata message={message} own pending />
      </div></div></div>
    </div>;
  });
  return (
    <MessengerFileDropSurface className={`conversation-pane${embedded ? " embedded-conversation" : ""}${voiceOpen ? " has-voice-draft" : ""}`}
      title={chat.title} blockedReason={pinnedOpen ? "Вернитесь к переписке, чтобы отправить файлы" : fileDropBlocked} receive={acceptFiles} reject={setError}>
      <header className={`conversation-header${selectionMode ? " has-message-selection" : ""}`} style={pinnedOpen ? { display: "none" } : undefined}>
        {!embedded ? <Button className="compact-back" data-satin-excluded="true" appearance="subtle" icon={<ChevronLeft20Regular />} onClick={onBack}>К списку чатов</Button> : null}
        <div className="conversation-identity">
          {chat.canEditAvatar && chatActions.setAvatar ? <WorkspaceDialog open={avatarPickerOpen}
            onOpenChange={(_, data) => { if (data.open) setAvatarDraft(chat.avatarIconKey ?? defaultChatIcon(chat)); setAvatarPickerOpen(data.open); }}>
            <DialogTrigger disableButtonEnhancement><button {...avatarRestoreFocusTarget} type="button" className="chat-avatar-edit-trigger" aria-label="Изменить иконку чата" title="Изменить иконку чата">
              <ChatAvatar chat={chat} currentUserId={currentUserId} people={people} token={token} size={compact ? 40 : 56} />
            </button></DialogTrigger>
            <DialogSurface className="chat-avatar-picker" aria-label="Иконка чата"><DialogBody>
              <DialogTitle>Иконка чата</DialogTitle>
              <DialogContent>
              <ChatIconPicker value={avatarDraft} onChange={setAvatarDraft} disabled={busy} />
              <p>Иконку увидят все участники чата.</p>
              {error ? <WorkspaceNotice tone="error" className="messenger-error" role="alert">{error}</WorkspaceNotice> : null}
              </DialogContent>
              <DialogActions className="chat-dialog-actions">
                <Button onClick={() => setAvatarPickerOpen(false)}>Отмена</Button>
                <Button aria-disabled={busy} onClick={() => { if (!busy) void run(async () => { await chatActions.setAvatar!(chat.id, null); setAvatarPickerOpen(false); }); }}>По умолчанию</Button>
                <Button appearance="primary" aria-disabled={busy} onClick={() => { if (!busy) void run(async () => { await chatActions.setAvatar!(chat.id, avatarDraft); setAvatarPickerOpen(false); }); }}>{busy ? "Сохраняем…" : "Сохранить иконку"}</Button>
              </DialogActions>
            </DialogBody></DialogSurface>
          </WorkspaceDialog> : <ChatAvatar chat={chat} currentUserId={currentUserId} people={people} token={token} size={compact ? 40 : 56} />}
          <div>
          <h2 translate="no">{chat.title}</h2>
          <p>
            {chat.kind === "direct"
              ? "Личный диалог"
              : interfaceMessage("{0} участников · {1}", [chat.members.length, chat.kind === "group" ? "Закрытая группа" : "Рабочий чат"])}
          </p>
          </div>
        </div>
        <BrowserChatActions compact={compactBrowser}>
          {compactBrowser ? <Button appearance="subtle" icon={<Search24Regular />} onClick={() => { setSearchOpen((value) => !value); if (searchOpen) setQuery(""); }}>{searchOpen ? "Закрыть поиск" : "Поиск в переписке"}</Button> : null}
          {canRequestDeadline ? <Button appearance="secondary" icon={<CalendarLtr24Regular />} aria-expanded={deadlineOpen} onClick={() => {
            if (!deadlineOpen && taskForChat?.dueAt) {
              const next = new Date(Math.max(Date.now(), new Date(taskForChat.dueAt).getTime()) + 24 * 60 * 60_000);
              setDeadlineDate(new Date(next.getTime() - next.getTimezoneOffset() * 60_000).toISOString().slice(0, 16));
              setDeadlineError("");
            }
            setDeadlineOpen((current) => !current);
          }}>Попросить перенос срока</Button> : null}
          <Popover positioning="below-end" trapFocus>
            <PopoverTrigger disableButtonEnhancement><Button className="chat-background-trigger" appearance="subtle" icon={<Color24Regular />} aria-label="Выбрать фон переписки">Фон</Button></PopoverTrigger>
            <PopoverSurface className="chat-background-picker" aria-label="Фон переписки">
              <strong>Фон переписки</strong>
              <p>Ваш выбор действует во всех чатах на этом устройстве.</p>
              <div className="chat-background-options">
                {chatBackgrounds.map((option) => <button key={option.id} type="button" aria-pressed={chatBackground === option.id} onClick={() => { setChatBackground(option.id); saveChatBackground(currentUserId, option.id); }}>
                  <span className={`chat-background-preview is-${option.id}`} aria-hidden="true" />
                  <span><strong>{option.label}</strong><small>{option.description}</small></span>
                </button>)}
              </div>
            </PopoverSurface>
          </Popover>
          {!embedded ? <>
          {chat.contextId && (chat.contextType === "task" || chat.contextType === "project" || chat.contextType === "project_hub" || chat.contextType === "trip" || chat.contextType === "grant") ? <Button appearance="secondary" icon={<Open24Regular />} onClick={() => onOpenContext?.(chat.contextType as "task" | "project" | "project_hub" | "trip" | "grant", chat.contextId!)}>
            {chat.contextType === "task" ? "Открыть задачу" : chat.contextType === "trip" ? "Открыть поездку" : chat.contextType === "grant" ? "Открыть грант" : "Открыть проект"}
          </Button> : null}
          {onCreateCalendarEventFromChat ? <Button
            className="conversation-calendar-action"
            appearance="secondary"
            icon={<CalendarLtr24Regular />}
            disabled={busy}
            onClick={() => onCreateCalendarEventFromChat(chat)}
          >
            Мероприятие
          </Button> : null}
          <Button {...restoreFocusTarget} icon={<PeopleTeam24Regular />} aria-label={chat.kind === "group" ? "Участники и права" : undefined} onClick={onManage}>
            Участники
          </Button>
          </> : null}
        </BrowserChatActions>
        <div className="message-selection-toolbar" hidden={!selectionMode} role="region" aria-label="Выделенные сообщения"
          onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); paint.stop(); cancelSelection(); } }}>
          <span role="status">{interfaceMessage("Выбрано: {0}", [selectionCount])}</span>
          <Button appearance="primary" aria-label="Переслать выбранные" disabled={!selectionCount} icon={<Forward size={20} />}
            onClick={forwardSelected}>Переслать</Button>
          <Button aria-label="Отменить выделение" title="Отменить выделение" className="message-selection-cancel"
            icon={<Dismiss24Regular />} onClick={() => { paint.stop(); cancelSelection(); }} />
        </div>
      </header>
      {pinnedOpen ? <header className="pinned-history-header">
        <Button ref={pinnedBackRef} shape="circular" className="ws-navigation-arrow" appearance="subtle" icon={<ChevronLeft20Regular />} aria-label="Вернуться к переписке" onClick={() => setPinnedMode(false)} />
        <div><h2>{interfaceMessage("Закреплённые сообщения · {0}", [orderedPins.length])}</h2><small translate="no">{chat.title}</small></div>
        {compactBrowser ? <Button shape="circular" className="ws-navigation-arrow pinned-history-search" appearance="subtle" icon={<Search24Regular />} aria-label={searchOpen ? "Закрыть поиск в закреплённых сообщениях" : "Поиск в закреплённых сообщениях"} aria-expanded={searchOpen} onClick={() => {
          setSearchOpen(value => !value);
          if (searchOpen) setQuery("");
          else requestAnimationFrame(() => scrollRef.current?.closest(".conversation-pane")?.querySelector<HTMLInputElement>(".conversation-search input")?.focus());
        }} /> : null}
        {selectionMode ? <div className="message-selection-toolbar" role="region" aria-label="Выделенные сообщения"
          onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); paint.stop(); cancelSelection(); } }}>
          <span role="status">{interfaceMessage("Выбрано: {0}", [selectionCount])}</span>
          <Button appearance="primary" aria-label="Переслать выбранные" disabled={!selectionCount} icon={<Forward size={20} />}
            onClick={forwardSelected}>Переслать</Button>
          <Button aria-label="Отменить выделение" title="Отменить выделение" className="message-selection-cancel"
            icon={<Dismiss24Regular />} onClick={() => { paint.stop(); cancelSelection(); }} />
        </div> : null}
      </header> : null}
      {!pinnedOpen && latestPinned ? <div className="pinned-message-bar">
            {latestPinnedAttachment && fileViewerKind(latestPinnedAttachment) === "image" ? <AttachmentImage attachment={latestPinnedAttachment} onLoad={onLoadAttachment} onOpen={cyclePinned} /> : (latestPinnedAttachment || latestPinned.attachmentName) ? <span className="pinned-message-file" aria-hidden="true"><Attach24Regular /></span> : null}
            <button type="button" className="pinned-message-preview" onClick={cyclePinned}>
              <strong>Закреплённое сообщение</strong><span translate="no">{replyPreview(latestPinned, attachments)}</span>
            </button>
            <Tooltip content={voiceOpen ? "Завершите голосовую запись перед просмотром закреплённых сообщений" : "Показать закреплённые сообщения"} relationship="description">
              <Button ref={pinnedTriggerRef} className="pinned-message-trigger" appearance="subtle" icon={<Pin24Regular />} aria-label={interfaceMessage("Закреплено: {0}", [orderedPins.length])} aria-expanded={pinnedOpen} aria-disabled={voiceOpen} onClick={() => { if (!voiceOpen) setPinnedMode(true); }} />
            </Tooltip>
      </div> : null}
      {deadlineOpen && canRequestDeadline ? <div className="task-deadline-request-popover" role="region" aria-label="Запрос переноса срока">
        <strong>Новый срок задачи</strong>
        <p>Постановщик увидит запрос прямо в чате задачи.</p>
        <label>Дата и время<WorkspaceDateTimePicker ariaLabel="Запрашиваемый срок" value={deadlineDate} min={taskForChat?.dueAt ? new Date(new Date(taskForChat.dueAt).getTime() - new Date(taskForChat.dueAt).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : undefined} onChange={setDeadlineDate} /></label>
        <label>Причина<Textarea aria-label="Причина переноса срока" value={deadlineReason} onChange={(_, data) => setDeadlineReason(data.value)} placeholder="Что мешает завершить задачу в срок?" /></label>
        {deadlineError ? <span role="alert">{deadlineError}</span> : null}
        <div className="task-deadline-request-actions"><Button appearance="subtle" disabled={deadlineBusy} onClick={() => setDeadlineOpen(false)}>Отмена</Button><Button appearance="primary" disabled={deadlineBusy || !deadlineReason.trim()} onClick={() => void requestDeadline()}>{deadlineBusy ? "Отправляем…" : "Отправить запрос в чат"}</Button></div>
      </div> : null}
      {personalPreferences?.archivedChatIds.includes(chat.id) && <div className="chat-archive-banner">
        <span>Этот чат в вашем архиве</span>
        <Button size="small" appearance="subtle" disabled={busy || !onPersonalChat} onClick={() => void run(() => onPersonalChat!(chat.id, "unarchive"))}>Вернуть из архива</Button>
      </div>}
      <div className="conversation-search" hidden={compactBrowser && !searchOpen}>
        <Input
          aria-label="Поиск в переписке"
          placeholder="Найти сообщение в этом чате"
          contentBefore={<Search24Regular />}
          value={query}
          onChange={(_, data) => setQuery(data.value)}
        />

      </div>
        <div className="message-history">
        <div className="message-scroll" data-pinned-only={pinnedOpen ? "" : undefined} data-message-selection={selectionMode ? "" : undefined} data-chat-background={chatBackground} aria-label="Переписка" aria-live="polite" aria-busy={history.loading} data-message-window-size={activeMessages.length} ref={bindScrollPane}
        tabIndex={-1} onPointerDownCapture={event => {
          window.clearTimeout(reactionHoverTimer.current);
          // Keep secondary click from focusing a row and rebuilding the history
          // for hover reactions before its native contextmenu event is delivered.
          if (event.pointerType === "mouse" && event.button === 2
            && (event.target as HTMLElement).closest(".message[data-message-id]")) event.preventDefault();
          paint.onPointerDown(event);
        }} onPointerMove={paint.onPointerMove}
        onPointerUp={paint.onPointerUp} onPointerCancel={paint.stop} onLostPointerCapture={paint.stop} onClickCapture={paint.onClickCapture}
        onKeyDown={event => {
          if (event.defaultPrevented) return;
          if (selectionMode && event.key === "Escape") { event.preventDefault(); paint.stop(); cancelSelection(); }
          if (event.key === "PageUp" || event.key === "Home") requestEdge(event.currentTarget, "older");
          if (event.key === "PageDown" || event.key === "End") requestEdge(event.currentTarget, "newer");
        }}
        onWheel={(event) => {
          cancelArrivalMotion();
          if (event.deltaY) requestEdge(event.currentTarget, event.deltaY < 0 ? "older" : "newer");
        }} onPointerDown={cancelArrivalMotion}
        onLoadCapture={scrollNavigation.onScroll}
        onScroll={(event) => {
          const pane = event.currentTarget;
          const before = lastScrollTop.current;
          lastScrollTop.current = pane.scrollTop;
          followLatest.current = !history.page.hasNewer && pane.scrollHeight - pane.scrollTop - pane.clientHeight < 80;
          if (!pinnedOpen && !query.trim() && history.ready) {
            lastViewportAnchor.current = followLatest.current ? undefined : captureMessageAnchor(pane);
          }
          if (pane.scrollTop < before - 1) requestEdge(pane, "older");
          if (pane.scrollTop > before + 1) requestEdge(pane, "newer");
          paint.onScroll(); scrollNavigation.onScroll();
        }}>
        {history.page.hasOlder ? <div className="message-history-edge">
          <Button size="small" appearance="subtle" aria-disabled={history.loading} onClick={() => {
            if (!history.loading) history.navigate({ kind: "older" });
          }}>Загрузить более ранние сообщения</Button>
        </div> : history.change === "older" && history.ready ? <span className="sr-only" role="status">Начало истории</span> : null}
        {history.loading && history.requestKind !== "refresh" ? <span className="message-history-loading sr-only" role="status">Загрузка сообщений…</span> : null}
        {history.ready && !arrivalMessages.length && !history.loading && !history.error && (pinnedOpen
          ? <div className="pinned-history-empty">{query.trim() ? "Закреплённые сообщения не найдены" : "Нет закреплённых сообщений"}</div>
          : <div className="empty-compact">{query.trim() ? "Сообщения не найдены" : "Начните разговор — отправьте первое сообщение"}</div>)}
        <MessageSelectionContext.Provider value={selection}>{messageRows}</MessageSelectionContext.Provider>
        {outgoingRows}
        {history.page.hasNewer ? <div className="message-history-edge">
          <Button size="small" appearance="subtle" aria-disabled={history.loading} onClick={() => {
            if (!history.loading) history.navigate({ kind: "newer" });
          }}>Загрузить более новые сообщения</Button>
        </div> : history.change === "newer" && history.ready ? <span className="sr-only" role="status">Конец истории</span> : null}
      </div>
        {history.error ? <div className="message-history-edge message-history-error">
          <span role="alert">{history.error}</span>
          <Button size="small" appearance="subtle" onClick={history.retry}>Повторить загрузку</Button>
          {!history.ready && history.requestKind === "around" ? <Button size="small" appearance="subtle" onClick={() => {
            setMessageToReveal(undefined); history.navigate({ kind: "latest" });
          }}>К последним сообщениям</Button> : null}
        </div> : null}
      <div className={`message-jump-latest${scrollNavigation.visible ? " is-visible" : ""}`} aria-hidden={!scrollNavigation.visible} inert={!scrollNavigation.visible}>
        <Button shape="circular" className="ws-navigation-arrow" icon={<ArrowDown size={21} />}
          aria-label={interfaceMessage("К последним сообщениям{0}", [scrollNavigation.unread ? interfaceMessage(" · непрочитанных: {0}", [scrollNavigation.unread]) : ""])}
          title="К последним сообщениям" onClick={() => {
            cancelArrivalMotion();
            setMessageToReveal(undefined);
            if (messageHistoryPaged || history.page.hasNewer) {
              history.navigate({ kind: "latest" });
              scrollRef.current?.focus({ preventScroll: true });
            } else scrollNavigation.jumpToLatest(!motionDisabled);
          }}>
          {scrollNavigation.unread > 0 ? <span className="message-jump-unread" aria-hidden="true">{scrollNavigation.unread > 99 ? "99+" : scrollNavigation.unread}</span> : null}
        </Button>
      </div>
      </div>
      {(() => {
        const message = contextMenu ? activeMessagesById.get(contextMenu.messageId) : undefined;
        if (!contextMenu || !message) return <MessageContextMenu open={false} x={0} y={0}
          portalContainer={menuPortalContainer} onPointerDown={(event) => event.stopPropagation()}>{null}</MessageContextMenu>;
        const own = message.authorId === currentUserId;
        const hasVoice = attachments.some((attachment) => attachment.ownerType === "message" && attachment.ownerId === message.id && attachment.mediaKind === "voice");
        const mayDelete = message.canDelete ?? (own || ["admin", "superadmin"].includes(currentUserRole));
        return <MessageContextMenu x={contextMenu.x} y={contextMenu.y} portalContainer={contextMenu.portalContainer} autoFocus={Boolean(contextMenu.trigger)} onPointerDown={(event) => event.stopPropagation()}
          accessory={<ReactionPicker key={message.id} variant="context" userId={currentUserId} disabled={!canSend || busy} active={(message.reactions ?? []).filter((reaction) => reaction.reactedByCurrentUser).map((reaction) => reaction.emoji)} onSelect={(emoji) => { void run(() => onReactMessage(message, emoji)); setContextMenu(undefined); }} />}>
          <Button disabled={!canSend || (contextMenu.selectedQuote?.text.length ?? 0) > 4096} title={(contextMenu.selectedQuote?.text.length ?? 0) > 4096 ? "Цитата — не более 4096 символов" : undefined} appearance="subtle" icon={<Reply size={20} />} onClick={() => { setReply({ id: message.id, authorId: message.authorId, body: replyPreview(message, attachments).slice(0, 240), selectedQuote: contextMenu.selectedQuote }); setContextMenu(undefined); if (pinnedOpen) setPinnedMode(false, true); else composerInputRef.current?.focus(); }}>{contextMenu.selectedQuote ? "Ответить с цитатой" : "Ответить"}</Button>
          {message.canPin && !message.isPinned ? <Button appearance="subtle" icon={<Pin size={20} />} onClick={() => { void run(() => onPinMessage(message, true)); setContextMenu(undefined); }}>Закрепить</Button> : null}
          {message.isPinned && message.pinProtected ? <span className="message-context-note">Закреп председателя · нельзя снять</span> : null}
          {message.isPinned && !message.pinProtected && message.canUnpinForSelf ? <Button appearance="subtle" icon={<PinOff size={20} />} onClick={() => { void run(() => onPinMessage(message, false, "self")); setContextMenu(undefined); }}>Снять закреп для себя</Button> : null}
          {message.isPinned && !message.pinProtected && (message.canUnpinForAll ?? message.canPin) ? <Button appearance="subtle" icon={<PinOff size={20} />} onClick={() => { void run(() => onPinMessage(message, false, "all")); setContextMenu(undefined); }}>Снять закреп для всех</Button> : null}
          {message.body && !(message.forwarded?.kind === "feed" && !message.forwarded.available) ? <Button appearance="subtle" icon={<Copy size={20} />} onClick={() => {
            setContextMenu(undefined);
            void run(async () => {
              if (!navigator.clipboard?.writeText) throw new Error("Копирование недоступно. Выделите текст и нажмите Ctrl+C.");
              try { await navigator.clipboard.writeText(contextMenu.selectedQuote?.text ?? message.body); }
              catch { throw new Error("Не удалось скопировать. Выделите текст и нажмите Ctrl+C."); }
            });
          }}>{contextMenu.selectedQuote ? "Копировать выделенное" : "Копировать"}</Button> : null}
          {onForwardContent && <Button appearance="subtle" icon={<Forward size={20} />} onClick={() => { setForwarding({ ids: [message.id], preview: message.body.slice(0, 240) }); setContextMenu(undefined); }}>Переслать</Button>}
          {onForwardContent && <Button appearance="subtle" icon={<CheckSquare size={20} />} onClick={() => {
            window.clearTimeout(reactionHoverTimer.current);
            setSelectedIds(new Set([message.id])); setContextMenu(undefined);
            window.requestAnimationFrame(() => scrollRef.current?.querySelector<HTMLInputElement>(".message-select:checked")?.focus({ preventScroll: true }));
          }}>Выделить</Button>}
          <Button appearance="subtle" icon={<ListTodo size={20} />} onClick={() => { setTaskSource({ target: messageHistoryPaged ? messageActionTarget(message) : message, draft: message.body }); setContextMenu(undefined); }}>В задачу</Button>
          {own && message.canEdit && !hasVoice ? <Button appearance="subtle" icon={<Pencil size={20} />} onClick={() => { if (pinnedOpen) setPinnedMode(false, true); startEditing(message); setContextMenu(undefined); }}>Изменить</Button> : null}
          {mayDelete ? <Button className="message-context-delete" appearance="subtle" icon={<Trash2 size={20} />} onClick={() => requestMessageDelete(message, contextMenu.trigger)}>Удалить</Button> : null}
          {message.reactions?.length ? <Popover openOnHover mouseLeaveDelay={messageDetailsLeaveDelay} positioning={messageDetailsPositioning}>
            <PopoverTrigger disableButtonEnhancement>
              <Button appearance="subtle" icon={<Smile size={20} />} onClick={() => { setReactionDialog(message.id); setContextMenu(undefined); }}>{interfaceMessage("Реакции · {0}", [message.reactions.reduce((total, reaction) => total + reaction.count, 0)])}</Button>
            </PopoverTrigger>
            <PopoverSurface className="message-read-receipts-popover" aria-label="Кто поставил реакции" onPointerDown={(event) => event.stopPropagation()}>
              <ReactionPeople reactions={message.reactions} people={people} token={token} onOpenPersonProfile={(id) => { setContextMenu(undefined); onOpenPersonProfile?.(id); }} />
            </PopoverSurface>
          </Popover> : null}
          {own && !message.deletedAt && !message.systemKind && token ? (
            <MessageReadReceipts key={message.id} token={token} chatId={chat.id} messageId={message.id} people={people} />
          ) : null}
        </MessageContextMenu>;
      })()}
      <AnimatePresence>{reactionQuick && reactionQuickMessage ? <ReactionDetailsMenu target={reactionQuick} reactions={reactionQuickMessage.reactions ?? []}
        people={people} token={token} onClose={() => setReactionQuick(undefined)} onOpenPersonProfile={onOpenPersonProfile} /> : null}</AnimatePresence>
      <AnimatePresence>{reactionDialog && <WorkspaceDialog open onOpenChange={(_, data) => { if (!data.open) setReactionDialog(undefined); }}><DialogSurface className="message-reaction-dialog" aria-label="Реакции на сообщение">
        <DialogBody><DialogTitle>Реакции</DialogTitle><DialogContent>
          <div className="message-reaction-summary">{reactionDialog?.reactions?.map((reaction) => <span key={reaction.emoji} aria-label={`${reaction.emoji} ${reaction.count}`}><ReactionEmoji emoji={reaction.emoji} /> {reaction.count}</span>)}</div>
          <ReactionPeople reactions={reactionDialog?.reactions ?? []} people={people} token={token} onOpenPersonProfile={(id) => { setReactionDialog(undefined); onOpenPersonProfile?.(id); }} />
        </DialogContent></DialogBody>
      </DialogSurface></WorkspaceDialog>}</AnimatePresence>
      {error && !avatarPickerOpen && !(attachmentReviewOpen && pendingFiles.length) && (
        <WorkspaceNotice tone="error" className="messenger-error" role="alert">
          {error}
        </WorkspaceNotice>
      )}
      <AnimatePresence>{deleting && (
        <WorkspaceDialog open onOpenChange={(_, data) => { if (!data.open && !busy) setDeleting(undefined); }}>
          <DialogSurface className="chat-delete-dialog"
            backdrop={{ className: "chat-delete-backdrop" }} aria-describedby={deleteDescriptionId}>
            <span className="chat-delete-icon" aria-hidden="true"><Trash2 size={24} strokeWidth={1.6} /></span>
            <DialogBody>
              <DialogTitle>Удалить это сообщение?</DialogTitle>
              <DialogContent id={deleteDescriptionId}>Сообщение исчезнет у всех участников чата. История изменений сохранится для аудита.</DialogContent>
              <DialogActions className="chat-delete-actions">
                <Button disabled={busy} appearance="subtle" onClick={() => setDeleting(undefined)}>Отмена</Button>
          <Button
            className="chat-delete-confirm"
            disabled={busy}
            appearance="primary"
            onClick={() => {
              if (busy) return;
              const target = deleting;
              const row = [...scrollRef.current?.querySelectorAll<HTMLElement>(".message-row") ?? []]
                .find((element) => element.querySelector<HTMLElement>("[data-message-id]")?.dataset.messageId === target.id);
              const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
              locallyRemovedIds.current.add(target.id);
              const visibleTarget = activeMessagesById.get(target.id);
              if (row && visibleTarget && target.authorId === currentUserId && !reduceMotion) {
                setRemovingMessage({ message: visibleTarget, index: visibleMessages.findIndex((message) => message.id === target.id), height: row.getBoundingClientRect().height, phase: "ready" });
                requestAnimationFrame(() => requestAnimationFrame(() => setRemovingMessage((current) => current?.message.id === target.id ? { ...current, phase: "exiting" } : current)));
                removalTimer.current = window.setTimeout(() => setRemovingMessage((current) => current?.message.id === target.id ? { ...current, phase: "done" } : current), 230);
              }
              setDeleting(undefined);
              void run(async () => {
                try {
                  await onDeleteMessage(target);
                  history.remove(target.id);
                  setSelectedIds(current => {
                    if (!current.has(target.id)) return current;
                    const next = new Set(current); next.delete(target.id); return next;
                  });
                  if (reply?.id === target.id) setReply(undefined);
                } catch (cause) {
                  if (removalTimer.current) window.clearTimeout(removalTimer.current);
                  setRemovingMessage(undefined);
                  locallyRemovedIds.current.delete(target.id);
                  throw cause;
                }
              });
            }}
          >
            Удалить для всех
          </Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </WorkspaceDialog>
      )}</AnimatePresence>
      <AnimatePresence>{taskSource ? <TaskComposer
        open
        people={people}
        departments={departments}
        tasks={tasks}
        currentUserId={currentUserId}
        initialTitle={taskSource.draft.slice(0, 160)}
        initialDescription={taskSource.draft}
        sourceLabel="Карточка сохранит ссылку на исходное сообщение."
        onClose={() => setTaskSource(undefined)}
        onSubmit={async (payload) => {
          const task = await onCreateTaskFromMessage(taskSource.target, payload);
          if (task !== undefined) setTaskSource(undefined);
          return task;
        }}
      /> : null}</AnimatePresence>
      <AnimatePresence>{forwarding?.ids.length && onForwardContent ? <ForwardDialog source={{ kind: "message", id: forwarding.ids[0]! }}
        sources={forwarding.ids.map(id => ({ kind: "message", id }))}
        preview={forwarding.preview} chats={availableChats} excludeChatId={chat.id}
        onForward={onForwardContent} onForwarded={cancelSelection} onClose={() => setForwarding(undefined)} /> : null}</AnimatePresence>
      <div className="conversation-composer-container" style={{ display: pinnedOpen ? "none" : "contents" }}>
      {!canSend ? (
        <WorkspaceNotice tone="info" className="chat-read-only">
          Вам доступно только чтение. Право отправлять сообщения меняет владелец
          группы.
        </WorkspaceNotice>
      ) : (
        <>
          {pendingSendCount > 0 && <small className={pendingOutgoing.length ? "sr-only" : "composer-send-status"} role="status">{interfaceMessage("Отправляется: {0}", [pendingSendCount])}</small>}
          {failedSends.length > 0 && <div className="composer-failed-sends">{failedSends.map((item) => <WorkspaceNotice key={item.id} tone="error" role="alert">
            <span>{item.error}<br />{item.text ? <span translate="no">{item.text.slice(0, 160)}</span> : "Сообщение с вложениями"}{item.files.length ? interfaceMessage(" · файлов: {0}", [item.files.length]) : ""}</span>
            <Button size="small" disabled={busy || Boolean(editing) || Boolean(draft.trim()) || pendingFiles.length > 0 || Boolean(reply) || mentions.length > 0} onClick={() => {
              setDraftDocument(item.text, item.entities); setPendingFiles(item.files); setReply(item.reply); setMentions(item.mentions); setSendingText(undefined);
              draftEdited.current = true; focusAfterSend.current = true;
              setFailedSends((items) => items.filter((entry) => entry.id !== item.id));
            }}>Вернуть в поле</Button>
          </WorkspaceNotice>)}</div>}
          {reply && (
            <div className="composer-context">
              <div>
                <small>Ответ · <EmployeeProfileLink userId={reply.authorId} personName={personName(reply.authorId)}>{personName(reply.authorId)}</EmployeeProfileLink></small>
                <p translate="no">
                  {replyPreview(reply, attachments, reply.selectedQuote).slice(0, 200)}
                </p>
              </div>
              <Button
                appearance="subtle"
                aria-label="Отменить ответ"
                disabled={busy}
                onClick={() => setReply(undefined)}
              >
                ×
              </Button>
            </div>
          )}
          {editing ? (
            <div className="composer-context composer-edit-context">
              <div>
                <small>Редактирование сообщения</small>
                <p>{interfaceMessage("Изменения будут сохранены в сообщении от {0}", [editing.time])}</p>
              </div>
              <Button appearance="subtle" aria-label="Отменить редактирование" disabled={busy} onClick={() => {
                setEditing(undefined);
                setEditBody("");
                setEditMentions([]);
                setMentionPicker(false);
              }}>×</Button>
            </div>
          ) : null}
          {mentionPicker && (
            <div
              className="mention-picker"
              role="region"
              aria-label="Упомянуть участников"
            >
              <small>Кому отправить уведомление об упоминании</small>
              {departments ? <EmployeeScopeSwitch value={mentionScope} onChange={setMentionScope} label="Группа участников для упоминания" /> : null}
              {mentionCandidates.map((member) => {
                const person = people.find((item) => item.id === member.userId);
                if (!person) return null;
                const selected = activeMentions.includes(member.userId);
                return <button
                  className="mention-person"
                  type="button"
                  key={member.userId}
                  aria-label={`@${person.name}`}
                  aria-pressed={selected}
                  disabled={busy}
                  onClick={() => {
                    const nextMentions = selected
                      ? activeMentions.filter((id) => id !== member.userId)
                      : [...new Set([...activeMentions, member.userId])];
                    if (editing) setEditMentions(nextMentions);
                    else setMentions(nextMentions);
                    if (!selected && mentionMatch) {
                      const nextBody = activeComposerBody.slice(0, mentionMatch.index! + mentionMatch[0].lastIndexOf("@")).trimEnd();
                      if (editing) setEditBody(nextBody);
                      else setDraft(nextBody);
                      setMentionPicker(false);
                      requestAnimationFrame(() => composerInputRef.current?.focus());
                    }
                  }}
                >
                  <span className="mention-person-identity">
                    <ProfileAvatar person={person} token={token} size={28} />
                    <strong translate="no">{person.name}</strong>
                    <small>@{person.username || person.name.replace(/\s+/gu, "_")}</small>
                  </span>
                  {selected ? <b aria-hidden="true">✓</b> : null}
                </button>;
              })}
              {!mentionCandidates.length ? <span className="mention-empty">Участники не найдены</span> : null}
            </div>
          )}
          {voiceOpen ? (
            <VoiceRecorder
              allowMp4
              disabled={busy}
              onVisibilityChange={setVoiceVisible}
              onClose={() => { setVoiceOpen(false); setVoiceVisible(false); }}
              onSend={async (file, durationMs) => {
                const submittedViewport = sendViewport.current;
                const submittedScrollTop = scrollRef.current?.scrollTop;
                const options: MessageOptions = {
                  replyToMessageId: reply?.id,
                  replyQuote: reply?.selectedQuote,
                  mentionUserIds: mentions.filter((id) => activeMemberIds.has(id)),
                };
                // Older Safari records AAC/MP4. Send it as an ordinary playable
                // audio attachment, never mislabel it as the server's WebM/Opus voice.
                const message = await sendMessengerRecording(file, durationMs,
                  audio => onSendMessage(chat.id, "Голосовая запись", [audio], options),
                  (voice, duration) => onSendVoiceMessage(chat.id, voice, duration, options));
                if (!message) return false;
                followConfirmedSend(submittedViewport, submittedScrollTop);
                setReply(undefined);
                setMentions([]);
                setMentionPicker(false);
                return true;
              }}
            />
          ) : null}
          {(!voiceOpen || !voiceVisible) && <div className="composer" onKeyDownCapture={event => {
            if (voiceOpen && event.key === "Escape") {
              event.preventDefault(); event.stopPropagation();
              setVoiceOpen(false); setVoiceVisible(false);
            }
          }}>
            <input
              ref={fileInputRef}
              hidden
              type="file"
              multiple
              aria-label="Файлы сообщения"
              disabled={Boolean(fileDropBlocked)}
              onChange={(event) => { acceptFiles(Array.from(event.target.files ?? [])); event.target.value = ""; }}
            />
            <Tooltip
              content={
                chat.permissions.uploadFiles
                  ? "Прикрепить файл"
                  : "Вложения запрещены владельцем группы"
              }
              relationship="label"
            >
              <Button
                appearance="subtle"
                icon={<Attach24Regular />}
                aria-label="Прикрепить файл"
                className="composer-tool-button"
                disabled={busy || Boolean(editing) || !chat.permissions.uploadFiles}
                onClick={() => fileInputRef.current?.click()}
              />
            </Tooltip>
            <Tooltip content="Создать мероприятие с участниками этого чата" relationship="label">
              <Button
                appearance="subtle"
                icon={<CalendarLtr24Regular />}
                aria-label="Создать мероприятие из чата"
                className="composer-tool-button"
                disabled={busy}
                onClick={() => onCreateCalendarEventFromChat?.(chat)}
              />
            </Tooltip>
            <Button
              className="composer-tool-button composer-mention-button"
              appearance="subtle"
              aria-label="Упомянуть участника"
              aria-expanded={mentionPicker}
              disabled={busy}
              onClick={() => setMentionPicker(!mentionPicker)}
            >
              <span className="composer-mention-glyph" aria-hidden="true">@</span>
              {activeMentions.length ? <span className="composer-mention-count">{activeMentions.length}</span> : null}
            </Button>
            <Tooltip content={voiceOpen ? "Микрофон подключается. Escape — отменить" : busy ? "Дождитесь завершения действия" : editing ? "Завершите редактирование сообщения перед записью" : draft.trim() ? "Чтобы записать голосовое сообщение, отправьте или удалите набранный текст" : pendingFiles.length ? "Отправьте или удалите вложения перед записью" : "Записать голосовое сообщение"} relationship="description">
              <Button
                className="composer-tool-button composer-microphone"
                appearance="subtle"
                icon={<><Mic24Regular className="composer-microphone-icon" /><Dismiss24Regular className="composer-microphone-blocked-icon" /></>}
                aria-label="Записать голосовое сообщение"
                aria-disabled={voiceOpen || busy || Boolean(editing) || Boolean(draft.trim()) || pendingFiles.length > 0}
                onClick={() => { if (!voiceOpen && !busy && !editing && !draft.trim() && !pendingFiles.length) { setVoiceVisible(false); setVoiceOpen(true); } }}
              />
            </Tooltip>
            {canUseAssistant ? <div className="composer-rewrite-anchor" ref={rewriteRef}>
              <Tooltip content="Переформулировать черновик с ИИ" relationship="label">
                <Button className="composer-tool-button" appearance="subtle" icon={<WandSparkles size={19} />}
                  aria-label="Переформулировать черновик с ИИ" aria-expanded={rewriteOpen}
                  disabled={busy || !canSend || !activeComposerBody.trim()}
                  onClick={() => { setRewriteOpen((value) => !value); setRewriteSuggestion(undefined); setRewriteError(""); }} />
              </Tooltip>
              {rewriteOpen && <div className="composer-rewrite-panel" role="dialog" aria-label="Стиль сообщения">
                <div className="composer-rewrite-heading">В каком стиле написать?</div>
                <div className="composer-rewrite-styles">
                  {rewriteStyles.map((style) => <button type="button" key={style.id}
                    disabled={rewriteBusy} onClick={() => void requestRewrite(style.id)}>
                    {style.label}
                  </button>)}
                </div>
                {rewriteBusy && <p role="status">Готовлю вариант…</p>}
                {rewriteSuggestion && <div className="composer-rewrite-result">
                  <p>{rewriteSuggestion.text}</p>
                  <div>
                    <button type="button" disabled={rewriteBusy || activeComposerBody !== rewriteSuggestion.source}
                      onClick={() => {
                        if (editing) setEditBody(rewriteSuggestion.text);
                        else { draftEdited.current = true; setDraft(rewriteSuggestion.text); }
                        setRewriteOpen(false);
                        composerInputRef.current?.focus();
                      }}>Заменить мой текст</button>
                    <button type="button" disabled={rewriteBusy}
                      onClick={() => void requestRewrite(rewriteSuggestion.style, rewriteSuggestion.source)}>
                      Перегенерировать
                    </button>
                  </div>
                  {activeComposerBody !== rewriteSuggestion.source && <small>Черновик изменился. Выберите стиль ещё раз.</small>}
                </div>}
                {rewriteError && <p role="alert">{rewriteError}</p>}
              </div>}
            </div> : null}
            <div className="composer-input">
              {!attachmentReviewOpen && <PendingMessageFiles files={pendingFiles} disabled={busy}
                onRemove={index => setPendingFiles(current => current.filter((_, fileIndex) => fileIndex !== index))} />}
              <div className={`composer-field-shell${sendingText && !motionDisabled ? " is-message-animating" : ""}`}>
                <RichMessageEditor
                  ref={composerInputRef}
                  style={sendingText && !motionDisabled && sendingText.height > 0 ? { minHeight: sendingText.height } : undefined}
                  aria-label={editing ? "Редактирование сообщения" : "Новое сообщение"}
                  placeholder={editing ? "Измените сообщение" : "Напишите сообщение · @ упомянуть"}
                  value={editing ? editBody : draft}
                  entities={editing ? editEntities : draftEntities}
                  disabled={busy}
                  onChange={(value, entities) => {
                    if (voiceOpen) { setVoiceOpen(false); setVoiceVisible(false); }
                    setSendingText(undefined);
                    if (editing) {
                      setEditDocument(value, entities);
                      setMentionPicker(/(?:^|\s)@[^\s@]*$/u.test(value));
                      return;
                    }
                    draftEdited.current = true;
                    setDraftDocument(value, entities);
                    setMentionPicker(/(?:^|\s)@[^\s@]*$/u.test(value));
                  }}
                  onKeyDown={(event) => {
                  if (
                    event.key === "ArrowUp" &&
                    !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey &&
                    !event.nativeEvent.isComposing &&
                    draft.length === 0 && pendingFiles.length === 0 && !reply &&
                    !editing && !deleting && !taskSource && !busy
                  ) {
                    if (messageHistoryPaged) {
                      event.preventDefault();
                      if (editShortcut.current && !editShortcut.current.signal.aborted) return;
                      const controller = new AbortController();
                      const revision = composerRevision.current;
                      editShortcut.current = controller;
                      void loadChatMessagePage(token, chat.id, { own: true, limit: 1 }, controller.signal).then((page) => {
                        if (controller.signal.aborted || composerRevision.current !== revision
                          || document.activeElement !== composerInputRef.current) return;
                        const lastOwn = page.messages.at(-1);
                        if (lastOwn && !page.attachments.some(item => item.ownerId === lastOwn.id && item.mediaKind === "voice")) startEditing(lastOwn);
                      }).catch(() => {
                        if (!controller.signal.aborted) setError("Не удалось загрузить последнее своё сообщение");
                      }).finally(() => {
                        if (editShortcut.current === controller) editShortcut.current = undefined;
                      });
                    } else {
                      const lastOwn = messages.filter(message => message.chatId === chat.id && message.authorId === currentUserId
                        && !message.deletedAt && !message.systemKind).at(-1);
                      const hasVoice = workspaceAttachments.some(item => item.ownerType === "message" && item.ownerId === lastOwn?.id && item.mediaKind === "voice");
                      if (lastOwn?.canEdit && canSend && !hasVoice) {
                        event.preventDefault();
                        startEditing(lastOwn);
                      }
                    }
                  }
                  if (
                    event.key === "Enter" &&
                    !event.shiftKey &&
                    !event.ctrlKey && !event.altKey && !event.metaKey &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault();
                    if (editing) saveEdit();
                    else send();
                  }
                  if (event.key === "Escape" && editing && !busy && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    setEditing(undefined);
                    setEditBody("");
                    setEditMentions([]);
                    setMentionPicker(false);
                  }
                  }}
                />
                {sendingText ? <ComposerSendTransition key={sendingText.id} inputRef={composerInputRef}
                  text={sendingText.text} entities={sendingText.entities} scrollLeft={sendingText.scrollLeft} disabled={motionDisabled}
                  scrollTop={sendingText.scrollTop}
                  onComplete={() => setSendingText(current => current?.id === sendingText.id ? undefined : current)} /> : null}
              </div>
            </div>
            <Button
              appearance="primary"
              icon={<Send24Filled />}
              aria-label={editing ? "Сохранить изменения" : "Отправить сообщение"}
              disabled={busy || (editing ? !editBody.trim() : (!draft.trim() && pendingFiles.length === 0))}
              onClick={editing ? saveEdit : send}
            />
          </div>}
        </>
      )}
      </div>
      <AnimatePresence>{!pinnedOpen && attachmentReviewOpen && pendingFiles.length > 0 && <MessageAttachmentsDialog files={pendingFiles} caption={draft}
        onFiles={acceptFiles} errorMessage={error}
        blockedReason={fileDropBlocked} onCaption={value => { draftEdited.current = true; setDraft(value); }}
        onRemove={index => setPendingFiles(current => current.filter((_, fileIndex) => fileIndex !== index))}
        onAdd={() => fileInputRef.current?.click()} onSend={send} onClose={() => setAttachmentReviewOpen(false)} />}</AnimatePresence>
    </MessengerFileDropSurface>
  );
}

export function EmbeddedConversation(props: MessengerViewProps & {
  readonly chatId: string;
  readonly contextLabel?: "задачи" | "проекта" | "поездки" | "гранта";
}) {
  const interfaceMessage = useInterfaceMessages();
  useMessengerFileNavigationGuard();
  const { onMarkRead, contextLabel = "задачи" } = props;
  const chat = props.chats.find((item) => item.id === props.chatId);
  useEffect(() => {
    if (props.visible !== false && props.layoutReady !== false && chat?.unread) void onMarkRead(chat.id);
  }, [chat?.id, chat?.unread, onMarkRead, props.layoutReady, props.visible]);
  if (!chat) return <div className="embedded-chat-unavailable">{interfaceMessage("Чат {0} недоступен для вашей роли.", [contextLabel])}</div>;
  return <section className="messenger-view embedded-chat" aria-label={interfaceMessage("Чат {0}: {1}", [contextLabel, chat.title])}>
    <Conversation
      key={`${props.currentUserId}:${chat.id}`}
      {...props}
      chat={chat}
      availableChats={props.chats}
      onManage={() => undefined}
      onBack={() => undefined}
      embedded
    />
  </section>;
}

export function MessengerView(props: MessengerViewProps) {
  const interfaceMessage = useInterfaceMessages();
  useMessengerFileNavigationGuard(props.visible !== false);
  const listPaneRef = useRef<HTMLElement>(null);
  const { chats, messages, focusChatId, focusRevision, onMarkRead, visible = true, compact = false, onActiveChatChange } = props;
  const undo = useUndoActions();
  const [deletionChoice, setDeletionChoice] = useState<ChatSummary>();
  const [deletionChoiceOpen, setDeletionChoiceOpen] = useState(false);
  const [pendingLeave, setPendingLeave] = useState<ChatSummary>();
  const visibleChats = useMemo(() => {
    const hidden = new Set(undo.pending.filter(item => item.scope === "chat").map(item => item.id));
    return chats.filter(chat => !hidden.has(chat.id));
  }, [chats, undo.pending]);
  const preferences = props.personalPreferences ?? defaultPersonalPreferences;
  const firstActive = visibleChats.find((chat) => chat.id === preferences.pinnedChatIds[0]) ?? visibleChats.find((chat) => !preferences.archivedChatIds.includes(chat.id));
  const [activeChatId, setActiveChatId] = useState(
    focusChatId ?? firstActive?.id ?? "",
  );
  const [listRevision, setListRevision] = useState(0);
  const [panel, setPanel] = useState<"create" | "manage">();
  const [conversationOpen, setConversationOpen] = useState(Boolean(focusChatId));
  const [previousFocus, setPreviousFocus] = useState({ chatId: focusChatId, revision: focusRevision });
  if (previousFocus.chatId !== focusChatId || previousFocus.revision !== focusRevision) {
    setPreviousFocus({ chatId: focusChatId, revision: focusRevision });
    if (focusChatId) { setActiveChatId(focusChatId); setConversationOpen(true); }
  }
  const [assistantChat, setAssistantChat] = useState<ChatSummary>();
  const [assistantChatBusy, setAssistantChatBusy] = useState(false);
  const [assistantChatError, setAssistantChatError] = useState("");
  const [assistantPreparationDismissed, setAssistantPreparationDismissed] = useState(false);
  const activeChat = visibleChats.find((chat) => chat.id === activeChatId)
    ?? (assistantChat?.id === activeChatId ? assistantChat : undefined) ?? firstActive;
  const assistantRecipient = props.assistantDraft?.kind === "message" && props.assistantRecipientId
    ? props.people.find((person) => person.id === props.assistantRecipientId) : undefined;
  const pendingAssistantChat = assistantRecipient && !assistantChat && !assistantPreparationDismissed
    && !visibleChats.some((chat) => chat.kind === "direct"
      && chat.members.some((member) => member.userId === assistantRecipient.id));
  const openAssistantChat = async () => {
    if (!assistantRecipient || assistantChatBusy) return;
    setAssistantChatBusy(true);
    setAssistantChatError("");
    try {
      const chat = await props.chatActions.create({
        kind: "direct", title: "", description: "", memberIds: [assistantRecipient.id],
      });
      if (!chat.permissions.sendMessages) {
        setAssistantChatError("Диалог открыт, но отправка сообщений в нём недоступна.");
        return;
      }
      setAssistantChat(chat);
      setActiveChatId(chat.id);
      setConversationOpen(true);
      setListRevision((revision) => revision + 1);
    } catch (cause) {
      setAssistantChatError(cause instanceof Error ? cause.message : "Не удалось открыть диалог.");
    } finally {
      setAssistantChatBusy(false);
    }
  };
  const requestChatDeletion = (chat: ChatSummary) => {
    if (chat.contextType || (chat.kind !== "direct" && chat.kind !== "group")) return;
    setPanel(undefined);
    if (chat.kind === "direct") { setDeletionChoice(chat); setDeletionChoiceOpen(true); }
    else if (chat.canDelete) queueChatRemoval(chat, "both");
  };
  const queueChatRemoval = (chat: ChatSummary, mode: "self" | "both" | "leave") => {
    const commit = mode === "self" ? props.chatActions.dismiss
      ? () => props.chatActions.dismiss!(chat.id) : undefined
      : mode === "leave" ? () => props.chatActions.remove(chat.id, props.currentUserId)
      : () => props.chatActions.delete(chat.id);
    if (!commit) return;
    undo.enqueue({ id: chat.id, scope: "chat", label: mode === "leave" ? "Выход из группы" : mode === "self" ? "Чат удалён у вас" : chat.kind === "direct" ? "Чат удалён у обоих" : "Группа удалена", commit });
    setDeletionChoiceOpen(false);
    setPendingLeave(undefined);
    if (activeChat?.id === chat.id) setConversationOpen(false);
  };
  const openDirectChat = async (person: WorkspacePerson) => {
    const chat = await props.chatActions.create({
      kind: "direct",
      title: "",
      description: "",
      memberIds: [person.id],
    });
    setActiveChatId(chat.id);
    setAssistantPreparationDismissed(true);
    setConversationOpen(true);
    setPanel(undefined);
    setListRevision((revision) => revision + 1);
  };
  useEffect(() => {
    if (visible && props.layoutReady !== false && (!compact || conversationOpen) && activeChat?.unread) void onMarkRead(activeChat.id);
  }, [activeChat?.id, activeChat?.unread, onMarkRead, visible, props.layoutReady, compact, conversationOpen]);
  useEffect(() => {
    onActiveChatChange?.(conversationOpen || !compact ? activeChat?.id : undefined);
  }, [activeChat?.id, conversationOpen, compact, onActiveChatChange]);
  return (
    <section className={`workspace-view workspace-queue messenger-view ${props.compact ? "messenger-mini" : ""} ${(conversationOpen && activeChat) || pendingAssistantChat ? "conversation-open" : ""}`} aria-label="Мессенджер">
      <aside className="list-pane" ref={listPaneRef}>
          {(props.listActive ?? visible) ? <OrganizedChatList key={listRevision} token={props.token} chats={visibleChats} messages={messages} messageHistoryPaged={props.messageHistoryPaged} people={props.people} departments={props.departments} currentUserId={props.currentUserId} activeChatId={activeChat?.id} focusChatId={focusChatId}
          preferences={preferences} onChange={props.onPersonalChat} onReorder={props.onPinnedOrder}
          onCreateGroup={() => setPanel("create")}
          onDelete={requestChatDeletion} onLeave={setPendingLeave} onOpenDirect={openDirectChat}
          onSelect={(id) => { setActiveChatId(id); setAssistantPreparationDismissed(true); setConversationOpen(true); setPanel(undefined); }} /> : null}
      </aside>
      {pendingAssistantChat ? (
        <div className="conversation-pane assistant-message-prepare" role="region" aria-label="Подготовка сообщения">
          <span className="view-kicker">ЧЕРНОВИК ОТ ИИ-АССИСТЕНТА</span>
          <h2>{interfaceMessage("Сообщение для {0}", [assistantRecipient.name])}</h2>
          <p>Проверьте получателя и текст. При открытии диалога сообщение останется черновиком — отправить его сможете только вы.</p>
          <blockquote>{props.assistantDraft?.fields.body}</blockquote>
          {assistantChatError ? <WorkspaceNotice tone="error" role="alert" className="messenger-error">{assistantChatError}</WorkspaceNotice> : null}
          <div className="assistant-message-prepare-actions">
            <Button appearance="primary" disabled={assistantChatBusy} onClick={() => void openAssistantChat()}>
              {assistantChatBusy ? "Открываем…" : "Открыть диалог с черновиком"}
            </Button>
            <Button disabled={assistantChatBusy} onClick={() => setAssistantPreparationDismissed(true)}>Отмена</Button>
          </div>
        </div>
      ) : activeChat ? (
        <Conversation
          key={`${props.currentUserId}:${activeChat.id}`}
          {...props}
          visible={visible && (!compact || conversationOpen)}
          opened={!compact || conversationOpen}
          focusMessageId={activeChat.id === focusChatId ? props.focusMessageId : undefined}
          assistantDraft={assistantRecipient && activeChat.kind === "direct"
            && activeChat.members.some((member) => member.userId === assistantRecipient.id)
            ? props.assistantDraft : undefined}
          chat={activeChat}
          availableChats={visibleChats}
          onManage={() => setPanel("manage")}
          onBack={() => {
            setConversationOpen(false);
            const row = Array.from(listPaneRef.current?.querySelectorAll<HTMLElement>("[data-chat-id]") ?? [])
              .find((item) => item.dataset.chatId === activeChat.id)?.querySelector<HTMLButtonElement>(".chat-row");
            const focusTarget = row ?? listPaneRef.current?.querySelector<HTMLInputElement>(".pane-search input");
            // The list is revealed in this commit; retain keyboard context without remounting the draft.
            requestAnimationFrame(() => focusTarget?.isConnected && focusTarget.focus({ preventScroll: true }));
          }}
          fileDropDisabledReason={panel || deletionChoiceOpen || pendingLeave ? "Сначала закройте окно управления чатом" : undefined}
        />
      ) : (
        <div className="empty-state">
          Выберите сотрудника или создайте группу
        </div>
      )}
      <AnimatePresence>{(panel === "create" || (panel === "manage" && activeChat)) && (
        <ChatManagement
          key={panel === "create" ? "new" : activeChat?.id}
          token={props.token}
          chat={panel === "manage" ? activeChat : undefined}
          currentUserId={props.currentUserId}
          people={props.people}
          departments={props.departments}
          actions={props.chatActions}
          onClose={() => setPanel(undefined)}
          onCreated={(chat) => {
            setActiveChatId(chat.id);
            setConversationOpen(true);
            setListRevision((revision) => revision + 1);
            setPanel(undefined);
          }}
          onRequestDelete={requestChatDeletion}
          onRequestLeave={(group) => { setPanel(undefined); setPendingLeave(group); }}
          allowDelete={Boolean(activeChat?.canDelete)}
        />
      )}</AnimatePresence>
      <ConfirmActionDialog
        open={Boolean(pendingLeave)}
        title="Выйти из группы?"
        message={pendingLeave ? interfaceMessage("Группа «{0}» исчезнет из вашего списка. История останется у других участников.", [pendingLeave.title]) : ""}
        confirmLabel="Выйти"
        busyLabel="Выходим…"
        onCancel={() => setPendingLeave(undefined)}
        onConfirm={() => { if (pendingLeave) queueChatRemoval(pendingLeave, "leave"); }}
      />
      <WorkspaceDialog open={deletionChoiceOpen} onOpenChange={(_, data) => { if (!data.open) setDeletionChoiceOpen(false); }}>
        <DialogSurface className="chat-deletion-choice">
          <span className="chat-deletion-mark" aria-hidden="true"><Trash2 size={24} strokeWidth={1.6} /></span>
          <DialogBody>
            <DialogTitle>Удалить личный чат?</DialogTitle>
            <DialogContent>
              <p>{interfaceMessage("Выберите, что сделать с диалогом «{0}».", [(deletionChoice?.title) ?? ""])}</p>
              <div className="chat-deletion-options">
                <Button className="chat-deletion-self" disabled={!props.chatActions.dismiss || !deletionChoice} onClick={() => { if (deletionChoiceOpen && deletionChoice) queueChatRemoval(deletionChoice, "self"); }}>
                  <span className="chat-deletion-option-icon" aria-hidden="true"><UserRound size={22} strokeWidth={1.6} /></span>
                  <span><strong>Удалить у меня</strong><small>У собеседника переписка останется. Новый диалог с ним вернёт вашу историю.</small></span>
                </Button>
                <Button className="chat-deletion-both" disabled={!deletionChoice?.canDelete} onClick={() => { if (deletionChoiceOpen && deletionChoice?.canDelete) queueChatRemoval(deletionChoice, "both"); }}>
                  <span className="chat-deletion-option-icon" aria-hidden="true"><UsersRound size={22} strokeWidth={1.6} /></span>
                  <span><strong>Удалить у обоих</strong><small>{deletionChoice?.canDelete ? "Диалог исчезнет у обоих участников. Историю нельзя будет вернуть после сохранения." : "Удаление для обоих недоступно в этом диалоге."}</small></span>
                </Button>
              </div>
              <p className="chat-deletion-note">После выбора у вас будет 5 секунд на отмену.</p>
            </DialogContent>
            <DialogActions className="chat-deletion-actions"><Button appearance="subtle" onClick={() => setDeletionChoiceOpen(false)}>Отмена</Button></DialogActions>
          </DialogBody>
        </DialogSurface>
      </WorkspaceDialog>
      {!undo.isShared ? <UndoActionsToast manager={undo} /> : null}
    </section>
  );
}
