import { AnimatePresence } from "framer-motion";
import { useInterfaceMessages } from "./useInterfaceLocale";
import { annualReport2026NotificationTarget } from "@yuksalish/contracts";
import { ReportsSection } from "./AnnualReportsView";
import { TeamDecisionFrame } from "./TeamDecisionFrame";
import type { ApprovalRequestLink, WorkspaceApprovalArchiveCounts } from "@yuksalish/contracts";
import { approvalRequestLink, isArchivedPayment, mergeActiveApprovalRequests, mergeActiveTripRequests } from "./approval-archive-state";
import { useTabFocusMode } from "./useTabFocusMode";
import { approvalRequestNeedsAction } from "./approval-board";
import { MonthlyReportDashboard, MonthlyReportPrompts, MonthlyReportsView } from "./MonthlyReportsView";
import { useMonthlyReports, useMonthlyReportWindow } from "./useMonthlyReports";
import { TaskProposals } from "./TaskProposals";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { ChairmanMemoLauncher, ChairmanMemosDialog } from "./ChairmanMemos";
import { consumeMobileWorkspaceSection, embeddedMobileRecord, embeddedMobileSection } from "./mobile-section-link";
import { WorkItemFilesDialog } from "./WorkItemFilesDialog";
import { workItemFileLink } from "./work-item-file-link";
import { workspaceNoticeId, withoutWorkspaceNotice } from "./workspace-notice-link";
import { resolveWorkspaceNotice } from "./workspace-api";
import { attachmentImageCache, waitForCachedImage } from "./attachment-image-cache";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { WorkspaceSectionContent } from "./WorkspaceSectionContent";
import { workspaceImageGallery, type GalleryImage } from "./image-gallery";
import { ForwardDialog } from "./ForwardDialog";
import { fileViewerKind } from "./file-viewer-kind";
import { loadOfficeFilePreview } from "./workspace-api";
const FileViewer = lazy(() => import("./FileViewer"));
const LeadershipSuggestionsDialog = lazy(() => import("./LeadershipSuggestionsDialog"));
import { UndoActionsProvider } from "./UndoActions";

import type {
  ApprovalRequestSummary,
  AssistantReference,
  AssistantActionDraft,
  AbsenceAction,
  AbsenceRequest,
  AbsenceRequestInput,
  AuthenticationSession,
  CalendarEvent,
  CalendarEventInput,
  ChatSummary,
  ChatMessage,
  EfficiencyOverview,
  MessageOptions,
  EffectiveModuleAccess,
  MessageReactionEmoji,
  MembersRegistry,
  ZoomMeetingsRegistry,
  FeedPost,
  NotificationPreferences,
  ForwardSource,
  NavigationKey,
  PersonalPreferences,
  ProjectInput,
  ProjectStage,
  SupportRegistry,
  TaskStatus,
  TaskEfficiencyExclusionReason,
  TaskReturnReason,
  TripAction,
  TripOrderInput,
  TripDocumentKind,
  TripStage,
  TripRequest,
  TripRequestInput,
  PresenceSummaryItem,
  WorkflowDefinition,
  WorkspaceAttachment,
  WorkspaceDepartment,
  WorkspacePerson,
  WorkspaceProject,
  WorkspaceNotification,
  WorkflowPosition,
  DesktopUpdatePolicy,
  WorkspaceSection,
  WorkspaceTask,
  WorkspaceTaskCreateInput,
  WorkspaceTaskUpdateInput,
} from "@yuksalish/contracts";
import { moduleKeys } from "@yuksalish/contracts";
import { setInterfaceLocale, translateText } from "@yuksalish/i18n";
import { Button } from "@fluentui/react-components";
import {
  Alert24Regular,
  Airplane24Regular,
  Board24Regular,
  BookContacts24Regular,
  Home24Regular,
  CalendarLtr24Regular,
  Chat24Regular,
  DocumentBulletList24Regular,
  DocumentBulletList24Filled,
  Mail24Regular,
  FolderPeople24Regular,
  Navigation24Regular,
  News24Regular,
  PeopleTeam24Regular,
  PersonAvailable24Regular,
  Beach24Regular,
  PersonAccounts24Regular,
  Settings24Regular,
  Edit16Regular,
  Trophy24Regular,
  TaskListSquareLtr24Regular,
  Video24Regular,
  Dismiss16Regular,
} from "@fluentui/react-icons";

import { YuksalishAssistant } from "./YuksalishAssistant";
import { DesktopUpdateGate } from "./DesktopUpdateGate";
import { requiresDesktopUpdate, type DesktopUpdateStatus } from "./desktop-updates";
import { workspacePlatform } from "./platform-adapter";
import { useNotificationSounds } from "./useNotificationSounds";
import { resolveAssistantForm } from "./assistant-form-handoff";
import { WorkspaceReleaseUpdates } from "./WorkspaceReleaseUpdates";
import { WorkspaceFluentProvider } from "./WorkspaceFluentProvider";
import { ColorThemeToggle } from "./ColorThemeToggle";
import { NotificationBell } from "./NotificationBell";
import { SectionJump } from "./SectionJump";
import { ConnectionIndicator, WorkspaceIdentity } from "./WorkspaceIdentity";
import { CompanyLogo } from "./CompanyLogo";
import { WorkspaceSubscriptionNotice } from "./WorkspaceSubscriptionNotice";
import { localizedNotificationCopy } from "./notification-localization";
import { effectiveRuntimeModules, isSaasBuild, runtimeReadOnly, workspaceDisplayName } from "./workspace-runtime";
import { useWorkspaceRuntime } from "./workspace-runtime-provider";
import { isAuthenticationRejection } from "./workspace-api";
import { useSidebarTheme } from "./sidebar-theme";
import { useDocumentColorTheme } from "./color-theme";
import { arrangeNavigation, navigationHeadings } from "./navigation-groups";
import { NavigationEditor } from "./NavigationEditor";
import { defaultPersonalPreferences, latestPreferences, visibleNavigation } from "./personal-organization";
import type { ChatActions } from "./ChatManagement";
import { LoginView } from "./LoginView";
import { EmbeddedConversation, type MessengerViewProps } from "./MessengerView";
import { FloatingMessenger } from "./FloatingMessenger";
import { NotificationCenter } from "./NotificationCenter";
import { WorkdayControl } from "./WorkdayControl";
import { HisobotDraftPrompt, type HisobotDraftHandoff } from "./HisobotDraftPrompt";
import { DossierReminderPrompt } from "./DossierReminderPrompt";
import { TopbarInsights } from "./TopbarInsights";
import { WorkingUserIdsContext } from "./TaskParticipantAvatar";
import { AdaptiveNavigation } from "./AdaptiveNavigation";
import { AiModulesNavigation, groupAiNavigation } from "./AiModulesNavigation";
import { RecoveryBoundary } from "./RecoveryBoundary";
import { LeaveView } from "./LeaveView";
import { ProfileAvatar } from "./ProfileAvatar";
import { employeeDisplayName, employeeDisplayPerson } from "./employee-display-name";
import type { HomeTarget } from "./personal-home";
import { EmployeeProfileProvider } from "./EmployeeProfileLink";
import { WorkspacePeopleProvider } from "./WorkspaceSelect";
import {
  AbsencesView, AccountPanel, AIHisobotView, AIReferentView, IncomingLettersView, ApprovalsView,
  CalendarView, EmployeeProfileDialog, EmployeesView, FeedView, HrView, PersonalHomeView,
  MembersView, preloadWorkspaceModules, prepareEmployeeProfile, ProjectHubView, ProjectsView,
  ReferenceView, GrantsView, MailView,
  SupportDialog, TasksView, TeamDashboardView, TelegramAccessView, SurveyAnalyticsView,
  TripApprovalsView, ZoomView,
} from "./workspace-module-preload";
import { clearProfilePreload } from "./profile-preload";
import { createRefreshQueue } from "./refresh-queue";
import { shareUnchanged } from "./share-unchanged";
import { clearRecentMessageWindows } from "./useMessageHistoryWindow";
import { deliverNotificationOnce, initialKnownNotificationIds, isObsoleteHisobotNotification } from "./notification-delivery";
import { useCompactWindow } from "./use-compact-window";
import { useBrowserCompactLayout } from "./browser-layout";
import { BrowserNavigation } from "./BrowserNavigation";
import {
  acceptInvitation,
  acceptWorkspaceTaskResult,
  changePersonalChat,
  changeInterfaceLocale,
  reorderPinnedChats,
  reorderNavigation,
  actOnWorkspaceTripRequest,
  actOnWorkspaceAbsence,
  actOnWorkspaceApproval,
  addWorkspaceTaskChecklistItem,
  addWorkspaceTaskComment,
  changeWorkspaceTaskStatus,
  changeWorkspaceProjectStage,
  cancelWorkspaceCalendarEvent,
  completePasswordReset,
  createWorkspaceApproval,
  deleteWorkspaceApproval,
  createWorkspaceCalendarEvent,
  createWorkspaceFeedPost,
  deleteWorkspaceFeedPost,
  deleteWorkspaceTask,
  deleteWorkspaceTaskAttachment,
  deleteWorkspaceApprovalAttachment,
  decideWorkspaceTaskDeadline,
  createWorkspaceProject,
  createWorkspaceTask,
  createWorkspaceTripRequest,
  deleteWorkspaceTripRequest,
  createWorkspaceAbsence,
  deleteWorkspaceTaskChecklistItem,
  downloadWorkspaceAttachment,
  downloadWorkspaceTripDocument,
  loadWorkspaceTripBriefOfficePreview,
  extendWorkspaceTaskDeadline,
  loadWorkspace,
  prewarmAssistantMessages,
  clearAssistantPreload,
  loadSupportRegistry,
  loadWorkspaceEfficiency,
  loadMembersRegistry,
  loadZoomMeetings,
  login,
  logout,
  markAllWorkspaceNotificationsRead,
  markWorkspaceNotificationDesktopDelivered,
  markWorkspaceNotificationRead,
  deleteWorkspaceNotification,
  dismissWorkspaceChat,
  markWorkspaceChatRead,
  pinWorkspaceFeedPost,
  refreshAuthentication,
  removeWorkspaceTaskDependency,
  removeWorkspaceTaskParticipant,
  requestWorkspaceTaskDeadline,
  returnWorkspaceTaskForRevision,
  reopenWorkspaceTask,
  publishWorkspaceWorkflow,
  saveWorkspaceWorkflow,
  sendWorkspaceMessage,
  forwardWorkspaceContent,
  loadWorkspaceFeedPost,
  createWorkspaceChat,
  updateWorkspaceChat,
  updateWorkspaceChatAvatar,
  deleteWorkspaceChat,
  addWorkspaceChatMembers,
  setWorkspaceChatMember,
  removeWorkspaceChatMember,
  transferWorkspaceChatOwner,
  editWorkspaceMessage,
  deleteWorkspaceMessage,
  setWorkspaceMessagePinned,
  toggleWorkspaceMessageReaction,
  setWorkspaceFeedReaction,
  setWorkspaceTaskCommentReaction,
  setWorkspaceTaskCycle,
  setWorkspaceTaskDependency,
  setWorkspaceTaskParticipant,
  setWorkspaceTaskEfficiencyExclusion,
  subscribeToWorkspaceEvents,
  submitWorkspaceTaskResult,
  updateWorkspaceApproval,
  updateWorkspaceCalendarEvent,
  respondToWorkspaceCalendarEvent,
  updateWorkspaceProject,
  updateWorkspaceTask,
  updateWorkspaceTripRequest,
  updateWorkspaceNotificationPreferences,
  toggleWorkspaceTaskChecklistItem,
  uploadWorkspaceAttachment,
  addWorkspaceFeedComment,
  deleteWorkspaceFeedComment,
  type PaymentRequestInput,
  apiConnectionLabel,
  getApiBaseUrl,
  initializeApiOrigin,
  loadDesktopUpdatePolicy,
  subscribeToApiOrigin,
  supportsDualApiOrigins,
  switchWorkspaceOrigin,
} from "./workspace-api";

interface NavItem {
  readonly key: NavigationKey;
  readonly label: string;
  readonly icon: ReactNode;
}

interface WorkspaceState {
  readonly personalPreferences: PersonalPreferences;
  readonly currentUser: WorkspacePerson;
  readonly moduleAccess: readonly EffectiveModuleAccess[];
  readonly canCreatePaymentRequests: boolean;
  readonly canInviteCalendarAudience?: boolean;
  readonly canReopenCompletedTasks?: boolean;
  readonly ownerConsoleUrl?: string | null;
  readonly people: readonly WorkspacePerson[];
  readonly departments: readonly WorkspaceDepartment[];
  readonly positions: readonly WorkflowPosition[];
  readonly chats: readonly ChatSummary[];
  readonly messages: readonly ChatMessage[];
  readonly messageHistoryPaged?: boolean;
  readonly messageHistoryRevision?: number;
  readonly tasks: readonly WorkspaceTask[];
  readonly requests: readonly ApprovalRequestSummary[];
  readonly approvalArchiveCounts?: WorkspaceApprovalArchiveCounts | null;
  readonly linkedArchivedPayments?: readonly ApprovalRequestLink[] | null;
  readonly requestWorkflows?: readonly WorkflowDefinition[];
  readonly projects: readonly WorkspaceProject[];
  readonly tripRequests: readonly TripRequest[];
  readonly absenceRequests: readonly AbsenceRequest[];
  readonly presenceSummary: readonly PresenceSummaryItem[];
  readonly workingUserIds?: readonly string[];
  readonly feedPosts: readonly FeedPost[];
  readonly calendarEvents: readonly CalendarEvent[];
  readonly notifications: readonly WorkspaceNotification[];
  readonly notificationPreferences: NotificationPreferences;
  readonly attachments: readonly WorkspaceAttachment[];
  readonly workflow?: WorkflowDefinition | null;
  readonly projectWorkflow?: WorkflowDefinition | null;
  readonly tripWorkflow?: WorkflowDefinition | null;
}

const defaultModuleAccess: readonly EffectiveModuleAccess[] = moduleKeys.map((moduleKey) => ({
  moduleKey,
  permissions: moduleKey === "team_overview" || moduleKey === "reference"
    ? { view: false, create: false, edit: false, approve: false, admin: false }
    : { view: true, create: true, edit: true, approve: true, admin: true },
}));

const chairmanPosition = '"Yuksalish" harakati raisi, Qonunchilik palatasi qo\'mita raisi';
const teamOverviewPositions = new Set([
  chairmanPosition,
  "Rais birinchi o‘rinbosari – ijrochi direktor",
  "Rais o‘rinbosari",
]);
function chairmanHasTeamHome(user: WorkspacePerson, moduleAccess: readonly EffectiveModuleAccess[]): boolean {
  return user.jobTitle?.trim().toLowerCase() === chairmanPosition.toLowerCase()
    && moduleAccess.some((item) => item.moduleKey === "team_overview" && item.permissions.view);
}

function fallbackModuleAccess(user: WorkspacePerson): readonly EffectiveModuleAccess[] {
  const mayViewOverview = ["admin", "superadmin"].includes(user.role)
    || teamOverviewPositions.has(user.jobTitle ?? "");
  return defaultModuleAccess.map((item) => item.moduleKey === "team_overview"
    ? { ...item, permissions: { ...item.permissions, view: mayViewOverview } }
    : item);
}

const initialWorkspace: WorkspaceState = {
  personalPreferences: defaultPersonalPreferences,
  currentUser: {
    id: "signed-out",
    username: "signed-out",
    name: "",
    initials: "",
    role: "employee",
    color: "brand",
  },
  moduleAccess: defaultModuleAccess,
  canCreatePaymentRequests: false,
  people: [],
  departments: [],
  positions: [],
  chats: [],
  messages: [],
  tasks: [],
  requests: [],
  requestWorkflows: [],
  projects: [],
  tripRequests: [],
  absenceRequests: [],
  presenceSummary: [],
  feedPosts: [],
  calendarEvents: [],
  notifications: [],
  notificationPreferences: {
    desktopEnabled: true,
    messagesEnabled: true,
    tasksEnabled: true,
    approvalsEnabled: true,
    tripsEnabled: true,
    calendarEnabled: true,
    absencesEnabled: true,
    zoomEnabled: true,
    remindersEnabled: true,
  },
  attachments: [],
  projectWorkflow: null,
  tripWorkflow: null,
};

const navItems: readonly NavItem[] = [
  { key: "home", label: "Главная", icon: <Home24Regular /> },
  {
    key: "tasks",
    label: "Задачи",
    icon: <TaskListSquareLtr24Regular />,
  },
  { key: "team_overview", label: "Обзор команды", icon: <Board24Regular /> },
  { key: "survey_analytics", label: "Аналитика опросов", icon: <Board24Regular /> },
  {
    key: "payment_requests",
    label: "Заявки на оплату",
    icon: <DocumentBulletList24Regular />,
  },
  { key: "ai_referent", label: "AI Referent", icon: <Mail24Regular /> },
  { key: "incoming_letters", label: "Входящие письма", icon: <Mail24Regular /> },
  { key: "ai_hisobot", label: "AI Hisobot", icon: <DocumentBulletList24Filled /> },
  { key: "ai_monthly_reports", label: "Ойлик ҳисоботлар", icon: <DocumentBulletList24Filled /> },
  { key: "telegram_access", label: "Доступ к ботам", icon: <PeopleTeam24Regular /> },
  { key: "feed", label: "Лента", icon: <News24Regular /> },
  { key: "projects", label: "Список проектов", icon: <FolderPeople24Regular /> },
  { key: "project_hub", label: "Проекты", icon: <FolderPeople24Regular /> },
  { key: "reference", label: "Справочник", icon: <BookContacts24Regular /> },
  { key: "grants", label: "Гранты", icon: <Trophy24Regular /> },
  { key: "project_funding", label: "Проектные заявки", icon: <DocumentBulletList24Regular /> },
  {
    key: "trip_approvals",
    label: "Поездки",
    icon: <Airplane24Regular />,
  },
  { key: "leave_approvals", label: "Отпуска", icon: <Beach24Regular /> },
  {
    key: "messenger",
    label: "Мессенджер",
    icon: <Chat24Regular />,
  },
  { key: "calendar", label: "Календарь", icon: <CalendarLtr24Regular /> },
  { key: "mail", label: "Почта", icon: <Mail24Regular /> },
  { key: "zoom_meetings", label: "Zoom-конференции", icon: <Video24Regular /> },
  { key: "absences", label: "Отсутствия", icon: <PersonAvailable24Regular /> },
  { key: "members", label: "Работа с членами", icon: <PeopleTeam24Regular /> },
  { key: "hr", label: "HR", icon: <PersonAccounts24Regular /> },
  { key: "employees", label: "Сотрудники", icon: <PeopleTeam24Regular /> },
  { key: "notifications", label: "Уведомления", icon: <Alert24Regular /> },
  { key: "settings", label: "Настройки", icon: <Settings24Regular /> },
];

const navigationLabels = Object.fromEntries(navItems.map((item) => [item.key, item.label])) as Record<NavigationKey, string>;

function readableAuthError(error: unknown): string {
  const message = error instanceof Error ? error.message : "Не удалось войти";
  const messages: Record<string, string> = {
    "Invalid username or password": "Неверный логин или пароль.",
    "TOTP code required": "Введите шестизначный код приложения-аутентификатора.",
    "Invalid or already used TOTP code": "Код неверный или уже использован.",
    "Account is temporarily locked": "Слишком много попыток. Вход временно заблокирован.",
    "Invitation was not found": "Приглашение не найдено.",
    "Invitation is no longer active": "Приглашение уже использовано или отозвано.",
    "Invitation has expired": "Срок действия приглашения истёк.",
  };
  return messages[message] ?? message;
}

const supportOwnerUsernames = new Set(["almazovtemur", "temuralmazov", "baxtiyorsamugov"]);

function emptySupportRegistry(person: WorkspacePerson): SupportRegistry {
  const isOperator = person.role === "admin"
    || person.role === "superadmin"
    || supportOwnerUsernames.has(person.username?.toLowerCase() ?? "");
  return {
    mode: isOperator ? "inbox" : "support",
    indicator: null,
    unreadResponseCount: 0,
    requests: [],
  };
}

export function App() {
  const interfaceMessage = useInterfaceMessages();
  useTabFocusMode();
  const [embeddedSection] = useState(() => workspacePlatform.kind === "web"
    ? embeddedMobileSection(new URLSearchParams(window.location.search)) : undefined);
  const embeddedWorkspace = embeddedSection !== undefined;
  const [workItemFileTarget, setWorkItemFileTarget] = useState(() => workspacePlatform.kind === "web"
    ? workItemFileLink(window.location.hash) : undefined);
  useEffect(() => {
    if (workspacePlatform.kind !== "web") return;
    const readLocation = () => setWorkItemFileTarget(workItemFileLink(window.location.hash));
    window.addEventListener("hashchange", readLocation);
    return () => window.removeEventListener("hashchange", readLocation);
  }, []);
  const [previewAttachment, setPreviewAttachment] = useState<WorkspaceAttachment>();
  const [previewRelatedAttachments, setPreviewRelatedAttachments] = useState<readonly WorkspaceAttachment[]>();
  const [historyMedia, setHistoryMedia] = useState<{ chatId: string; images: readonly GalleryImage<WorkspaceAttachment>[] }>();
  const [previewHistoryImages, setPreviewHistoryImages] = useState<readonly GalleryImage<WorkspaceAttachment>[]>([]);
  const handleHistoryMediaChange = useCallback((chatId: string, images: readonly GalleryImage<WorkspaceAttachment>[]) => {
    setHistoryMedia(current => images.length ? { chatId, images } : current?.chatId === chatId ? undefined : current);
  }, []);
  const closeAttachmentPreview = useCallback(() => {
    setPreviewAttachment(undefined);
    setPreviewRelatedAttachments(undefined);
    setPreviewHistoryImages([]);
  }, []);
  const [forwardPhoto, setForwardPhoto] = useState<GalleryImage<WorkspaceAttachment>>();
  const [activeSection, setActiveSection] = useState<WorkspaceSection | "notifications">("home");
  const [hisobotIncoming, setHisobotIncoming] = useState<{ userId: string; draft: HisobotDraftHandoff }>();
  const [connectionDetail, setConnectionDetail] = useState("Сервер подключён");
  const [session, setSession] = useState<AuthenticationSession>();
  const [surveyVisitedBy, setSurveyVisitedBy] = useState<string>();
  if (!session && surveyVisitedBy) setSurveyVisitedBy(undefined);
  else if (session && activeSection === "survey_analytics" && surveyVisitedBy !== session.user.id)
    setSurveyVisitedBy(session.user.id);
  const [sessionRestoring, setSessionRestoring] = useState(() => workspacePlatform.hasSessionHint());
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [activeApiOrigin, setActiveApiOrigin] = useState<string>();
  const [switchingNetwork, setSwitchingNetwork] = useState(false);
  const runtimeState = useWorkspaceRuntime();
  const readOnly = runtimeReadOnly(runtimeState);
  const [workspaceData, setWorkspace] = useState<WorkspaceState>(initialWorkspace);
  const workspace = useMemo(() => isSaasBuild() ? { ...workspaceData,
    moduleAccess: effectiveRuntimeModules(workspaceData.moduleAccess, runtimeState),
    canCreatePaymentRequests: !readOnly && workspaceData.canCreatePaymentRequests,
    canInviteCalendarAudience: !readOnly && workspaceData.canInviteCalendarAudience,
    canReopenCompletedTasks: !readOnly && workspaceData.canReopenCompletedTasks,
    chats: readOnly ? workspaceData.chats.map(chat => ({ ...chat, canDelete: false, canLeave: false, canEditAvatar: false,
      permissions: { sendMessages: false, uploadFiles: false, inviteMembers: false, manageMembers: false, editInfo: false, manageMessages: false } })) : workspaceData.chats,
    messages: readOnly ? workspaceData.messages.map(message => ({ ...message, canEdit: false, canDelete: false, canPin: false })) : workspaceData.messages,
  } : workspaceData, [workspaceData, runtimeState, readOnly]);
  const linkedPaymentReferences = useMemo<readonly ApprovalRequestLink[]>(() =>
    [...workspace.requests, ...(workspace.linkedArchivedPayments ?? [])],
  [workspace.requests, workspace.linkedArchivedPayments]);
  const monthlyReports = useMonthlyReports(session?.accessToken, Boolean(session && workspace.currentUser.id === session.user.id
    && workspace.moduleAccess.some(item => item.moduleKey === "ai_monthly_reports" && item.permissions.view)));
  const monthlyWindow = useMonthlyReportWindow(session?.user.id);
  const hideMonthlyReports = monthlyWindow.hide;
  const displayPeople = useMemo(() => workspace.people.map(employeeDisplayPerson), [workspace.people]);
  const displayCurrentUser = useMemo(() => employeeDisplayPerson(workspace.currentUser), [workspace.currentUser]);
  const displayChats = useMemo(() => workspace.chats.map((chat) => {
    if (chat.kind !== "direct") return chat;
    const peer = displayPeople.find((person) => person.id !== workspace.currentUser.id
      && chat.members.some((member) => member.userId === person.id));
    return { ...chat, title: peer?.name ?? employeeDisplayName(chat.title) };
  }), [workspace.chats, workspace.currentUser.id, displayPeople]);
  const previewImages = useMemo(() => {
    if (!previewAttachment || fileViewerKind(previewAttachment) !== "image") return [];
    if (previewRelatedAttachments?.some(item => item.id === previewAttachment.id)) {
      return workspaceImageGallery(previewAttachment, previewRelatedAttachments, workspace.messages, displayPeople);
    }
    if (previewHistoryImages.some(image => image.attachment.id === previewAttachment.id)) return previewHistoryImages;
    return workspaceImageGallery(previewAttachment, workspace.attachments, workspace.messages, displayPeople);
  }, [previewAttachment, previewRelatedAttachments, previewHistoryImages, workspace.attachments, workspace.messages, displayPeople]);
  useNotificationSounds(session && workspace.currentUser.id === session.user.id ? session.user.id : undefined,
    workspace.notifications, workspace.notificationPreferences);
  const [efficiency, setEfficiency] = useState<EfficiencyOverview>();
  const displayEfficiency = useMemo(() => efficiency && ({ ...efficiency,
    employees: efficiency.employees.map((employee) => ({ ...employee, name: employeeDisplayName(employee.name) })),
  }), [efficiency]);
  const [efficiencyLoading, setEfficiencyLoading] = useState(false);
  const [efficiencyError, setEfficiencyError] = useState<string>();
  const [membersRegistry, setMembersRegistry] = useState<MembersRegistry>();
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState<string>();
  const [zoomRegistry, setZoomRegistry] = useState<ZoomMeetingsRegistry>();
  const [zoomLoading, setZoomLoading] = useState(false);
  const [zoomError, setZoomError] = useState<string>();
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string>();
  const [accountOpen, setAccountOpen] = useState(false);
  const [accountInvite, setAccountInvite] = useState(false);
  const closeAccount = () => { setAccountOpen(false); setAccountInvite(false); };
  const [navigationEditing, setNavigationEditing] = useState(false);
  const [aiModulesOpen, setAiModulesOpen] = useState(false);
  const compactWindow = useCompactWindow();
  const [railPreference, setRailPreference] = useState<boolean>();
  const browserCompact = useBrowserCompactLayout(workspacePlatform.kind === "web");
  const [browserMenuOpen, setBrowserMenuOpen] = useState(false);
  const browserMenuTrigger = useRef<HTMLButtonElement>(null);
  const railCollapsed = !browserCompact && (railPreference ?? compactWindow);
  const closeBrowserMenu = () => { setBrowserMenuOpen(false); if (browserCompact) setAiModulesOpen(false); };
  const { theme: sidebarPreference } = useSidebarTheme(session?.user.id);
  // A light rail beside dark work surfaces would be neither theme.
  const sidebarTheme = useDocumentColorTheme() === "dark" ? "dark" : sidebarPreference;
  const [backgroundError, setBackgroundError] = useState("");
  const [updatePolicy, setUpdatePolicy] = useState<DesktopUpdatePolicy>();
  const [updateStatus, setUpdateStatus] = useState<DesktopUpdateStatus>({ phase: "idle" });
  const [webUpdateAvailable, setWebUpdateAvailable] = useState(false);
  const [profileUserId, setProfileUserId] = useState<string>();
  const [messengerPageSlot, setMessengerPageSlot] = useState<HTMLDivElement | null>(null);
  const lastMessengerBackground = useRef<WorkspaceSection | "notifications">("home");
  useEffect(() => { if (activeSection !== "messenger") lastMessengerBackground.current = activeSection; }, [activeSection]);
  const [supportRegistry, setSupportRegistry] = useState<SupportRegistry>();
  const supportSync = useRef<{
    readonly token: string;
    readonly refresh: ReturnType<typeof createRefreshQueue<SupportRegistry>>;
  } | undefined>(undefined);
  const [supportOpen, setSupportOpen] = useState(false);
  const [suggestionFocus, setSuggestionFocus] = useState<{ readonly userId: string; readonly id?: string }>();
  const [memoFocus, setMemoFocus] = useState<{ readonly userId: string; readonly id?: string }>();
  const [supportFocusRequestId, setSupportFocusRequestId] = useState<string>();
  const activeToken = useRef<string | undefined>(undefined);
  const [focusTarget, setFocusTarget] = useState<{
    section: WorkspaceSection; entityId?: string; messageId?: string; attachmentId?: string; incomingReferent?: boolean; revision: number;
  }>();
  const [teamDecision, setTeamDecision] = useState<{
    readonly section: "tasks" | "task_proposals" | "payment_requests" | "ai_referent" | "grants" | "trip_approvals" | "leave_approvals";
    readonly entityId: string;
  }>();
  const [teamDecisionRevision, setTeamDecisionRevision] = useState(0);
  const decisionReturnFocus = useRef<HTMLElement | null>(null);
  const decisionFocusFrame = useRef<number | undefined>(undefined);
  useEffect(() => () => {
    if (decisionFocusFrame.current !== undefined) window.cancelAnimationFrame(decisionFocusFrame.current);
  }, []);

  const [paymentCreateContext, setPaymentCreateContext] = useState<{ projectId: string; workstreamId: string }>();
  const consumePaymentCreateContext = useCallback(() => setPaymentCreateContext(undefined), []);
  const [focusNotification, setFocusNotification] = useState<{
    id: string; revision: number;
  }>();
  const [preparedAction, setPreparedAction] = useState<AssistantActionDraft>();
  const [assistantRecipientId, setAssistantRecipientId] = useState<string>();
  useEffect(() => {
    if (!preparedAction) return;
    const section = {
      task: "tasks", project: "project_hub", trip: "trip_approvals",
      absence: "absences", feed: "feed", message: "messenger",
    } as const;
    if (activeSection === section[preparedAction.kind]) return;
    const timer = window.setTimeout(() => setPreparedAction(undefined), 0);
    return () => window.clearTimeout(timer);
  }, [activeSection, preparedAction]);
  const [calendarChatDraft, setCalendarChatDraft] = useState<{
    key: string;
    title: string;
    attendeeIds: readonly string[];
  }>();
  const knownNotificationIds = useRef<Set<string> | null>(null);

  // Factory stores the reader; it is invoked only after an asynchronous response.
  // eslint-disable-next-line react-hooks/refs
  const [refreshWorkspace] = useState(() => createRefreshQueue(loadWorkspace, (loaded) => {
    // Another tab can share this server session and change its effective mode.
    setSession(current => current && current.user.id === loaded.currentUser.id
      && loaded.currentUser.adminModeEnabled != null && current.user.role !== loaded.currentUser.role
      ? { ...current, user: loaded.currentUser } : current);
    setWorkspace((current) => shareUnchanged(current, { ...loaded, messageHistoryRevision: (current.messageHistoryRevision ?? 0) + 1, moduleAccess: loaded.moduleAccess ?? fallbackModuleAccess(loaded.currentUser), personalPreferences: current.currentUser.id === loaded.currentUser.id
      ? latestPreferences(current.personalPreferences, loaded.personalPreferences ?? defaultPersonalPreferences)
      : loaded.personalPreferences ?? defaultPersonalPreferences }));
    setBackgroundError("");
    setConnectionDetail(apiConnectionLabel());
  }, () => activeToken.current));

  const persistRefreshSession = useCallback((refreshToken?: string) => {
    if (refreshToken) void workspacePlatform.saveRefreshSession(refreshToken).catch(() => undefined);
  }, []);

  useEffect(() => subscribeToApiOrigin(setActiveApiOrigin), []);

  const establishSession = useCallback(async (authenticated: AuthenticationSession) => {
    const loaded = await loadWorkspace(authenticated.accessToken);
    setUpdatePolicy(undefined);
    activeToken.current = authenticated.accessToken;
    closeAttachmentPreview();
    setHistoryMedia(undefined);
    knownNotificationIds.current = initialKnownNotificationIds(loaded.notifications);
    setFocusTarget(undefined);
    setTeamDecision(undefined);
    hideMonthlyReports();
    setWorkspace({ ...loaded, moduleAccess: loaded.moduleAccess ?? fallbackModuleAccess(loaded.currentUser), personalPreferences: loaded.personalPreferences ?? defaultPersonalPreferences });
    setSupportRegistry(emptySupportRegistry(loaded.currentUser));
    setEfficiency(undefined);
    setEfficiencyError(undefined);
    setMembersRegistry(undefined);
    setMembersError(undefined);
    setZoomRegistry(undefined);
    setZoomError(undefined);
    setNavigationEditing(false);
    const mobileSection = workspacePlatform.kind === "web" ? consumeMobileWorkspaceSection(loaded.moduleAccess ?? []) : undefined;
    setSession(authenticated);
    persistRefreshSession(authenticated.refreshToken);
    // Without an authorized mobile link, start at the current employee's hub.
    const chairmanHome = chairmanHasTeamHome(loaded.currentUser, loaded.moduleAccess ?? fallbackModuleAccess(loaded.currentUser));
    const homeSection = chairmanHome ? "team_overview" : "home";
    setActiveSection(mobileSection === "assistant" || mobileSection === "settings" || mobileSection === "support"
      ? homeSection : mobileSection ?? homeSection);
    if (mobileSection === "settings") setAccountOpen(true);
    if (mobileSection === "support") setSupportOpen(true);
    if (mobileSection) {
      const record = embeddedMobileRecord(new URLSearchParams(window.location.search));
      if (record?.section === mobileSection) setFocusTarget({ ...record, revision: 1 });
    }
    setEfficiencyLoading(chairmanHome);
    if (chairmanHome) void loadWorkspaceEfficiency(authenticated.accessToken)
      .then((overview) => { if (activeToken.current === authenticated.accessToken) setEfficiency(overview); })
      .catch((error: unknown) => { if (activeToken.current === authenticated.accessToken) setEfficiencyError(error instanceof Error ? error.message : "Не удалось загрузить данные"); })
      .finally(() => { if (activeToken.current === authenticated.accessToken) setEfficiencyLoading(false); });
    setConnectionDetail(apiConnectionLabel());
    setAuthError(undefined);
    setBackgroundError("");
  }, [persistRefreshSession, hideMonthlyReports, closeAttachmentPreview]);

  const handleSupportRegistryChange = useCallback((registry: SupportRegistry) => {
    const token = session?.accessToken;
    if (!token || activeToken.current !== token) return;
    // A dialog result is newer than an already pending background snapshot.
    if (supportSync.current?.token === token) supportSync.current.refresh.invalidate(token);
    setSupportRegistry(registry);
  }, [session?.accessToken]);

  const handleLogin = async (username: string, password: string, totpCode?: string) => {
    setAuthBusy(true);
    setAuthError(undefined);
    try {
      await establishSession(await login(username, password, totpCode));
    } catch (error) {
      setAuthError(readableAuthError(error));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAcceptInvitation = async (inviteToken: string, password: string) => {
    setAuthBusy(true);
    setAuthError(undefined);
    try {
      await establishSession(await acceptInvitation(inviteToken, password));
    } catch (error) {
      setAuthError(readableAuthError(error));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCompletePasswordReset = async (resetToken: string, password: string) => {
    setAuthBusy(true);
    setAuthError(undefined);
    try {
      await establishSession(await completePasswordReset(resetToken, password));
    } catch (error) {
      setAuthError(readableAuthError(error));
    } finally {
      setAuthBusy(false);
    }
  };

  useEffect(() => {
    if (!session) return;
    const prune = () => { void attachmentImageCache.prune(); };
    prune();
    const timer = window.setInterval(prune, 60 * 60_000);
    document.addEventListener("visibilitychange", prune);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", prune); };
  }, [session]);

  const handleLogout = async () => {
    const current = session;
    if (current) void attachmentImageCache.clear(JSON.stringify([getApiBaseUrl(), current.user.id]));
    activeToken.current = undefined;
    clearRecentMessageWindows();
    setAccountOpen(false);
    setAccountInvite(false);
    setNavigationEditing(false);
    setSession(undefined);
    closeAttachmentPreview();
    setHistoryMedia(undefined);
    setUpdatePolicy(undefined);
    setMembersRegistry(undefined);
    setSupportRegistry(undefined);
    setSupportOpen(false);
    setSupportFocusRequestId(undefined);
    setMembersError(undefined);
    setAuthError(undefined);
    knownNotificationIds.current = null;
    if (current !== undefined) {
      await logout(current.accessToken).catch(() => undefined);
    }
    await workspacePlatform.clearRefreshSession().catch(() => undefined);
  };

  const handleAccountLogout = () => {
    const embeddedWindow = window as Window & { ReactNativeWebView?: { postMessage: (message: string) => void } };
    if (embeddedSection === "settings" && embeddedWindow.ReactNativeWebView) {
      embeddedWindow.ReactNativeWebView.postMessage("workspace:sign-out");
      return;
    }
    void handleLogout();
  };

  const reportError = useCallback((error: unknown) => {
    setConnectionDetail("Не удалось выполнить операцию");
    setBackgroundError(error instanceof Error ? error.message : "Ошибка операции");
  }, []);

  const runtimeAccessKey = isSaasBuild() && runtimeState.runtime
    ? `${runtimeState.runtime.tenant?.id}:${runtimeState.runtime.revision}:${readOnly}` : "";
  const previousRuntimeAccessKey = useRef(runtimeAccessKey);
  useEffect(() => {
    const changed = previousRuntimeAccessKey.current !== runtimeAccessKey;
    previousRuntimeAccessKey.current = runtimeAccessKey;
    if (!changed || !runtimeAccessKey || !session) return;
    // A login during expiry contains read-only server permissions. Re-fetch them
    // after renewal or a module change instead of retaining that clipped matrix.
    void refreshWorkspace(session.accessToken).catch(reportError);
  }, [runtimeAccessKey, session, refreshWorkspace, reportError]);

  useEffect(() => {
    if (!session || workspacePlatform.kind !== "web") return;
    let active = true;
    void Promise.resolve().then(() => workspaceNoticeId(window.location.search)).then(id => (
      id ? resolveWorkspaceNotice(session.accessToken, id) : undefined
    )).then(target => {
      if (!active || !target) return;
      setFocusTarget(current => ({ ...target, revision: (current?.revision ?? 0) + 1 }));
      setActiveSection(target.section);
      window.history.replaceState(window.history.state, "", withoutWorkspaceNotice(window.location.href));
    }).catch((error: unknown) => { if (active) reportError(error); });
    return () => { active = false; };
  }, [session, reportError]);

  const handleSwitchNetwork = async () => {
    if (!session || switchingNetwork) return;
    setSwitchingNetwork(true);
    try {
      await switchWorkspaceOrigin();
      setConnectionDetail(apiConnectionLabel());
      setBackgroundError("");
      await refreshWorkspace(session.accessToken);
    } catch (error) {
      reportError(error);
    } finally {
      setSwitchingNetwork(false);
    }
  };

  const refreshMembers = useCallback(async () => {
    if (!session || membersLoading) return;
    setMembersLoading(true);
    setMembersError(undefined);
    try {
      setMembersRegistry(await loadMembersRegistry(session.accessToken));
    } catch (error) {
      setMembersError(error instanceof Error ? error.message : "Не удалось загрузить реестр членов.");
    } finally {
      setMembersLoading(false);
    }
  }, [membersLoading, session]);

  const refreshZoom = useCallback(async () => {
    if (!session) return;
    const token = session.accessToken;
    setZoomLoading(true);
    try {
      const registry = await loadZoomMeetings(token);
      if (activeToken.current === token) { setZoomRegistry(registry); setZoomError(undefined); }
    } catch (error) {
      if (activeToken.current === token) setZoomError(error instanceof Error ? error.message : "Не удалось загрузить конференции.");
    } finally {
      if (activeToken.current === token) setZoomLoading(false);
    }
  }, [session]);

  useEffect(() => {
    if (!workspacePlatform.onDesktopUpdateStatus) return;
    return workspacePlatform.onDesktopUpdateStatus(setUpdateStatus);
  }, []);

  useEffect(() => {
    if (!["home", "zoom_meetings", "calendar"].includes(activeSection)
      || workspace.moduleAccess.find(item => item.moduleKey === "zoom_meetings")?.permissions.view !== true) return undefined;
    const timer = window.setTimeout(() => void refreshZoom(), 0);
    return () => window.clearTimeout(timer);
  }, [activeSection, refreshZoom, workspace.moduleAccess]);

  useEffect(() => {
    if (activeSection !== "members" || membersRegistry || membersError) return undefined;
    // Defer the request outside the effect turn; navigation state remains responsive.
    const timer = window.setTimeout(() => void refreshMembers(), 0);
    return () => window.clearTimeout(timer);
  }, [activeSection, membersError, membersRegistry, refreshMembers]);

  useEffect(() => {
    if (!workspacePlatform.hasSessionHint()) {
      return;
    }
    let active = true;
    void initializeApiOrigin()
      .then(() => workspacePlatform.loadRefreshSession())
      .then(async (refreshToken) => {
        if (!refreshToken) return;
        let renewedSession = false;
        try {
          const renewed = await refreshAuthentication(
            workspacePlatform.kind === "web" ? undefined : refreshToken,
          );
          renewedSession = true;
          if (!active) return;
          // A refresh token can rotate. Persist its replacement before the
          // workspace bootstrap request so a transient connection error does
          // not leave the employee signed out on the next opening.
          if (renewed.refreshToken) {
            await workspacePlatform.saveRefreshSession(renewed.refreshToken).catch(() => undefined);
          }
          if (active) await establishSession(renewed);
        } catch (error) {
          if (!active) return;
          if (!renewedSession && isAuthenticationRejection(error)) {
            await workspacePlatform.clearRefreshSession().catch(() => undefined);
            return;
          }
          setAuthError("Связь прервалась. Вход сохранён; повторите подключение.");
        }
      })
      .catch((error: unknown) => {
        if (active) setAuthError(error instanceof Error ? error.message : "Не удалось найти рабочий сервер.");
      })
      .finally(() => { if (active) setSessionRestoring(false); });
    return () => { active = false; };
  }, [establishSession, restoreAttempt]);

  useEffect(() => {
    if (!session) return;
    let active = true;
    const refreshPolicy = () => {
      void loadDesktopUpdatePolicy(session.accessToken)
        .then((policy) => { if (active) setUpdatePolicy(policy); })
        .catch(() => { /* retain the last known gate during a transient disconnection */ });
    };
    refreshPolicy();
    const timer = window.setInterval(refreshPolicy, 30_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [session, activeApiOrigin]);

  useEffect(() => {
    if (!session || !updatePolicy?.publishedVersion || !workspacePlatform.configureUpdates) return;
    let active = true;
    void workspacePlatform.configureUpdates(getApiBaseUrl(), session.accessToken)
      .then((status) => {
        if (!active) return;
        setUpdateStatus(status);
        return workspacePlatform.checkForDesktopUpdates?.().then((checked) => {
          if (active) setUpdateStatus(checked);
        });
      })
      .catch((error: unknown) => {
        if (active) setUpdateStatus({ phase: "error", message: error instanceof Error ? error.message : "Не удалось настроить обновление" });
      });
    return () => { active = false; };
  }, [session, updatePolicy?.publishedVersion, activeApiOrigin]);

  useEffect(() => {
    if (session === undefined) return;
    let cancelled = false;
    let timer: number;
    const refreshAfter = Math.max(60_000, (session.expiresIn - 60) * 1_000);
    const renew = () => {
      void refreshAuthentication(session.refreshToken)
        .then(async (renewed) => {
          if (cancelled) return;
          activeToken.current = renewed.accessToken;
          setSession(renewed);
          persistRefreshSession(renewed.refreshToken);
          await refreshWorkspace(renewed.accessToken).catch(reportError);
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          if (isAuthenticationRejection(error)) {
            activeToken.current = undefined;
            clearRecentMessageWindows();
            setSession(undefined);
            setUpdatePolicy(undefined);
            void workspacePlatform.clearRefreshSession().catch(() => undefined);
            setAuthError("Сессия завершена. Войдите снова.");
            return;
          }
          reportError(new Error("Связь прервалась. Сессия сохранена; повторяем подключение."));
          timer = window.setTimeout(renew, 30_000);
        });
    };
    timer = window.setTimeout(renew, refreshAfter);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [persistRefreshSession, refreshWorkspace, reportError, session]);

  useEffect(() => {
    if (session === undefined) return;
    let known = knownNotificationIds.current;
    if (known === null) {
      known = initialKnownNotificationIds(workspace.notifications);
      knownNotificationIds.current = known;
    }
    const preferences = workspace.notificationPreferences;
    const kindEnabled: Record<WorkspaceNotification["kind"], boolean> = {
      message: preferences.messagesEnabled,
      task: preferences.tasksEnabled,
      approval: preferences.approvalsEnabled,
      trip: preferences.tripsEnabled,
      calendar: preferences.calendarEnabled,
      absence: preferences.absencesEnabled,
      zoom: preferences.zoomEnabled,
      hisobot: true,
      support: preferences.desktopEnabled,
      leadership_suggestion: preferences.desktopEnabled,
      birthday: preferences.calendarEnabled,
      feed: preferences.feedEnabled !== false,
    };
    const newNotifications = workspace.notifications.filter(item => !known.has(item.id))
      .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
    // Consume the batch together, including muted items, so reconnecting or
    // changing preferences never replays older events one by one.
    for (const item of newNotifications) known.add(item.id);
    for (const notification of newNotifications.slice(0, 1)) {
      if (
        (notification.kind !== "hisobot" && !preferences.desktopEnabled)
        || !kindEnabled[notification.kind]
        || (notification.kind !== "hisobot" && notification.isReminder && !preferences.remindersEnabled)
      ) continue;
      if (notification.desktopDeliveredAt || notification.readAt || notification.resolvedAt || isObsoleteHisobotNotification(notification)) continue;
      const copy = localizedNotificationCopy(notification, workspace.personalPreferences.locale);
      void deliverNotificationOnce(session.user.id, notification.id, () => workspacePlatform.showNotification({
        id: notification.id,
        title: workspaceDisplayName(),
        body: `${copy.title}\n${copy.body}`,
        section: notification.section,
        entityId: notification.entityId ?? undefined,
      })).then((shown) => {
        if (!shown) {
          known?.delete(notification.id);
          return;
        }
        void markWorkspaceNotificationDesktopDelivered(
          session.accessToken,
          notification.id,
        ).then((delivered) => {
          setWorkspace((current) => ({
            ...current,
            notifications: current.notifications.map((item) =>
              item.id === delivered.id ? delivered : item,
            ),
          }));
        }).catch(() => {
          // The notification can be resolved by the same workflow update while
          // the native toast is being shown. Delivery acknowledgement is
          // best-effort and must not surface a stale 404 as a workspace error.
        });
      }).catch((error: unknown) => {
        known?.delete(notification.id);
        reportError(error);
      });
    }
  }, [reportError, session, workspace.notificationPreferences, workspace.notifications, workspace.personalPreferences.locale]);

  useEffect(() => {
    if (session === undefined) return;
    const token = session.accessToken;
    const controller = new AbortController();
    const isCurrent = () => !controller.signal.aborted && activeToken.current === token;
    const refreshSupport = createRefreshQueue(
      (accessToken) => loadSupportRegistry(accessToken, controller.signal),
      setSupportRegistry,
      () => isCurrent() ? token : undefined,
    );
    const sync = { token, refresh: refreshSupport };
    supportSync.current = sync;
    // Support indicators are secondary: do not hold login or session restore
    // behind a complete request registry. The dialog can already open safely.
    void refreshSupport(token).catch(() => undefined);
    const unsubscribe = subscribeToWorkspaceEvents(token, () => {
      void refreshWorkspace(token).catch(reportError);
      void refreshSupport(token).catch((error: unknown) => { if (isCurrent()) reportError(error); });
      if (workspacePlatform.kind === "electron") {
        void loadDesktopUpdatePolicy(token).then(setUpdatePolicy).catch(() => undefined);
      }
    }, reportError);
    return () => {
      controller.abort();
      if (supportSync.current === sync) supportSync.current = undefined;
      unsubscribe();
    };
  }, [refreshWorkspace, reportError, session, activeApiOrigin]);

  useEffect(() => {
    if (!session || !["tasks", "messenger"].includes(activeSection)) return;
    const refresh = () => {
      if (document.visibilityState !== "hidden") {
        void refreshWorkspace(session.accessToken).catch(reportError);
      }
    };
    const poll = () => {
      if (document.visibilityState !== "hidden") {
        // Recovery ticks join a slow request without keeping its trailing
        // queue alive indefinitely. Actual events still request a fresh read.
        void refreshWorkspace(session.accessToken, { trailing: false }).catch(reportError);
      }
    };
    poll();
    const timer = window.setInterval(poll, activeSection === "messenger" ? 10_000 : 60_000);
    window.addEventListener("yuksalish:workday-changed", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("yuksalish:workday-changed", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [activeSection, refreshWorkspace, reportError, session]);

  const personalMutation = async (operation: (token: string) => Promise<PersonalPreferences>) => {
    if (!session) throw new Error("Войдите снова");
    try {
      const saved = await operation(session.accessToken);
      if (!activeToken.current) return;
      setWorkspace((current) => current.currentUser.id === session.user.id
        ? { ...current, personalPreferences: latestPreferences(current.personalPreferences, saved) } : current);
    } catch (error) {
      void refreshWorkspace(session.accessToken).catch(reportError);
      throw error;
    }
  };

  useEffect(() => setInterfaceLocale(workspace.personalPreferences.locale), [workspace.personalPreferences.locale]);

  const uploadFiles = async (
    ownerType: "message" | "task" | "approval_request" | "absence",
    ownerId: string,
    files: readonly File[],
    documentRole: "general" | "primary" | "additional" = "general",
  ) => {
    if (session === undefined || files.length === 0) return [];
    const uploaded: WorkspaceAttachment[] = [];
    for (const file of files) {
      const attachment = await uploadWorkspaceAttachment(
        session.accessToken,
        ownerType,
        ownerId,
        file,
        documentRole,
      );
      if (activeToken.current !== session.accessToken) throw new Error("Сессия изменилась. Войдите снова.");
      uploaded.push(attachment);
      if (fileViewerKind(attachment) === "image") void attachmentImageCache.store(JSON.stringify([getApiBaseUrl(), session.user.id]), attachment, file);
      setWorkspace((current) => ({
        ...current,
        attachments: [...current.attachments, attachment],
      }));
    }
    return uploaded;
  };

  const handleSaveAttachment = async (attachment: WorkspaceAttachment) => {
    if (session === undefined) return;
    try {
      const blob = await downloadWorkspaceAttachment(session.accessToken, attachment.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = attachment.fileName;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      reportError(error);
    }
  };

  const handleDownloadAttachment = async (attachment: WorkspaceAttachment, relatedAttachments?: readonly WorkspaceAttachment[]) => {
    if (fileViewerKind(attachment) === "unsupported") await handleSaveAttachment(attachment);
    else {
      setPreviewRelatedAttachments(relatedAttachments);
      setPreviewHistoryImages(historyMedia?.images.some(image => image.attachment.id === attachment.id) ? historyMedia.images : []);
      setPreviewAttachment(attachment);
    }
  };

  const handleDeleteTaskAttachment = async (attachment: WorkspaceAttachment) => {
    if (!session || attachment.ownerType !== "task") throw new Error("Войдите снова");
    await deleteWorkspaceTaskAttachment(session.accessToken, attachment.ownerId, attachment.id);
    setWorkspace(current => ({ ...current, attachments: current.attachments.filter(item => item.id !== attachment.id) }));
    setPreviewAttachment(current => current?.id === attachment.id ? undefined : current);
  };

  const handleDeleteApprovalAttachment = async (attachment: WorkspaceAttachment) => {
    if (!session || attachment.ownerType !== "approval_request") throw new Error("Войдите снова");
    const token = session.accessToken;
    await deleteWorkspaceApprovalAttachment(token, attachment.ownerId, attachment.id);
    if (activeToken.current !== token) return;
    refreshWorkspace.invalidate(token);
    setWorkspace(current => ({ ...current, attachments: current.attachments.filter(item => item.id !== attachment.id) }));
    setPreviewAttachment(current => current?.id === attachment.id ? undefined : current);
    void refreshWorkspace(token).catch(reportError);
  };

  const handleLoadAttachment = useCallback(async (attachment: WorkspaceAttachment, signal?: AbortSignal) => {
    if (session === undefined) throw new Error("Войдите снова");
    if (fileViewerKind(attachment) === "image") return waitForCachedImage(
      attachmentImageCache.load(JSON.stringify([getApiBaseUrl(), session.user.id]), attachment,
        () => downloadWorkspaceAttachment(session.accessToken, attachment.id)), signal);
    return await downloadWorkspaceAttachment(session.accessToken, attachment.id, signal);
  }, [session]);
  const handleLoadOffice = useCallback(async (attachment: WorkspaceAttachment, sheet: number, offset: number, signal?: AbortSignal) => {
    if (!session) throw new Error("Войдите снова");
    return loadOfficeFilePreview(session.accessToken, attachment.id, sheet, offset, signal);
  }, [session]);

  const storeMessage = (message: ChatMessage) => {
    if (!session || activeToken.current !== session.accessToken) return;
    refreshWorkspace.invalidate(session.accessToken);
    setWorkspace((current) => ({
      ...current,
      messageHistoryRevision: (current.messageHistoryRevision ?? 0) + 1,
      messages: current.messageHistoryPaged ? [message] : current.messages.some((item) => item.id === message.id)
        ? current.messages.map((item) => item.id === message.id ? message : item)
        : [...current.messages, message],
    }));
    void refreshWorkspace(session.accessToken).catch(reportError);
  };

  const handleSendMessage = async (chatId: string, body: string, files: readonly File[], options: MessageOptions) => {
    if (session === undefined) return undefined;
    let message: ChatMessage | undefined;
    try {
      message = await sendWorkspaceMessage(session.accessToken, chatId, body, options);
      await uploadFiles("message", message.id, files);
      storeMessage(message);
      return message;
    } catch (error) {
      if (message && files.length > 0) {
        try {
          await deleteWorkspaceMessage(session.accessToken, message);
        } catch {
          // The refresh reconciles an uncertain cleanup without losing the draft/files.
        }
        void refreshWorkspace(session.accessToken).catch(reportError);
      }
      reportError(error);
      throw error;
    }
  };

  const handleForwardContent = async (chatId: string, source: ForwardSource, requestId: string) => {
    if (!session) return undefined;
    const owner = session.user.id;
    const message = await forwardWorkspaceContent(session.accessToken, chatId, source, requestId);
    if (activeToken.current !== session.accessToken) return undefined;
    if (workspace.currentUser.id === owner) storeMessage(message);
    return message;
  };

  const openFeedPost = useCallback(async (id: string) => {
    if (!session) return;
    try {
      const post = await loadWorkspaceFeedPost(session.accessToken, id);
      if (activeToken.current !== session.accessToken) return;
      setWorkspace(current => ({ ...current, feedPosts: [post, ...current.feedPosts.filter(item => item.id !== id)] }));
      setFocusTarget(current => ({ section: "feed", entityId: id, revision: (current?.revision ?? 0) + 1 }));
      setActiveSection("feed");
    } catch (failure) { reportError(failure); }
  }, [reportError, session, setActiveSection]);

  const handleSendVoiceMessage = async (
    chatId: string,
    file: File,
    durationMs: number,
    options: MessageOptions,
  ) => {
    if (session === undefined) return undefined;
    let message: ChatMessage | undefined;
    try {
      message = await sendWorkspaceMessage(session.accessToken, chatId, "Голосовое сообщение", options);
      const attachment = await uploadWorkspaceAttachment(
        session.accessToken,
        "message",
        message.id,
        file,
        "general",
        { mediaKind: "voice", mediaDurationMs: durationMs, mediaCodec: "opus" },
      );
      storeMessage(message);
      setWorkspace((current) => ({ ...current, attachments: [...current.attachments, attachment] }));
      return message;
    } catch (error) {
      if (message) {
        try {
          await deleteWorkspaceMessage(session.accessToken, message);
        } catch {
          // A failed cleanup is reconciled by the refresh below.
        }
        void refreshWorkspace(session.accessToken).catch(reportError);
      }
      reportError(error);
      throw error;
    }
  };

  const handleMessageReaction = async (message: ChatMessage, emoji: MessageReactionEmoji) => {
    if (!session) throw new Error("Войдите снова");
    storeMessage(await toggleWorkspaceMessageReaction(session.accessToken, message.id, emoji));
  };

  const handleMessagePin = async (message: ChatMessage, pinned: boolean, scope: "all" | "self" = "all") => {
    if (!session) throw new Error("Войдите снова");
    storeMessage(await setWorkspaceMessagePinned(session.accessToken, message.id, pinned, scope));
  };

  const handleMarkChatRead = async (chatId: string) => {
    if (session === undefined) return;
    try {
      await markWorkspaceChatRead(session.accessToken, chatId);
      setWorkspace((current) => ({
        ...current,
        chats: current.chats.map((chat) => chat.id === chatId ? { ...chat, unread: 0 } : chat),
      }));
    } catch (error) {
      reportError(error);
    }
  };

  const messengerMutation = async <T,>(operation: (token: string) => Promise<T>, onCommitted?: () => void): Promise<T> => {
    if (!session) throw new Error("Войдите в Workspace");
    const result = await operation(session.accessToken);
    if (activeToken.current !== session.accessToken) return result;
    refreshWorkspace.invalidate(session.accessToken);
    onCommitted?.();
    try {
      await refreshWorkspace(session.accessToken);
    } catch {
      reportError(new Error("Изменения сохранены. Не удалось обновить экран — проверьте подключение."));
    }
    return result;
  };
  const chatActions: ChatActions = {
    setAvatar: async (id, key) => {
      const chat = await messengerMutation((token) => updateWorkspaceChatAvatar(token, id, key));
      setWorkspace((current) => ({ ...current, chats: current.chats.map(item => item.id === chat.id ? chat : item) }));
      return chat;
    },
    create: async (input) => {
      const chat = await messengerMutation((token) => createWorkspaceChat(token, input));
      setWorkspace((current) => ({ ...current, chats: [chat, ...current.chats.filter((item) => item.id !== chat.id)] }));
      return chat;
    },
    update: (id, title, description) => messengerMutation((token) => updateWorkspaceChat(token, id, title, description)),
    add: (id, ids, showHistory) => messengerMutation((token) => addWorkspaceChatMembers(token, id, ids, showHistory)),
    setMember: (id, member) => messengerMutation((token) => setWorkspaceChatMember(token, id, member)),
    remove: (id, userId) => messengerMutation((token) => removeWorkspaceChatMember(token, id, userId), () => {
      if (userId === workspace.currentUser.id) {
        setWorkspace((current) => ({ ...current, chats: current.chats.filter((chat) => chat.id !== id) }));
      }
    }),
    transfer: (id, userId) => messengerMutation((token) => transferWorkspaceChatOwner(token, id, userId)),
    delete: (id) => messengerMutation((token) => deleteWorkspaceChat(token, id), () => {
      setWorkspace((current) => ({ ...current, chats: current.chats.filter((chat) => chat.id !== id) }));
    }),
    dismiss: (id) => messengerMutation((token) => dismissWorkspaceChat(token, id), () => {
      setWorkspace((current) => ({ ...current, chats: current.chats.filter((chat) => chat.id !== id) }));
    }),
  };

  const handleCreateTask = async (payload: WorkspaceTaskCreateInput) => {
    if (session === undefined) return undefined;
    try {
      const task = await createWorkspaceTask(session.accessToken, payload);
      setWorkspace((current) => ({ ...current, tasks: [task, ...current.tasks] }));
      return task;
    } catch (error) {
      reportError(error);
      return undefined;
    }
  };

  const handleCreateTaskFromMessage = async (
    message: ChatMessage,
    payload: WorkspaceTaskCreateInput,
  ) => {
    if (session === undefined) return undefined;
    try {
      const task = await createWorkspaceTask(session.accessToken, {
        ...payload,
        sourceMessageId: message.id,
      });
      setWorkspace((current) => ({ ...current, tasks: [task, ...current.tasks] }));
      setActiveSection("tasks");
      setFocusTarget(current => ({ section: "tasks", entityId: task.id, revision: (current?.revision ?? 0) + 1 }));
      setConnectionDetail("Задача создана из сообщения");
      return task;
    } catch (error) {
      reportError(error);
      return undefined;
    }
  };

  const handleCreateSubtask = async (
    parent: WorkspaceTask,
    payload: { readonly title: string; readonly assigneeId: string; readonly dueAt?: string },
  ) => {
    if (session === undefined) return undefined;
    try {
      const task = await createWorkspaceTask(session.accessToken, {
        ...payload,
        parentTaskId: parent.id,
        project: parent.project,
      });
      setWorkspace((current) => ({ ...current, tasks: [task, ...current.tasks] }));
      return task;
    } catch (error) {
      reportError(error);
      return undefined;
    }
  };

  const handleTaskStatus = async (taskId: string, status: TaskStatus) => {
    if (session === undefined) return;
    try {
      const task = await changeWorkspaceTaskStatus(session.accessToken, taskId, status);
      setWorkspace((current) => ({
        ...current,
        tasks: current.tasks.map((item) => (item.id === task.id ? task : item)),
      }));
      if (efficiency !== undefined) void loadWorkspaceEfficiency(session.accessToken, efficiency.period).then(setEfficiency).catch(() => undefined);
    } catch (error) {
      reportError(error);
    }
  };

  const mergeTask = (task: WorkspaceTask) => {
    setWorkspace((current) => ({
      ...current,
      tasks: current.tasks.map((item) => (item.id === task.id ? task : item)),
    }));
    return task;
  };

  const runTaskMutation = async (
    mutation: (token: string) => Promise<WorkspaceTask>,
  ): Promise<WorkspaceTask | undefined> => {
    if (session === undefined) return undefined;
    try {
      const task = mergeTask(await mutation(session.accessToken));
      if (efficiency !== undefined) void loadWorkspaceEfficiency(session.accessToken, efficiency.period).then(setEfficiency).catch(() => undefined);
      return task;
    } catch (error) {
      reportError(error);
      return undefined;
    }
  };

  const handleLoadEfficiency = useCallback(async (period?: string) => {
    if (session === undefined) return;
    setEfficiencyLoading(true);
    setEfficiencyError(undefined);
    try {
      setEfficiency(await loadWorkspaceEfficiency(session.accessToken, period));
    } catch (error) {
      setEfficiencyError(error instanceof Error ? error.message : "Не удалось загрузить данные");
    } finally {
      setEfficiencyLoading(false);
    }
  }, [session]);

  const handleUpdateTask = (
    task: WorkspaceTask,
    payload: WorkspaceTaskUpdateInput,
  ) => runTaskMutation((token) => updateWorkspaceTask(token, task.id, payload));

  const handleDeleteTask = async (task: WorkspaceTask): Promise<boolean> => {
    if (session === undefined) return false;
    try {
      await deleteWorkspaceTask(session.accessToken, task.id);
      setWorkspace((current) => ({
        ...current,
        tasks: (() => {
          const deletedIds = new Set([task.id]);
          let foundDescendant = true;
          while (foundDescendant) {
            foundDescendant = false;
            for (const item of current.tasks) {
              if (item.parentTaskId && deletedIds.has(item.parentTaskId) && !deletedIds.has(item.id)) {
                deletedIds.add(item.id);
                foundDescendant = true;
              }
            }
          }
          return current.tasks.filter((item) => !deletedIds.has(item.id));
        })(),
      }));
      if (efficiency !== undefined) {
        void loadWorkspaceEfficiency(session.accessToken, efficiency.period)
          .then(setEfficiency)
          .catch(() => undefined);
      }
      return true;
    } catch (error) {
      reportError(error);
      return false;
    }
  };

  const handleSetTaskParticipant = (
    task: WorkspaceTask,
    userId: string,
    role: "co_assignee" | "observer",
  ) => runTaskMutation((token) => setWorkspaceTaskParticipant(token, task.id, userId, role));

  const handleRemoveTaskParticipant = (task: WorkspaceTask, userId: string) =>
    runTaskMutation((token) => removeWorkspaceTaskParticipant(token, task.id, userId));

  const handleAddChecklistItem = (task: WorkspaceTask, title: string) =>
    runTaskMutation((token) => addWorkspaceTaskChecklistItem(token, task.id, title));

  const handleToggleChecklistItem = (
    task: WorkspaceTask,
    itemId: string,
    completed: boolean,
  ) => runTaskMutation((token) =>
    toggleWorkspaceTaskChecklistItem(token, task.id, itemId, completed));

  const handleDeleteChecklistItem = (task: WorkspaceTask, itemId: string) =>
    runTaskMutation((token) => deleteWorkspaceTaskChecklistItem(token, task.id, itemId));

  const handleAddTaskComment = (task: WorkspaceTask, body: string) =>
    runTaskMutation((token) => addWorkspaceTaskComment(token, task.id, body));

  const handleTaskCommentReaction = (
    task: WorkspaceTask,
    commentId: string,
    emoji: string,
    reacted: boolean,
  ) => runTaskMutation((token) =>
    setWorkspaceTaskCommentReaction(token, task.id, commentId, emoji, reacted));

  const handleSetTaskDependency = (
    task: WorkspaceTask,
    dependsOnTaskId: string,
    dependencyKind: "blocks" | "relates",
  ) => runTaskMutation((token) =>
    setWorkspaceTaskDependency(token, task.id, dependsOnTaskId, dependencyKind));

  const handleRemoveTaskDependency = (task: WorkspaceTask, dependsOnTaskId: string) =>
    runTaskMutation((token) =>
      removeWorkspaceTaskDependency(token, task.id, dependsOnTaskId));

  const handleSetTaskCycle = (
    task: WorkspaceTask,
    payload: {
      readonly title: string;
      readonly scheduleKind: "daily" | "weekly" | "monthly" | "calendar";
      readonly interval: number;
      readonly calendarRule?: "weekdays" | "month_days" | null;
      readonly weekdays?: readonly number[];
      readonly monthDays?: readonly number[];
      readonly nextRunAt?: string | null;
      readonly isEnabled: boolean;
    },
  ) => runTaskMutation((token) => setWorkspaceTaskCycle(token, task.id, payload));

  const handleOpenContextChat = async (chatId: string) => {
    if (!session) return;
    if (!workspace.chats.some((chat) => chat.id === chatId)) {
      try {
        await refreshWorkspace(session.accessToken);
      } catch (error) {
        reportError(error);
        return;
      }
    }
    setActiveSection("messenger");
    setFocusTarget((current) => ({
      section: "messenger",
      entityId: chatId,
      revision: (current?.revision ?? 0) + 1,
    }));
  };

  const handleReturnTaskForRevision = (
    task: WorkspaceTask,
    reasonCode: TaskReturnReason,
    reasonText: string,
  ) => runTaskMutation((token) => returnWorkspaceTaskForRevision(
    token, task.id, reasonCode, reasonText,
  ));

  const handleSubmitTaskResult = (task: WorkspaceTask, resultText: string) =>
    runTaskMutation((token) => submitWorkspaceTaskResult(token, task.id, resultText));

  const handleAcceptTaskResult = (task: WorkspaceTask) =>
    runTaskMutation((token) => acceptWorkspaceTaskResult(token, task.id));

  const handleRequestTaskDeadline = async (
    task: WorkspaceTask, proposedDueAt: string, reason: string,
  ) => {
    const updated = await runTaskMutation((token) => requestWorkspaceTaskDeadline(
      token, task.id, proposedDueAt, reason,
    ));
    if (updated && session) await refreshWorkspace(session.accessToken).catch(reportError);
    return updated;
  };

  const handleDecideTaskDeadline = (
    task: WorkspaceTask, requestId: string, approved: boolean,
  ) => runTaskMutation((token) => decideWorkspaceTaskDeadline(
    token, task.id, requestId, approved,
  ));

  const handleExtendTaskDeadline = (task: WorkspaceTask, proposedDueAt: string) =>
    runTaskMutation((token) => extendWorkspaceTaskDeadline(token, task.id, proposedDueAt));

  const handleTaskEfficiencyExclusion = (
    task: WorkspaceTask,
    excluded: boolean,
    reasonCode?: TaskEfficiencyExclusionReason,
    reasonText = "",
  ) => runTaskMutation((token) => setWorkspaceTaskEfficiencyExclusion(
    token, task.id, excluded, reasonCode, reasonText,
  ));

  const handleSaveWorkflow = async (workflow: WorkflowDefinition) => {
    if (session === undefined) return;
    const saved = await saveWorkspaceWorkflow(session.accessToken, workflow);
    setWorkspace((current) => ({ ...current, workflow: saved }));
  };

  const handlePublishWorkflow = async (workflow: WorkflowDefinition) => {
    if (session === undefined) return undefined;
    try {
      const nextDraft = await publishWorkspaceWorkflow(session.accessToken, workflow.id);
      setWorkspace((current) => ({ ...current, workflow: nextDraft }));
      setConnectionDetail(interfaceMessage("Маршрут версии {0} опубликован", [workflow.version]));
      return nextDraft;
    } catch (error) {
      reportError(error);
      return undefined;
    }
  };

  const handleSaveProcessWorkflow = async (
    key: "projectWorkflow" | "tripWorkflow",
    workflow: WorkflowDefinition,
  ) => {
    if (session === undefined) return;
    const saved = await saveWorkspaceWorkflow(session.accessToken, workflow);
    setWorkspace((current) => ({ ...current, [key]: saved }));
  };

  const handlePublishProcessWorkflow = async (
    key: "projectWorkflow" | "tripWorkflow",
    workflow: WorkflowDefinition,
  ) => {
    if (session === undefined) return undefined;
    try {
      const nextDraft = await publishWorkspaceWorkflow(session.accessToken, workflow.id);
      setWorkspace((current) => ({ ...current, [key]: nextDraft }));
      setConnectionDetail(interfaceMessage("Маршрут версии {0} опубликован", [workflow.version]));
      return nextDraft;
    } catch (error) {
      reportError(error);
      return undefined;
    }
  };

  const handleCreateApproval = async (
    payload: PaymentRequestInput,
    primaryFiles: readonly File[] = [],
    additionalFiles: readonly File[] = [],
  ) => {
    if (session === undefined) return undefined;
    try {
      const request = await createWorkspaceApproval(session.accessToken, payload);
      setWorkspace((current) => ({ ...current, requests: [request, ...current.requests] }));
      await uploadFiles("approval_request", request.id, primaryFiles, "primary");
      await uploadFiles("approval_request", request.id, additionalFiles, "additional");
      if (primaryFiles.length + additionalFiles.length > 0) {
        await refreshWorkspace(session.accessToken);
      }
      return request;
    } catch (error) {
      reportError(error);
      return undefined;
    }
  };

  const handleUploadTaskAttachments = async (task: WorkspaceTask, files: readonly File[]) => {
    try {
      await uploadFiles("task", task.id, files);
    } catch (error) {
      reportError(error);
    }
  };

  const handleUploadApprovalAttachments = async (
    request: ApprovalRequestSummary,
    files: readonly File[],
    documentRole: "general" | "primary" | "additional" = "additional",
  ) => {
    if (session === undefined) return;
    try {
      await uploadFiles("approval_request", request.id, files, documentRole);
      await refreshWorkspace(session.accessToken);
    } catch (error) {
      reportError(error);
    }
  };

  const handleReviseApproval = async (
    request: ApprovalRequestSummary,
    payload: PaymentRequestInput,
    primaryFiles: readonly File[],
    additionalFiles: readonly File[],
  ) => {
    if (session === undefined) return undefined;
    try {
      await uploadFiles("approval_request", request.id, primaryFiles, "primary");
      await uploadFiles("approval_request", request.id, additionalFiles, "additional");
      const corrected = await updateWorkspaceApproval(session.accessToken, request.id, {
        ...payload,
        changeComment: payload.changeComment ?? "Исправлено после возврата",
      });
      const resubmitted = request.status === "needs_revision" ? await actOnWorkspaceApproval(
        session.accessToken, request.id, "resubmit",
        { comment: "Исправленная версия отправлена повторно" },
      ) : corrected;
      setWorkspace((current) => ({
        ...current,
        requests: mergeActiveApprovalRequests(current.requests, resubmitted),
        linkedArchivedPayments: (current.linkedArchivedPayments ?? []).filter(item => item.id !== resubmitted.id),
      }));
      setConnectionDetail(request.status === "needs_revision"
        ? "Исправленная заявка отправлена повторно" : "Заявка обновлена; текущий этап сохранён");
      return resubmitted;
    } catch (error) {
      reportError(error);
      return undefined;
    }
  };

  const handleApprovalAction = async (
    requestId: string,
    action: "approve" | "reject" | "return" | "clarify" | "delegate" | "resubmit" | "cancel" | "move",
    options?: {
      readonly comment?: string;
      readonly nodeKey?: string;
      readonly delegateToUserId?: string;
    },
  ) => {
    if (session === undefined) throw new Error("Сеанс завершён. Войдите повторно.");
    try {
      const request = await actOnWorkspaceApproval(
        session.accessToken,
        requestId,
        action,
        options,
      );
      setWorkspace((current) => ({
        ...current,
        requests: mergeActiveApprovalRequests(current.requests, request),
        linkedArchivedPayments: [
          ...(current.linkedArchivedPayments ?? []).filter(item => item.id !== request.id),
          ...(isArchivedPayment(request) && (request.details.projectId || request.calendarEventId) ? [approvalRequestLink(request)] : []),
        ],
      }));
      refreshWorkspace.invalidate(session.accessToken);
      void refreshWorkspace(session.accessToken).catch(reportError);
    } catch (error) {
      reportError(error);
      throw error;
    }
  };

  const handleDeleteApproval = async (request: ApprovalRequestSummary) => {
    if (session === undefined) throw new Error("Сеанс завершён. Войдите повторно.");
    try {
      await deleteWorkspaceApproval(session.accessToken, request.id);
      setWorkspace((current) => ({
        ...current,
        requests: current.requests.filter((item) => item.id !== request.id),
        linkedArchivedPayments: (current.linkedArchivedPayments ?? []).filter(item => item.id !== request.id),
        attachments: current.attachments.filter(
          (attachment) => attachment.ownerType !== "approval_request" || attachment.ownerId !== request.id,
        ),
      }));
    } catch (error) {
      reportError(error);
      throw error;
    }
  };

  const mergeProject = (project: WorkspaceProject) => {
    setWorkspace((current) => ({
      ...current,
      projects: current.projects.some((item) => item.id === project.id)
        ? current.projects.map((item) => (item.id === project.id ? project : item))
        : [project, ...current.projects],
    }));
    return project;
  };

  const runProjectMutation = async (
    mutation: (token: string) => Promise<WorkspaceProject>,
  ): Promise<WorkspaceProject | undefined> => {
    if (session === undefined) return undefined;
    try {
      return mergeProject(await mutation(session.accessToken));
    } catch (error) {
      reportError(error);
      return undefined;
    }
  };

  const handleCreateProject = (payload: ProjectInput) =>
    runProjectMutation((token) => createWorkspaceProject(token, payload));

  const handleUpdateProject = (project: WorkspaceProject, payload: ProjectInput) =>
    runProjectMutation((token) => updateWorkspaceProject(token, project.id, payload));

  const handleMoveProject = (
    project: WorkspaceProject,
    stage: ProjectStage,
    comment = "",
  ) => runProjectMutation((token) =>
    changeWorkspaceProjectStage(token, project.id, stage, comment));

  const mergeTripRequest = (tripRequest: TripRequest) => {
    setWorkspace((current) => ({
      ...current,
      tripRequests: mergeActiveTripRequests(current.tripRequests, tripRequest),
    }));
    return tripRequest;
  };

  const runTripMutation = async (
    mutation: (token: string) => Promise<TripRequest>,
  ): Promise<TripRequest | undefined> => {
    if (session === undefined) return undefined;
    const token = session.accessToken;
    setBackgroundError("");
    try {
      const updated = await mutation(token);
      if (activeToken.current !== token) return undefined;
      refreshWorkspace.invalidate(token);
      mergeTripRequest(updated);
      void refreshWorkspace(token).catch(reportError);
      return updated;
    } catch (error) {
      reportError(error);
      throw error;
    }
  };

  const handleCreateTrip = (payload: TripRequestInput) =>
    runTripMutation((token) => createWorkspaceTripRequest(token, payload));

  const handleUpdateTrip = (tripRequest: TripRequest, payload: TripRequestInput) =>
    runTripMutation((token) => updateWorkspaceTripRequest(token, tripRequest.id, payload));

  const handleDeleteTrip = async (tripRequest: TripRequest): Promise<void> => {
    if (!session) throw new Error("Сеанс завершён. Войдите повторно.");
    try {
      await deleteWorkspaceTripRequest(session.accessToken, tripRequest.id);
      if (activeToken.current !== session.accessToken) return;
      refreshWorkspace.invalidate(session.accessToken);
      setWorkspace((current) => ({
        ...current,
        tripRequests: current.tripRequests.filter((item) => item.id !== tripRequest.id),
      }));
      void refreshWorkspace(session.accessToken).catch(reportError);
    } catch (error) {
      reportError(error);
      throw error;
    }
  };

  const handleTripAction = (
    tripRequest: TripRequest,
    action: TripAction,
    comment = "",
    targetStage?: TripStage,
    order?: TripOrderInput,
  ) => runTripMutation((token) => actOnWorkspaceTripRequest(
      token, tripRequest.id, action, comment, targetStage, order,
  ));

  const refreshTeamDecision = async () => {
    if (session) await refreshWorkspace(session.accessToken).catch(reportError);
  };
  const closeTeamDecision = () => {
    setTeamDecision((current) => current === teamDecision ? undefined : current);
    setTeamDecisionRevision((value) => value + 1);
    void refreshTeamDecision();
    if (decisionFocusFrame.current !== undefined) window.cancelAnimationFrame(decisionFocusFrame.current);
    const token = session?.accessToken;
    decisionFocusFrame.current = window.requestAnimationFrame(() => {
      decisionFocusFrame.current = undefined;
      if (activeToken.current !== token) return;
      const target = decisionReturnFocus.current;
      (target?.isConnected ? target : document.getElementById("team-dashboard-title"))?.focus({ preventScroll: true });
    });
  };

  const handleTripBriefOfficePreview = (
    requestId: string, sheet: number, offset: number, signal?: AbortSignal,
  ) => {
    if (!session) return Promise.reject(new Error("Сеанс завершён"));
    return loadWorkspaceTripBriefOfficePreview(session.accessToken, requestId, sheet, offset, signal);
  };
  const handleTripDocument = async (
    requestId: string, kind: TripDocumentKind,
    signal?: AbortSignal, preview?: boolean, revisionId?: string,
  ): Promise<Blob | undefined> => {
    if (session === undefined) return undefined;
    try {
      return await downloadWorkspaceTripDocument(session.accessToken, requestId, kind, signal, preview, revisionId);
    } catch (error) {
      if (!signal?.aborted) reportError(error);
      return undefined;
    }
  };

  const mergeAbsenceRequest = (absenceRequest: AbsenceRequest) => {
    setWorkspace((current) => ({
      ...current,
      absenceRequests: current.absenceRequests.some((item) => item.id === absenceRequest.id)
        ? current.absenceRequests.map((item) => item.id === absenceRequest.id ? absenceRequest : item)
        : [absenceRequest, ...current.absenceRequests],
    }));
    return absenceRequest;
  };

  const runAbsenceMutation = async (
    mutation: (token: string) => Promise<AbsenceRequest>,
  ): Promise<AbsenceRequest | undefined> => {
    if (session === undefined) return undefined;
    try {
      return mergeAbsenceRequest(await mutation(session.accessToken));
    } catch (error) {
      reportError(error);
      return undefined;
    }
  };

  const handleCreateAbsence = (payload: AbsenceRequestInput) =>
    runAbsenceMutation((token) => createWorkspaceAbsence(token, payload));

  const handleAbsenceAction = (absenceRequest: AbsenceRequest, action: AbsenceAction, comment = "") =>
    runAbsenceMutation((token) => actOnWorkspaceAbsence(token, absenceRequest.id, action, comment));

  const mergeFeedPost = (post: FeedPost) => {
    setWorkspace((current) => ({
      ...current,
      feedPosts: current.feedPosts.some((item) => item.id === post.id)
        ? current.feedPosts.map((item) => item.id === post.id ? post : item)
        : [post, ...current.feedPosts],
    }));
    return post;
  };

  const runFeedMutation = async (
    mutation: (token: string) => Promise<FeedPost>,
  ): Promise<FeedPost | undefined> => {
    if (session === undefined) return undefined;
    try {
      return mergeFeedPost(await mutation(session.accessToken));
    } catch (error) {
      reportError(error);
      return undefined;
    }
  };

  const handleCreateFeedPost = (title: string, body: string) =>
    runFeedMutation((token) => createWorkspaceFeedPost(token, title, body));
  const handleFeedComment = (post: FeedPost, body: string, parentCommentId?: string) =>
    runFeedMutation((token) => addWorkspaceFeedComment(token, post.id, body, parentCommentId));
  const handleFeedReaction = (post: FeedPost, emoji: string, reacted: boolean, commentId?: string) =>
    runFeedMutation((token) => setWorkspaceFeedReaction(token, post.id, emoji, reacted, commentId));
  const handleFeedCommentDelete = (post: FeedPost, commentId: string) =>
    runFeedMutation((token) => deleteWorkspaceFeedComment(token, post.id, commentId));
  const handleFeedPin = (post: FeedPost, pinned: boolean) =>
    runFeedMutation((token) => pinWorkspaceFeedPost(token, post.id, pinned));

  const handleFeedDelete = async (post: FeedPost): Promise<boolean> => {
    if (session === undefined) return false;
    try {
      await deleteWorkspaceFeedPost(session.accessToken, post.id);
      setWorkspace((current) => ({
        ...current,
        feedPosts: current.feedPosts.filter((item) => item.id !== post.id),
      }));
      return true;
    } catch (error) {
      reportError(error);
      return false;
    }
  };

  const mergeCalendarEvent = (event: CalendarEvent) => {
    setWorkspace((current) => ({
      ...current,
      calendarEvents: current.calendarEvents.some((item) => item.id === event.id)
        ? current.calendarEvents.map((item) => item.id === event.id ? event : item)
        : [...current.calendarEvents, event],
    }));
    return event;
  };

  const runCalendarMutation = async (
    mutation: (token: string) => Promise<CalendarEvent>,
  ): Promise<CalendarEvent | undefined> => {
    if (session === undefined) throw new Error("Сеанс завершён. Войдите в Workspace снова.");
    try {
      return mergeCalendarEvent(await mutation(session.accessToken));
    } catch (error) {
      reportError(error);
      throw error;
    }
  };

  const handleCreateCalendarEvent = (payload: CalendarEventInput) =>
    runCalendarMutation((token) => createWorkspaceCalendarEvent(token, payload));
  const handleUpdateCalendarEvent = (event: CalendarEvent, payload: CalendarEventInput) =>
    runCalendarMutation((token) => updateWorkspaceCalendarEvent(token, event.id, payload));
  const handleCancelCalendarEvent = (event: CalendarEvent) =>
    runCalendarMutation((token) => cancelWorkspaceCalendarEvent(token, event.id));
  const handleCalendarResponse = (event: CalendarEvent, status: "accepted" | "declined") =>
    runCalendarMutation((token) => respondToWorkspaceCalendarEvent(token, event.id, status));

  const mergeNotification = (notification: WorkspaceNotification) => {
    setWorkspace((current) => ({
      ...current,
      notifications: current.notifications.map((item) =>
        item.id === notification.id ? notification : item,
      ),
    }));
  };

  const handleMarkNotificationRead = async (notification: WorkspaceNotification) => {
    if (session === undefined || notification.readAt) return;
    try {
      mergeNotification(
        await markWorkspaceNotificationRead(session.accessToken, notification.id),
      );
    } catch (error) {
      reportError(error);
    }
  };

  const handleMarkAllNotificationsRead = async () => {
    if (session === undefined) return;
    try {
      await markAllWorkspaceNotificationsRead(session.accessToken);
      const readAt = new Date().toISOString();
      setWorkspace((current) => ({
        ...current,
        notifications: current.notifications.map((item) => ({
          ...item,
          readAt: item.readAt ?? readAt,
        })),
      }));
    } catch (error) {
      reportError(error);
    }
  };

  const handleNotificationPreferences = async (preferences: NotificationPreferences) => {
    if (session === undefined) return;
    try {
      if (
        workspacePlatform.kind === "web"
        && preferences.desktopEnabled
        && !workspace.notificationPreferences.desktopEnabled
      ) {
        const allowed = await workspacePlatform.requestNotificationPermission();
        if (!allowed) throw new Error("Браузер не разрешил системные уведомления.");
      }
      const saved = await updateWorkspaceNotificationPreferences(
        session.accessToken,
        preferences,
      );
      setWorkspace((current) => ({ ...current, notificationPreferences: saved }));
    } catch (error) {
      reportError(error);
    }
  };

  const openNotification = (notification: WorkspaceNotification) => {
    void handleMarkNotificationRead(notification);
    if (notification.section === "home" && notification.kind === "approval" && notification.entityId) {
      setMemoFocus({ userId: workspace.currentUser.id, id: notification.entityId }); return;
    }
    if (notification.section === "feed" && notification.entityId) { void openFeedPost(notification.entityId); return; }
    if (notification.kind === "leadership_suggestion" && session && !isSaasBuild()) {
      setSuggestionFocus({ userId: session.user.id, id: notification.entityId ?? undefined });
      return;
    }
    if (notification.kind === "support") {
      setSupportFocusRequestId(notification.entityId ?? undefined);
      setSupportOpen(true);
      return;
    }
    const section = notification.section;
    if (section === "notifications") {
      setActiveSection("notifications");
      return;
    }
    setFocusTarget((current) => ({
      section,
      entityId: notification.entityId ?? undefined,
      revision: (current?.revision ?? 0) + 1,
    }));
    setActiveSection(section);
  };

  useEffect(() => {
    return workspacePlatform.onNotificationOpen((payload) => {
      const notification = workspace.notifications.find((item) => item.id === payload.id);
      if (session === undefined || notification === undefined) return;
      if (notification.section === "home" && notification.kind === "approval" && notification.entityId) {
        if (!notification.readAt) void markWorkspaceNotificationRead(session.accessToken, notification.id).then(mergeNotification).catch(reportError);
        setMemoFocus({ userId: session.user.id, id: notification.entityId }); return;
      }
      if (!notification.readAt) {
        void markWorkspaceNotificationRead(session.accessToken, notification.id)
          .then(mergeNotification)
          .catch(reportError);
      }
      if (notification.section === "feed" && notification.entityId) {
        void openFeedPost(notification.entityId);
        return;
      }
      if (notification.kind === "leadership_suggestion" && !isSaasBuild()) {
        setSuggestionFocus({ userId: session.user.id, id: notification.entityId ?? undefined });
        return;
      }
      if (notification.kind === "support") {
        setSupportFocusRequestId(notification.entityId ?? undefined);
        setSupportOpen(true);
        return;
      }
      const section = notification.section;
      if (section === "notifications") {
        setActiveSection("notifications");
        return;
      }
      setFocusTarget((current) => ({
        section,
        entityId: notification.entityId ?? undefined,
        revision: (current?.revision ?? 0) + 1,
      }));
      setActiveSection(section);
    });
  }, [openFeedPost, reportError, session, setActiveSection, workspace.notifications]);

  const preloadToken = session?.accessToken;
  const preloadUserId = session?.user.id;
  const preloadAllowedKeys = workspace.moduleAccess
    .filter((item) => item.permissions.view === true)
    .map((item) => item.moduleKey).sort().join("|");
  useEffect(() => {
    if (!preloadToken || workspace.currentUser.id !== preloadUserId) return;
    const allowed = new Set(preloadAllowedKeys.split("|"));
    if (!isSaasBuild() && ["admin", "superadmin"].includes(workspace.currentUser.role)) allowed.add("telegram_access");
    let cancelled = false;
    const artworkStops = new Set<() => void>();
    const stopPreloading = preloadWorkspaceModules(allowed, () => prepareEmployeeProfile(preloadToken, preloadUserId).then((stop) => {
      if (cancelled) stop(); else artworkStops.add(stop);
    }));
    const assistantTimer = allowed.has("assistant")
      ? window.setTimeout(() => prewarmAssistantMessages(preloadToken), 700)
      : undefined;
    return () => {
      stopPreloading();
      cancelled = true;
      artworkStops.forEach((stop) => stop());
      clearProfilePreload();
      if (assistantTimer !== undefined) window.clearTimeout(assistantTimer);
      clearAssistantPreload();
    };
  }, [preloadToken, preloadUserId, workspace.currentUser.id,
      workspace.currentUser.role, preloadAllowedKeys]);

  if (session === undefined) {
    return (
      <WorkspaceFluentProvider>
        <LoginView
          busy={authBusy || sessionRestoring}
          error={authError}
          restoring={sessionRestoring}
          onLogin={handleLogin}
          onAcceptInvitation={handleAcceptInvitation}
          onCompletePasswordReset={handleCompletePasswordReset}
          onRetryConnection={supportsDualApiOrigins() ? () => {
            setAuthError(undefined);
            setSessionRestoring(true);
            setRestoreAttempt((current) => current + 1);
          } : undefined}
        />
      </WorkspaceFluentProvider>
    );
  }

  if (workspacePlatform.kind === "electron" && requiresDesktopUpdate(updatePolicy, workspacePlatform.version)) {
    return <WorkspaceFluentProvider userId={session.user.id}>
      <DesktopUpdateGate
        requiredVersion={updatePolicy!.minimumVersion!}
        currentVersion={workspacePlatform.version}
        status={updateStatus}
        title={updatePolicy?.release?.title}
        notes={updatePolicy?.release?.notes}
        onRetry={() => void workspacePlatform.checkForDesktopUpdates?.().then(setUpdateStatus).catch((error: unknown) => {
          setUpdateStatus({ phase: "error", message: error instanceof Error ? error.message : "Не удалось проверить обновление" });
        })}
        onInstall={() => {
          try { localStorage.setItem(`yuksalish:resume-section:${session.user.id}`, activeSection); }
          catch { /* local storage can be disabled */ }
          void workspacePlatform.installDesktopUpdate?.().catch((error: unknown) => {
            setUpdateStatus({ phase: "error", message: error instanceof Error ? error.message : "Не удалось установить обновление" });
          });
        }}
      />
    </WorkspaceFluentProvider>;
  }

  const modulePermissions = Object.fromEntries(workspace.moduleAccess.map((item) => [item.moduleKey, item.permissions]));
  const canUseAssistant = modulePermissions.assistant?.view === true;
  const isAdmin = session.user.role === "admin" || session.user.role === "superadmin";
  const canView = (key: NavigationKey) => key === "notifications" || key === "settings"
    || (key !== "telegram_access" || isAdmin) && modulePermissions[key]?.view !== false;
  const prepareAssistantAction = async (draft: AssistantActionDraft) => {
    const target = {
      task: "tasks", project: "project_hub", trip: "trip_approvals",
      absence: "absences", feed: "feed", message: "messenger",
    } as const;
    const section = target[draft.kind];
    const requiredAction = draft.kind === "message" ? "edit" : "create";
    if (!draft.ready || modulePermissions[section]?.view !== true || modulePermissions[section]?.[requiredAction] !== true) {
      throw new Error("Недостаточно прав для подготовки формы в этом разделе.");
    }
    const resolvedDraft = resolveAssistantForm(draft, workspace.people, workspace.currentUser.id);
    let entityId: string | undefined;
    let recipientId: string | undefined;
    if (draft.kind === "message") {
      const tokens = (draft.fields.recipient ?? "").toLocaleLowerCase("ru-RU")
        .split(/[^\p{L}]+/u).filter((word) => word && !["ака", "aka"].includes(word));
      const matches = workspace.people.filter((person) => {
        const nameWords = person.name.toLocaleLowerCase("ru-RU").split(/[^\p{L}]+/u);
        return tokens.length > 0 && tokens.every((word) => nameWords.some((part) =>
          word.length === 1 ? part.startsWith(word) : part === word));
      });
      if (matches.length !== 1) {
        throw new Error("Не удалось однозначно определить получателя. Уточните имя и фамилию в чате с ассистентом.");
      }
      const recipient = matches[0]!;
      if (recipient.id === workspace.currentUser.id) {
        throw new Error("Укажите другого сотрудника: сообщение самому себе подготовить нельзя.");
      }
      recipientId = recipient.id;
      const existing = workspace.chats.find((chat) => chat.kind === "direct"
        && chat.members.some((member) => member.userId === recipient.id)
        && chat.members.some((member) => member.userId === workspace.currentUser.id));
      if (existing && !existing.permissions.sendMessages) {
        throw new Error("В этот чат нельзя отправлять сообщения.");
      }
      if (!existing && modulePermissions.messenger?.create !== true) {
        throw new Error("Нет права создавать новый чат с этим сотрудником.");
      }
      entityId = existing?.id;
    }
    setAssistantRecipientId(recipientId);
    setPreparedAction(resolvedDraft);
    setFocusTarget((current) => ({
      section, entityId, revision: (current?.revision ?? 0) + 1,
    }));
    setActiveSection(section);
  };
  const openAssistantReference = (reference: AssistantReference) => {
    setPreparedAction(undefined);
    if (reference.section !== "notifications" && modulePermissions[reference.section]?.view !== true) {
      reportError(new Error("Доступ к этой записи больше не разрешён."));
      return;
    }
    if (reference.section === "notifications") {
      if (reference.entityId) {
        const notificationId = reference.entityId;
        setFocusNotification((current) => ({
          id: notificationId, revision: (current?.revision ?? 0) + 1,
        }));
      }
      setActiveSection("notifications");
      return;
    }
    const section = reference.section;
    const navigate = () => {
      setFocusTarget((current) => ({
        section,
        entityId: reference.entityId ?? undefined,
        revision: (current?.revision ?? 0) + 1,
      }));
      setActiveSection(section);
    };
    if (section === "ai_referent") {
      navigate();
    } else {
      void refreshWorkspace(session.accessToken).then(navigate).catch(reportError);
    }
  };
  const badgeBySection: Partial<Record<NavigationKey, number>> = {
    messenger: workspace.chats.reduce((total, chat) => total + chat.unread, 0),
    tasks: workspace.tasks.filter((task) => !["completed", "cancelled"].includes(task.status)).length,
    payment_requests: workspace.requests.filter((request) => approvalRequestNeedsAction(request, workspace.currentUser.id)).length,
    notifications: workspace.notifications.filter((item) => !item.readAt).length,
  };
  const chairmanHome = chairmanHasTeamHome(workspace.currentUser, workspace.moduleAccess);
  const hiddenNavigationKeys = chairmanHome
    ? (workspace.personalPreferences.hiddenNavigationKeys ?? []).filter((key) => key !== "team_overview")
    : workspace.personalPreferences.hiddenNavigationKeys ?? [];
  const workspaceNavigationLabels = isSaasBuild()
    ? { ...navigationLabels, incoming_letters: "Документооборот" }
    : navigationLabels;
  const navigationOrder = arrangeNavigation(workspace.personalPreferences.navigationOrder);
  const orderedNavItems = visibleNavigation(navigationOrder, hiddenNavigationKeys, canView)
    .filter((key) => key !== "project_funding" && key !== "notifications" && (!chairmanHome || key !== "home"))
    .map((key) => ({ ...navItems.find((item) => item.key === key)!, label: workspaceNavigationLabels[key] }));
  if (chairmanHome) {
    const teamHomeIndex = orderedNavItems.findIndex((item) => item.key === "team_overview");
    if (teamHomeIndex > 0) orderedNavItems.unshift(...orderedNavItems.splice(teamHomeIndex, 1));
  }
  const sidebarItems = groupAiNavigation(orderedNavItems);
  const sidebarHeadings = navigationHeadings(sidebarItems.map((item) => item.key));
  const aiModuleGroup = sidebarItems.find((item) => item.key === "ai_modules");
  const aiModuleExpansionHeight = aiModuleGroup?.key === "ai_modules" ? aiModuleGroup.modules.length * 38 + 2 : 0;
  const activeSectionDenied = activeSection !== "notifications" &&
    !canView(activeSection);
  const fallbackSection = orderedNavItems.find((item) => item.key !== "settings")?.key ?? "notifications";
  const displayedSection = activeSectionDenied && fallbackSection !== "settings" ? fallbackSection : activeSection;
  const openPersonalHomeTarget = (target: HomeTarget) => {
    if (!canView(target.section) || target.section === "settings") return;
    if (target.section === "feed" && target.entityId) { void openFeedPost(target.entityId); return; }
    setActiveSection(target.section);
    if (target.section !== "notifications") {
      setFocusTarget({ section: target.section, entityId: target.entityId,
        incomingReferent: target.incomingReferent, revision: Date.now() });
    }
  };
  const renderEmbeddedChat = (
    chatId: string,
    contextLabel: "задачи" | "проекта" | "поездки" | "гранта",
  ) => <EmbeddedConversation
    canUseAssistant={canUseAssistant}
    chatId={chatId}
    contextLabel={contextLabel}
    token={session.accessToken}
    chats={displayChats}
    personalPreferences={workspace.personalPreferences}
    messages={workspace.messages}
    messageHistoryPaged={workspace.messageHistoryPaged}
    messageHistoryRevision={workspace.messageHistoryRevision}
    onHistoryMediaChange={handleHistoryMediaChange}
    tasks={workspace.tasks}
    attachments={workspace.attachments}
    people={displayPeople}
    onSendMessage={handleSendMessage}
    onForwardContent={handleForwardContent}
    onOpenFeedPost={openFeedPost}
    onSendVoiceMessage={handleSendVoiceMessage}
    onReactMessage={handleMessageReaction}
    onPinMessage={handleMessagePin}
    currentUserId={workspace.currentUser.id}
    currentUserRole={workspace.currentUser.role}
    chatActions={chatActions}
    onEditMessage={async (message, body, mentionUserIds, entities) => {
      await messengerMutation((token) => editWorkspaceMessage(token, message, body, mentionUserIds, entities));
    }}
    onDeleteMessage={async (message) => {
      await messengerMutation((token) => deleteWorkspaceMessage(token, message));
    }}
    onCreateTaskFromMessage={handleCreateTaskFromMessage}
    onRequestTaskDeadline={handleRequestTaskDeadline}
    onDecideTaskDeadline={handleDecideTaskDeadline}
    onDownloadAttachment={handleDownloadAttachment}
    onLoadAttachment={handleLoadAttachment}
    onMarkRead={handleMarkChatRead}
    onOpenPersonProfile={setProfileUserId}
  />;

  const messengerProps: MessengerViewProps = {
    canUseAssistant,
    assistantDraft: canUseAssistant && preparedAction?.kind === "message" ? preparedAction : undefined,
    assistantRecipientId: canUseAssistant && preparedAction?.kind === "message" ? assistantRecipientId : undefined,
    token: session.accessToken, chats: displayChats, personalPreferences: workspace.personalPreferences,
    onPersonalChat: (chatId, action) => personalMutation((token) => changePersonalChat(token, chatId, action)),
    onPinnedOrder: (order) => personalMutation((token) => reorderPinnedChats(token, order, workspace.personalPreferences.revision)),
    messages: workspace.messages, tasks: workspace.tasks, attachments: workspace.attachments,
    messageHistoryPaged: workspace.messageHistoryPaged, messageHistoryRevision: workspace.messageHistoryRevision,
    onHistoryMediaChange: handleHistoryMediaChange,
    people: displayPeople, departments: workspace.departments, currentUserId: workspace.currentUser.id,
    currentUserRole: workspace.currentUser.role, chatActions,
    onSendMessage: handleSendMessage, onForwardContent: handleForwardContent, onOpenFeedPost: openFeedPost,
    onSendVoiceMessage: handleSendVoiceMessage, onReactMessage: handleMessageReaction, onPinMessage: handleMessagePin,
    onEditMessage: async (message, body, mentionUserIds, entities) => { await messengerMutation((token) => editWorkspaceMessage(token, message, body, mentionUserIds, entities)); },
    onDeleteMessage: async (message) => { await messengerMutation((token) => deleteWorkspaceMessage(token, message)); },
    onCreateTaskFromMessage: handleCreateTaskFromMessage,
    onRequestTaskDeadline: handleRequestTaskDeadline, onDecideTaskDeadline: handleDecideTaskDeadline,
    onCreateCalendarEventFromChat: (chat) => {
      setCalendarChatDraft({ key: `${chat.id}:${Date.now()}`, title: `Встреча: ${chat.title}`, attendeeIds: chat.members.map((member) => member.userId) });
      setActiveSection("calendar");
    },
    onDownloadAttachment: handleDownloadAttachment, onLoadAttachment: handleLoadAttachment,
    onMarkRead: handleMarkChatRead,
    onOpenContext: (contextType, contextId) => {
      const section = contextType === "task" ? "tasks" : contextType === "project" ? "projects" : contextType === "project_hub" ? "project_hub" : contextType === "grant" ? "grants" : "trip_approvals";
      setFocusTarget((current) => ({ section, entityId: contextId, revision: (current?.revision ?? 0) + 1 }));
      setActiveSection(section);
    },
    onOpenPersonProfile: setProfileUserId,
    focusChatId: focusTarget?.section === "messenger" ? focusTarget.entityId : undefined,
    focusMessageId: focusTarget?.section === "messenger" ? focusTarget.messageId : undefined,
    focusRevision: focusTarget?.section === "messenger" ? focusTarget.revision : undefined,
  };
  return (
    <WorkspaceFluentProvider userId={session.user.id}>
      <UndoActionsProvider key={workspace.currentUser.id}>
      <WorkspacePeopleProvider people={displayPeople}>
      <EmployeeProfileProvider onOpenProfile={setProfileUserId} onPrepareProfile={(userId) => {
        void prepareEmployeeProfile(session.accessToken, userId).catch(() => undefined);
      }}>
      <a className="skip-to-content" href="#workspace-content">Перейти к содержимому</a>
      <div className={`app-shell ${railCollapsed ? "rail-collapsed" : ""}${browserCompact ? " browser-compact" : ""}${embeddedWorkspace ? " embedded-workspace" : ""}`}>
        {!embeddedWorkspace && <BrowserNavigation compact={browserCompact} open={browserMenuOpen} returnFocusRef={browserMenuTrigger} onOpenChange={(open) => { if (open) setBrowserMenuOpen(true); else closeBrowserMenu(); }}>
        <aside className="app-rail sidebar-palette" data-sidebar-theme={sidebarTheme} aria-label="Основная навигация">
          <div className="workspace-logo" aria-label={isSaasBuild() ? runtimeState.runtime?.branding.companyName : "Yuksalish Workspace"}>
            <button type="button" className="rail-toggle" disabled={!browserCompact && navigationEditing} aria-label={browserCompact ? "Закрыть меню" : railCollapsed ? "Развернуть меню" : "Свернуть меню"} aria-expanded={browserCompact ? browserMenuOpen : !railCollapsed} onClick={() => browserCompact ? closeBrowserMenu() : setRailPreference(!railCollapsed)}><Navigation24Regular /></button>
            <button type="button" className="rail-home" aria-label="Перейти на Главную" title="Главная"
              aria-current={displayedSection === "home" ? "page" : undefined} disabled={navigationEditing || !canView("home")}
              onClick={() => { closeBrowserMenu(); setPreparedAction(undefined); setFocusTarget(undefined); setFocusNotification(undefined); setActiveSection("home"); }}>
              <CompanyLogo tone={sidebarTheme === "white" ? "color" : "white"} className="rail-brand" />
            </button>
          </div>
          <div className="rail-customize">
            <span>Меню</span>
            <button type="button" form={navigationEditing ? "navigation-editor-form" : undefined}
              aria-label={navigationEditing ? "Сохранить порядок меню" : "Изменить порядок меню"}
              title={navigationEditing ? "Сохранить порядок меню" : "Изменить порядок меню"} aria-expanded={navigationEditing}
              onClick={(event) => {
                if (navigationEditing) {
                  event.currentTarget.form?.requestSubmit();
                  return;
                }
                if (!browserCompact) setRailPreference(false);
                setNavigationEditing(true);
              }}><Edit16Regular /></button>
          </div>
          {navigationEditing ? <NavigationEditor key={workspace.currentUser.id}
            order={navigationOrder} revision={workspace.personalPreferences.revision} labels={workspaceNavigationLabels}
            hiddenKeys={["projects", "project_funding", ...(chairmanHome ? (["home"] as const) : []), ...hiddenNavigationKeys, ...navItems.filter((item) => !canView(item.key)).map((item) => item.key)]}
            icons={Object.fromEntries(navItems.map((item) => [item.key, item.icon]))}
            badges={badgeBySection}
            onClose={() => setNavigationEditing(false)}
            onSave={(order, revision) => personalMutation((token) => reorderNavigation(token, order, revision))}
          /> : <AdaptiveNavigation scrollable={browserCompact} headings={sidebarHeadings} sidebarTheme={sidebarTheme} items={sidebarItems} activeKey={aiModuleGroup?.key === "ai_modules" && aiModuleGroup.modules.some(item => item.key === displayedSection) ? "ai_modules" : displayedSection} expandedItem={aiModulesOpen && !railCollapsed ? { key: "ai_modules", height: aiModuleExpansionHeight } : undefined} renderItem={(item, inOverflow) => {
              if (item.key === "ai_modules") return <div key={item.key} className="rail-slot" data-navigation-key={item.key}>
                <AiModulesNavigation sidebarTheme={sidebarTheme} modules={item.modules} activeKey={displayedSection} inOverflow={inOverflow} inline={!railCollapsed} open={aiModulesOpen} onOpenChange={setAiModulesOpen}
                  onSelect={(key) => { if (key === "settings") return; closeBrowserMenu(); setPreparedAction(undefined); setFocusTarget(undefined); setActiveSection(key); }} />
              </div>;
              const badge = badgeBySection[item.key];
              return (
                <div key={item.key} className="rail-slot" data-navigation-key={item.key}><button
                  className={`rail-action ${displayedSection === item.key ? "active" : ""}`}
                  type="button"
                  aria-label={item.label}
                  title={railCollapsed && !inOverflow ? item.label : undefined}
                  aria-current={displayedSection === item.key ? "page" : undefined}
                  onClick={() => {
                    closeBrowserMenu();
                    if (item.key === "settings") { setAccountOpen(true); return; }
                    if (item.key === "team_overview" && efficiency === undefined && !efficiencyLoading) void handleLoadEfficiency();
                    setPreparedAction(undefined);
                    setFocusTarget(undefined);
                    setFocusNotification(undefined);
                    setActiveSection(item.key);
                  }}
                >
                  <span className="rail-icon">{item.icon}</span>
                  <span className="rail-label">{item.label}</span>
                  {badge ? <span className="rail-badge">{badge > 99 ? "99+" : badge}</span> : null}
                </button></div>
              );
            }} />}
          <div className="rail-bottom">
            <button className="rail-profile" type="button" aria-label={interfaceMessage("Открыть профиль: {0}", [displayCurrentUser.name])} aria-haspopup="dialog" onClick={() => { closeBrowserMenu(); setProfileUserId(workspace.currentUser.id); }}>
              <ProfileAvatar person={displayCurrentUser} token={session.accessToken} size={32} />
              <span>{displayCurrentUser.name}</span>
            </button>
          </div>
        </aside>
        </BrowserNavigation>}

        <div className={`app-stage ${backgroundError || readOnly ? "has-feedback" : ""}`}>
          {!embeddedWorkspace && <header className="global-bar workspace-topbar">
            {browserCompact ? <button ref={browserMenuTrigger} type="button" className="browser-menu-trigger" aria-label="Открыть меню" aria-controls={browserMenuOpen ? "browser-navigation" : undefined} aria-haspopup="dialog" aria-expanded={browserMenuOpen} onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setBrowserMenuOpen(true); }}><Navigation24Regular /></button> : null}
            <SectionJump items={orderedNavItems} commands={[
              ...(canView("tasks") ? workspace.tasks.map(task => ({ id: `task:${task.id}`, label: task.title, context: interfaceMessage("Задача · {0}", [task.project]), icon: <TaskListSquareLtr24Regular />, onSelect: () => { setPreparedAction(undefined); setFocusTarget(current => ({ section: "tasks", entityId: task.id, revision: (current?.revision ?? 0) + 1 })); setActiveSection("tasks"); } })) : []),
              ...(canView("messenger") ? displayChats.map(chat => ({ id: `chat:${chat.id}`, label: chat.title, context: "Рабочий чат", icon: <Chat24Regular />, onSelect: () => { setPreparedAction(undefined); setFocusTarget(current => ({ section: "messenger", entityId: chat.id, revision: (current?.revision ?? 0) + 1 })); setActiveSection("messenger"); } })) : []),
            ]} onNavigate={(key) => {
              if (key === "settings") { setAccountOpen(true); return; }
              if (key === "team_overview" && efficiency === undefined && !efficiencyLoading) void handleLoadEfficiency();
              setPreparedAction(undefined);
              setFocusNotification(undefined);
              setFocusTarget(undefined); setActiveSection(key);
            }} />
            <div className="workspace-top-context">
              <div className="workspace-workday-status">
                <ConnectionIndicator detail={connectionDetail} error={Boolean(backgroundError)} updateAvailable={webUpdateAvailable} onSwitchNetwork={supportsDualApiOrigins() ? handleSwitchNetwork : undefined} switchingNetwork={switchingNetwork} />
                <TopbarInsights token={session.accessToken} />
              </div>
              <NotificationBell unreadCount={badgeBySection.notifications ?? 0} active={activeSection === "notifications"}
                onOpen={() => { setPreparedAction(undefined); setFocusNotification(undefined); setFocusTarget(undefined); setActiveSection("notifications"); }} />
              <ColorThemeToggle userId={session.user.id} />
              {canUseAssistant && <YuksalishAssistant key={session.user.id} token={session.accessToken}
                onOpenReference={openAssistantReference} onPrepareAction={prepareAssistantAction} />}
              <div className="workspace-workday-person">
                <WorkdayControl token={session.accessToken} />
                <WorkspaceIdentity person={displayCurrentUser} token={session.accessToken} adminModeEnabled={workspace.currentUser.adminModeEnabled}
                  ownerConsoleUrl={!isSaasBuild() && isAdmin ? workspace.ownerConsoleUrl : undefined}
                  onLeadershipSuggestions={!isSaasBuild() ? () => setSuggestionFocus({ userId: session.user.id }) : undefined}
                  onProfile={() => setProfileUserId(workspace.currentUser.id)} onSupport={() => { setSupportFocusRequestId(undefined); setSupportOpen(true); }} supportMode={supportRegistry?.mode ?? (isAdmin ? "inbox" : "support")} supportIndicator={supportRegistry?.indicator} supportUnreadCount={supportRegistry?.unreadResponseCount} onSettings={() => setAccountOpen(true)} onLogout={() => void handleLogout()} />
              </div></div>
          </header>}
          {embeddedSection === "assistant" && canUseAssistant && <YuksalishAssistant
            key={session.user.id} token={session.accessToken} initialOpen
            onOpenReference={openAssistantReference} onPrepareAction={prepareAssistantAction} />}

          <DossierReminderPrompt key={`dossier:${session.user.id}:${activeApiOrigin}`} token={session.accessToken}
            userId={session.user.id} people={displayPeople}
            paused={embeddedWorkspace || accountOpen || Boolean(profileUserId) || supportOpen || Boolean(previewAttachment) || Boolean(forwardPhoto) || switchingNetwork} />
          <HisobotDraftPrompt key={`hisobot:${workspace.currentUser.id}:${activeApiOrigin}`} token={session.accessToken}
            userId={workspace.currentUser.id} notifications={workspace.notifications}
            enabled={modulePermissions.ai_hisobot?.view === true}
            editingReport={displayedSection === "ai_hisobot"}
            paused={embeddedWorkspace || accountOpen || Boolean(profileUserId) || supportOpen || Boolean(previewAttachment) || Boolean(forwardPhoto) || monthlyWindow.open || Boolean(teamDecision) || switchingNetwork}
            onEdit={(draft) => {
              setHisobotIncoming({ userId: workspace.currentUser.id, draft });
              setFocusTarget(undefined); setFocusNotification(undefined); setActiveSection("ai_hisobot");
            }} />
          {canView("ai_monthly_reports") && <>
            <MonthlyReportPrompts key={`monthly-prompt:${session.user.id}`} resource={monthlyReports} token={session.accessToken} userId={session.user.id}
              paused={embeddedWorkspace || displayedSection === "ai_monthly_reports" || monthlyWindow.open || accountOpen || Boolean(profileUserId) || supportOpen || Boolean(teamDecision) || switchingNetwork}
              onOpen={monthlyWindow.show} />
            <MonthlyReportsView key={`monthly-window:${session.user.id}`} token={session.accessToken} resource={monthlyReports}
              open={monthlyWindow.open} onClose={monthlyWindow.hide} onAfterClose={monthlyWindow.afterClose} />
          </>}

          {backgroundError || readOnly ? <div className="workspace-feedback-stack">
          <WorkspaceSubscriptionNotice />
          {backgroundError ? <WorkspaceNotice tone="warning" className="workspace-feedback" role="alert" actions={<><Button size="small" onClick={() => void refreshWorkspace(session.accessToken).catch(reportError)}>Обновить данные</Button><Button size="small" appearance="subtle" aria-label="Закрыть сообщение об ошибке" icon={<Dismiss16Regular />} onClick={() => setBackgroundError("")} /></>}>
            <span>{backgroundError}</span>
          </WorkspaceNotice> : null}
          </div> : null}

          <WorkspaceSectionContent authorityKey={JSON.stringify([session.user.id, session.user.role, workspace.moduleAccess])} section={displayedSection}>
            <RecoveryBoundary key={`${session.user.id}:${displayedSection}`} onHome={() => setActiveSection(chairmanHome ? "team_overview" : "home")}>
            {displayedSection === "home" ? <>
              {embeddedSection === "home" && <div className="embedded-workday-control"><WorkdayControl token={session.accessToken} /></div>}
              <ChairmanMemoLauncher token={session.accessToken} userId={session.user.id} compact onOpen={() => setMemoFocus({ userId: session.user.id })} />
              <PersonalHomeView
              key={session.user.id}
              token={session.accessToken}
              workspace={workspace}
              canView={canView}
              zoomMeetings={zoomRegistry?.meetings}
              zoomError={zoomError}
              zoomLoading={canView("zoom_meetings") && !zoomRegistry && !zoomError}
              onOpenNotification={openNotification}
              onRefresh={async () => {
                await refreshWorkspace(session.accessToken);
                if (canView("zoom_meetings")) await refreshZoom();
              }}
              onOpen={openPersonalHomeTarget}
            /></> : null}
            {displayedSection === "notifications" ? (
              <NotificationCenter
                key={focusNotification?.revision}
                focusNotification={focusNotification}
                notifications={workspace.notifications}
                preferences={workspace.notificationPreferences}
                onOpen={openNotification}
                onMarkRead={handleMarkNotificationRead}
                onMarkAllRead={handleMarkAllNotificationsRead}
                onDelete={async (notification) => {
                  await deleteWorkspaceNotification(session.accessToken, notification.id);
                  setWorkspace(current => ({ ...current, notifications: current.notifications.filter(item => item.id !== notification.id) }));
                }}
                onUpdatePreferences={handleNotificationPreferences}
                onTestSystemNotification={embeddedWorkspace ? undefined : async () => {
                  if (workspacePlatform.kind === "web" && !window.isSecureContext) {
                    throw new Error("Системные уведомления требуют защищённого подключения HTTPS.");
                  }
                  const allowed = await workspacePlatform.requestNotificationPermission();
                  if (!allowed) throw new Error("Разрешите уведомления для этого сайта в браузере и Windows.");
                  const shown = await workspacePlatform.showNotification({
                    id: `workspace-test-${Date.now()}`,
                    title: workspaceDisplayName(),
                    body: translateText("Проверка системных уведомлений", workspace.personalPreferences.locale),
                    section: "notifications",
                    testOnly: true,
                  });
                  if (!shown) throw new Error("Клиент не смог передать уведомление Windows. Проверьте разрешения и настройки уведомлений.");
                  setWorkspace((current) => ({ ...current, notifications: [...current.notifications] }));
                }}
                absenceRequests={workspace.absenceRequests}
                onAbsenceAction={async (absenceRequest, action) => {
                  await handleAbsenceAction(absenceRequest, action);
                }}
              />
            ) : null}
            {displayedSection === "zoom_meetings" ? (
              <ZoomView
                key={focusTarget?.revision}
                token={session.accessToken}
                people={displayPeople}
                departments={workspace.departments}
                currentUserId={workspace.currentUser.id}
                registry={zoomRegistry}
                loading={zoomLoading}
                error={zoomError}
                onRefresh={() => void refreshZoom()}
                focusMeetingId={focusTarget?.section === "zoom_meetings" ? focusTarget.entityId : undefined}
              />
            ) : null}
            {displayedSection === "messenger" ? (
              <div className="messenger-page-slot" ref={setMessengerPageSlot} />
            ) : null}
            {(displayedSection === "tasks" || teamDecision?.section === "tasks" && canView("tasks")) ? (
              <WorkingUserIdsContext.Provider value={workspace.workingUserIds ?? []}>
              <TeamDecisionFrame active={teamDecision?.section === "tasks"} onClose={closeTeamDecision} onRetry={refreshTeamDecision} available={workspace.tasks.some((item) => item.id === teamDecision?.entityId)}>
              <TasksView
                canCreate={modulePermissions.tasks?.create ?? false}
                canViewIncomingLetters={canView("incoming_letters")}
                dialogOnly={teamDecision?.section === "tasks"}
                onDialogClose={teamDecision?.section === "tasks" ? closeTeamDecision : undefined}
                key={teamDecision?.section === "tasks" ? teamDecision.entityId : focusTarget?.revision}
                token={session.accessToken}
                assistantDraft={canUseAssistant && preparedAction?.kind === "task" ? preparedAction : undefined}
                tasks={workspace.tasks}
                attachments={workspace.attachments}
                people={displayPeople}
                departments={workspace.departments}
                currentUserId={workspace.currentUser.id}
                efficiency={displayEfficiency}
                efficiencyLoading={efficiencyLoading}
                efficiencyError={efficiencyError}
                onLoadEfficiency={handleLoadEfficiency}
                onRefreshTasks={() => refreshWorkspace(session.accessToken)}
                onCreateTask={handleCreateTask}
                onCreateSubtask={handleCreateSubtask}
                onChangeStatus={handleTaskStatus}
                onUpdateTask={handleUpdateTask}
                onDeleteTask={handleDeleteTask}
                onSetParticipant={handleSetTaskParticipant}
                onRemoveParticipant={handleRemoveTaskParticipant}
                onAddChecklistItem={handleAddChecklistItem}
                onToggleChecklistItem={handleToggleChecklistItem}
                onDeleteChecklistItem={handleDeleteChecklistItem}
                onAddComment={handleAddTaskComment}
                onReactToComment={handleTaskCommentReaction}
                onSetDependency={handleSetTaskDependency}
                onRemoveDependency={handleRemoveTaskDependency}
                onSetCycle={handleSetTaskCycle}
                renderTaskChat={(task) => task.chatId
                  ? renderEmbeddedChat(task.chatId, "задачи")
                  : <div className="embedded-chat-unavailable">Для этой задачи чат недоступен.</div>}
                onReturnForRevision={handleReturnTaskForRevision}
                canReopenCompletedTasks={workspace.canReopenCompletedTasks === true}
                onReopenTask={(task, reason) => runTaskMutation((token) => reopenWorkspaceTask(token, task.id, reason))}
                onSubmitResult={handleSubmitTaskResult}
                onAcceptResult={handleAcceptTaskResult}
                onExtendDeadline={handleExtendTaskDeadline}
                onRequestDeadline={handleRequestTaskDeadline}
                onDecideDeadline={handleDecideTaskDeadline}
                onSetEfficiencyExclusion={handleTaskEfficiencyExclusion}
                onUploadAttachments={handleUploadTaskAttachments}
                onDeleteAttachment={handleDeleteTaskAttachment}
                onDownloadAttachment={handleDownloadAttachment}
                focusTaskId={teamDecision?.section === "tasks" ? teamDecision.entityId : focusTarget?.section === "tasks" ? focusTarget.entityId : undefined}
              /></TeamDecisionFrame>
              </WorkingUserIdsContext.Provider>
            ) : null}
            {displayedSection === "team_overview" ? (
              <section className="workspace-view tasks-view bp5-tasks dashboard-mode" aria-label="Обзор команды">
                <TeamDashboardView
                  memorandumAction={<ChairmanMemoLauncher token={session.accessToken} userId={session.user.id} onOpen={() => setMemoFocus({ userId: session.user.id })} />}
                  monthlyReportAction={canView("ai_monthly_reports") ? <MonthlyReportDashboard resource={monthlyReports} onOpen={monthlyWindow.show} /> : undefined}
                  token={session.accessToken}
                  decisionRevision={teamDecisionRevision}
                  onDecisionOpen={(target) => {
                    decisionReturnFocus.current = target;
                    if (decisionFocusFrame.current !== undefined) window.cancelAnimationFrame(decisionFocusFrame.current);
                  }}
                  tasks={workspace.tasks}
                  calendarEvents={workspace.calendarEvents}
                  onCalendarResponse={handleCalendarResponse}
                  onDecideDeadline={handleDecideTaskDeadline}
                  people={displayPeople}
                  currentUserId={workspace.currentUser.id}
                  efficiency={displayEfficiency}
                  efficiencyLoading={efficiencyLoading}
                  efficiencyError={efficiencyError}
                  onSelectTask={(taskId) => {
                    setTeamDecision({ section: "tasks", entityId: taskId });
                  }}
                  onSelectTaskProposal={(proposalId) => {
                    setTeamDecision({ section: "task_proposals", entityId: proposalId });
                  }}
                  onSelectGrant={chairmanHome && canView("grants") ? (grantId) => {
                    setTeamDecision({ section: "grants", entityId: grantId });
                  } : undefined}
                  paymentRequests={canView("payment_requests") && workspace.workflow ? workspace.requests : []}
                  onSelectTrip={canView("trip_approvals") && modulePermissions.trip_approvals?.approve ? (requestId) => {
                    setTeamDecision({ section: "trip_approvals", entityId: requestId });
                  } : undefined}
                  onSelectLeave={canView("leave_approvals") && modulePermissions.leave_approvals?.approve ? (requestId) => {
                    setTeamDecision({ section: "leave_approvals", entityId: requestId });
                  } : undefined}
                  onSelectSignatureLetter={canView("ai_referent") ? (letterId) => {
                    setTeamDecision({ section: "ai_referent", entityId: letterId });
                  } : undefined}
                  onSelectPaymentRequest={canView("payment_requests") && workspace.workflow ? (requestId) => {
                    setTeamDecision({ section: "payment_requests", entityId: requestId });
                  } : undefined}
                >
                  {chairmanHome ? <PersonalHomeView
                    variant="team-supplement"
                    token={session.accessToken}
                    workspace={workspace}
                    canView={canView}
                    zoomMeetings={zoomRegistry?.meetings}
                    zoomError={zoomError}
                    zoomLoading={canView("zoom_meetings") && !zoomRegistry && !zoomError}
                    onOpenNotification={openNotification}
                    onRefresh={async () => {
                      await refreshWorkspace(session.accessToken);
                      if (canView("zoom_meetings")) await refreshZoom();
                    }}
                    onOpen={openPersonalHomeTarget}
                  /> : null}
                </TeamDashboardView>
              </section>
            ) : null}
            {teamDecision?.section === "task_proposals" && canView("tasks") ? <TeamDecisionFrame active onClose={closeTeamDecision} onRetry={refreshTeamDecision}>
              <TaskProposals key={teamDecision.entityId} dialogOnly token={session.accessToken}
                currentUserId={workspace.currentUser.id} people={displayPeople} tasks={workspace.tasks}
                revision={teamDecisionRevision} focusId={teamDecision.entityId} onRefresh={refreshTeamDecision}
                onDialogClose={closeTeamDecision} onOpenTask={(id) => setTeamDecision({ section: "tasks", entityId: id })} />
            </TeamDecisionFrame> : null}
            {(displayedSection === "payment_requests" || teamDecision?.section === "payment_requests" && canView("payment_requests")) && workspace.workflow ? (
              <TeamDecisionFrame active={teamDecision?.section === "payment_requests"} onClose={closeTeamDecision} onRetry={refreshTeamDecision}>
              <ApprovalsView
                dialogOnly={teamDecision?.section === "payment_requests"}
                onDialogClose={teamDecision?.section === "payment_requests" ? closeTeamDecision : undefined}
                key={JSON.stringify([teamDecision?.section === "payment_requests" ? teamDecision.entityId : focusTarget?.section === "payment_requests" ? focusTarget.revision : null, workspace.currentUser.id])}
                token={session.accessToken}
                calendarEvents={workspace.calendarEvents}
                createContext={paymentCreateContext}
                onCreateContextConsumed={consumePaymentCreateContext}
                canManage={
                  ["admin", "superadmin"].includes(workspace.currentUser.role)
                  && (modulePermissions.payment_requests?.admin ?? true)
                }
                isSuperadmin={workspace.currentUser.role === "superadmin"}
                canCreateRequest={workspace.canCreatePaymentRequests}
                currentUserId={workspace.currentUser.id}
                people={displayPeople}
                departments={workspace.departments}
                positions={workspace.positions}
                requests={workspace.requests}
                archiveCounts={workspace.approvalArchiveCounts?.payments}
                attachments={workspace.attachments}
                workflow={workspace.workflow}
                onSaveWorkflow={handleSaveWorkflow}
                onPublishWorkflow={handlePublishWorkflow}
                onCreateRequest={handleCreateApproval}
                onAction={handleApprovalAction}
                onDeleteRequest={handleDeleteApproval}
                onReviseRequest={handleReviseApproval}
                onUploadAttachments={handleUploadApprovalAttachments}
                onDownloadAttachment={handleDownloadAttachment}
                onDeleteAttachment={(modulePermissions.payment_requests?.edit ?? true) ? handleDeleteApprovalAttachment : undefined}
                focusRequestId={teamDecision?.section === "payment_requests" ? teamDecision.entityId : focusTarget?.section === "payment_requests" ? focusTarget.entityId : undefined}
              /></TeamDecisionFrame>
            ) : null}
            {(displayedSection === "ai_referent" || teamDecision?.section === "ai_referent" && canView("ai_referent")) ? (
              <TeamDecisionFrame active={teamDecision?.section === "ai_referent"} onClose={closeTeamDecision} onRetry={refreshTeamDecision}>
              <AIReferentView
                dialogOnly={teamDecision?.section === "ai_referent"}
                onDialogClose={teamDecision?.section === "ai_referent" ? closeTeamDecision : undefined}
                key={teamDecision?.section === "ai_referent" ? teamDecision.entityId : session.user.id}
                preferOutgoing={session.user.jobTitle?.trim().toLowerCase() === chairmanPosition.toLowerCase() || modulePermissions.ai_referent?.approve === true}
                onPreviewAttachment={setPreviewAttachment}
                token={session.accessToken}
                people={displayPeople}
                canCreate={modulePermissions.ai_referent?.create ?? false}
                canAdmin={session.user.role === "admin" || session.user.role === "superadmin"}
                focusRequestId={teamDecision?.section === "ai_referent" ? teamDecision.entityId : focusTarget?.section === "ai_referent" && !focusTarget.incomingReferent ? focusTarget.entityId : undefined}
                focusIncomingId={focusTarget?.section === "ai_referent" && focusTarget.incomingReferent ? focusTarget.entityId : undefined}
                focusAttachmentId={!teamDecision && focusTarget?.section === "ai_referent" ? focusTarget.attachmentId : undefined}
                focusRevision={focusTarget?.section === "ai_referent" ? focusTarget.revision : undefined}
              /></TeamDecisionFrame>
            ) : null}
            {displayedSection === "incoming_letters" ? (
              <IncomingLettersView
                key={focusTarget?.revision}
                focusLetterId={focusTarget?.section === "incoming_letters" ? Number(focusTarget.entityId) : undefined}
                token={session.accessToken}
                people={displayPeople}
                departments={workspace.departments}
                currentUserId={workspace.currentUser.id}
                canEdit={modulePermissions.incoming_letters?.edit ?? false}
                canManageAccess={isAdmin && !readOnly}
                manualRegistry={isSaasBuild()}
                canRegister={isSaasBuild() && !readOnly && modulePermissions.incoming_letters?.create === true}
                onOpenTask={async (taskId) => {
                  await refreshWorkspace(session.accessToken);
                  setFocusTarget((current) => ({ section: "tasks", entityId: taskId, revision: (current?.revision ?? 0) + 1 }));
                  setActiveSection("tasks");
                }}
              />
            ) : null}
            {displayedSection === "ai_hisobot" ? (
              <AIHisobotView token={session.accessToken}
                incomingDraft={hisobotIncoming?.userId === workspace.currentUser.id ? hisobotIncoming.draft : undefined}
                onDraftHandled={() => setHisobotIncoming(undefined)} />
            ) : null}
            {displayedSection === "ai_monthly_reports" ? <ReportsSection key={session.user.id} token={session.accessToken} resource={monthlyReports}
              annualFocusRevision={focusTarget?.section === "ai_monthly_reports" && focusTarget.entityId === annualReport2026NotificationTarget
                ? focusTarget.revision : undefined} /> : null}
            {displayedSection === "telegram_access" && isAdmin ? (
              <TelegramAccessView token={session.accessToken} departments={workspace.departments} />
            ) : null}
            {displayedSection === "feed" ? (
              <FeedView
                canUseAssistant={canUseAssistant}
                key={focusTarget?.section === "feed" ? focusTarget.revision : undefined}
                assistantDraft={canUseAssistant && preparedAction?.kind === "feed" ? preparedAction : undefined}
                posts={workspace.feedPosts}
                focusPostId={focusTarget?.section === "feed" ? focusTarget.entityId : undefined}
                chats={displayChats}
                onForwardContent={canView("messenger") ? handleForwardContent : undefined}
                people={displayPeople}
                token={session.accessToken}
                currentUserId={workspace.currentUser.id}
                onCreate={handleCreateFeedPost}
                onComment={handleFeedComment}
                onReact={handleFeedReaction}
                onDeleteComment={handleFeedCommentDelete}
                onPin={handleFeedPin}
                onDelete={handleFeedDelete}
              />
            ) : null}
            {displayedSection === "projects" ? (
              <ProjectsView
                key={focusTarget?.section === "projects" ? focusTarget.revision : undefined}
                projects={workspace.projects}
                people={displayPeople}
                departments={workspace.departments}
                currentUser={displayCurrentUser}
                workflow={workspace.projectWorkflow ?? undefined}
                positions={workspace.positions}
                canManageWorkflow={["admin", "superadmin"].includes(workspace.currentUser.role) && (modulePermissions.projects?.admin ?? true)}
                onSaveWorkflow={(workflow) => handleSaveProcessWorkflow("projectWorkflow", workflow)}
                onPublishWorkflow={(workflow) => handlePublishProcessWorkflow("projectWorkflow", workflow)}
                onCreate={handleCreateProject}
                onUpdate={handleUpdateProject}
                onMove={handleMoveProject}
                onOpenChat={(chatId) => void handleOpenContextChat(chatId)}
                renderProjectChat={(project) => project.chatId
                  ? renderEmbeddedChat(project.chatId, "проекта")
                  : <div className="embedded-chat-unavailable">Для этого проекта чат недоступен.</div>}
                focusProjectId={focusTarget?.section === "projects" ? focusTarget.entityId : undefined}
              />
            ) : null}
            {displayedSection === "project_hub" || displayedSection === "project_funding" ? (
              <ProjectHubView
                key={`${displayedSection}:${focusTarget?.revision ?? 0}`}
                assistantDraft={canUseAssistant && preparedAction?.kind === "project" ? preparedAction : undefined}
                mode={displayedSection === "project_hub" ? "projects" : "funding"}
                token={session.accessToken}
                people={displayPeople}
                departments={workspace.departments}
                currentUserId={workspace.currentUser.id}
                canCreateProject={modulePermissions.project_hub?.create ?? false}
                canCreateRequest={modulePermissions.project_funding?.create ?? false}
                canViewFunding={modulePermissions.project_funding?.view ?? false}
                paymentRequests={linkedPaymentReferences}
                canCreatePaymentRequest={workspace.canCreatePaymentRequests}
                onOpenPaymentRequest={(requestId) => {
                  setFocusTarget((current) => ({ section: "payment_requests", entityId: requestId, revision: (current?.revision ?? 0) + 1 }));
                  setActiveSection("payment_requests");
                }}
                onCreatePaymentRequest={(projectId, workstreamId) => {
                  setPaymentCreateContext({ projectId, workstreamId });
                  setFocusTarget((current) => ({ section: "payment_requests", revision: (current?.revision ?? 0) + 1 }));
                  setActiveSection("payment_requests");
                }}
                onOpenChat={canView("messenger") ? (chatId) => void handleOpenContextChat(chatId) : undefined}
                focusId={focusTarget?.section === displayedSection ? focusTarget.entityId : undefined}
                onOpenCalendar={(eventId) => {
                  setFocusTarget((current) => ({ section: "calendar", entityId: eventId, revision: (current?.revision ?? 0) + 1 }));
                  setActiveSection("calendar");
                }}
              />
            ) : null}
            {displayedSection === "mail" ? <MailView
              key={workspace.currentUser.id}
              token={session.accessToken} currentUserId={workspace.currentUser.id}
              people={displayPeople} departments={workspace.departments} tasks={workspace.tasks}
              canCreate={modulePermissions.mail?.create ?? false}
              canEdit={modulePermissions.mail?.edit ?? false}
              canCreateTask={modulePermissions.tasks?.create ?? false}
              canUseSigned={modulePermissions.ai_referent?.view ?? false}
              onTaskCreated={(task) => {
                setWorkspace(current => ({ ...current, tasks: [task, ...current.tasks.filter(item => item.id !== task.id)] }));
                setFocusTarget(current => ({ section: "tasks", entityId: task.id, revision: (current?.revision ?? 0) + 1 }));
                setActiveSection("tasks");
              }}
            /> : null}
            {displayedSection === "reference" ? <ReferenceView
              token={session.accessToken}
              people={displayPeople}
              canCreate={modulePermissions.reference?.create ?? false}
              canEdit={modulePermissions.reference?.edit ?? false}
            /> : null}
            {(displayedSection === "grants" || teamDecision?.section === "grants" && canView("grants")) ? <TeamDecisionFrame active={teamDecision?.section === "grants"} onClose={closeTeamDecision} onRetry={refreshTeamDecision}>
              <GrantsView
                dialogOnly={teamDecision?.section === "grants"}
                onDialogClose={teamDecision?.section === "grants" ? closeTeamDecision : undefined}
              key={teamDecision?.section === "grants" ? teamDecision.entityId : focusTarget?.section === "grants" ? focusTarget.revision : undefined}
              token={session.accessToken} currentUser={workspace.currentUser} people={displayPeople}
              departments={workspace.departments} canCreate={modulePermissions.grants?.create ?? false}
              canAdmin={modulePermissions.grants?.admin === true && ["admin", "superadmin"].includes(workspace.currentUser.role)}
              focusId={teamDecision?.section === "grants" ? teamDecision.entityId : focusTarget?.section === "grants" ? focusTarget.entityId : undefined}
              onOpenChat={canView("messenger") ? (chatId) => void handleOpenContextChat(chatId) : undefined}
              renderGrantChat={canView("messenger") ? (grant) => renderEmbeddedChat(grant.chatId, "гранта") : undefined}
              onPreviewAttachment={setPreviewAttachment} onDownloadAttachment={handleSaveAttachment}
            /></TeamDecisionFrame> : null}
            {(displayedSection === "trip_approvals" || teamDecision?.section === "trip_approvals" && canView("trip_approvals")) ? (
              <TeamDecisionFrame active={teamDecision?.section === "trip_approvals"} onClose={closeTeamDecision} onRetry={refreshTeamDecision}>
              <TripApprovalsView
                dialogOnly={teamDecision?.section === "trip_approvals"}
                onDialogClose={teamDecision?.section === "trip_approvals" ? closeTeamDecision : undefined}
                key={JSON.stringify([teamDecision?.section === "trip_approvals" ? teamDecision.entityId : focusTarget?.revision, workspace.currentUser.id, workspace.currentUser.role, workspace.currentUser.positionId, workspace.currentUser.departmentId, workspace.currentUser.jobTitle, workspace.currentUser.adminModeEnabled, modulePermissions.trip_approvals])}
                token={session.accessToken}
                assistantDraft={canUseAssistant && preparedAction?.kind === "trip" ? preparedAction : undefined}
                requests={workspace.tripRequests}
                archiveCounts={workspace.approvalArchiveCounts?.trips}
                people={displayPeople}
                departments={workspace.departments}
                currentUser={displayCurrentUser}
                workflow={workspace.tripWorkflow ?? undefined}
                positions={workspace.positions}
                canManageWorkflow={["admin", "superadmin"].includes(workspace.currentUser.role) && (modulePermissions.trip_approvals?.admin ?? true)}
                onSaveWorkflow={(workflow) => handleSaveProcessWorkflow("tripWorkflow", workflow)}
                onPublishWorkflow={(workflow) => handlePublishProcessWorkflow("tripWorkflow", workflow)}
                onCreate={handleCreateTrip}
                onUpdate={handleUpdateTrip}
                onDelete={handleDeleteTrip}
                onAction={handleTripAction}
                onLoadBriefOffice={handleTripBriefOfficePreview}
                onDownloadDocument={handleTripDocument}
                onOpenChat={(chatId) => void handleOpenContextChat(chatId)}
                renderTripChat={(request) => request.chatId
                  ? renderEmbeddedChat(request.chatId, "поездки")
                  : <div className="embedded-chat-unavailable">Для этой поездки чат недоступен.</div>}
                focusRequestId={teamDecision?.section === "trip_approvals" ? teamDecision.entityId : focusTarget?.section === "trip_approvals" ? focusTarget.entityId : undefined}
              /></TeamDecisionFrame>
            ) : null}
            {displayedSection === "calendar" ? (
              <CalendarView
                key={`${focusTarget?.revision ?? 0}:${readOnly}`}
                token={session.accessToken}
                readOnly={readOnly}
                canLinkProjects={canView("project_hub")}
                canViewPaymentRequests={canView("payment_requests")}
                canInviteCalendarAudience={workspace.canInviteCalendarAudience === true}
                events={workspace.calendarEvents}
                createFromChat={readOnly ? undefined : calendarChatDraft}
                tasks={workspace.tasks}
                requests={linkedPaymentReferences}
                onOpenTask={(taskId) => {
                  setFocusTarget((current) => ({ section: "tasks", entityId: taskId, revision: (current?.revision ?? 0) + 1 }));
                  setActiveSection("tasks");
                }}
                zoomMeetings={zoomRegistry?.meetings}
                onOpenZoomMeeting={(meetingId) => {
                  setFocusTarget((current) => ({ section: "zoom_meetings", entityId: meetingId, revision: (current?.revision ?? 0) + 1 }));
                  setActiveSection("zoom_meetings");
                }}
                people={displayPeople}
                departments={workspace.departments}
                currentUserId={workspace.currentUser.id}
                onCreate={handleCreateCalendarEvent}
                onUpdate={handleUpdateCalendarEvent}
                onCancel={handleCancelCalendarEvent}
                onRespond={readOnly ? undefined : handleCalendarResponse}
                onCreateTask={isSaasBuild() && !modulePermissions.tasks?.create ? undefined : handleCreateTask}
                canCreatePaymentRequest={workspace.canCreatePaymentRequests}
                onCreatePayment={handleCreateApproval}
                focusEventId={focusTarget?.section === "calendar" ? focusTarget.entityId : undefined}
              />
            ) : null}
            {displayedSection === "absences" ? (
              <AbsencesView
                key={focusTarget?.section === "absences" ? focusTarget.revision : undefined}
                assistantDraft={canUseAssistant && preparedAction?.kind === "absence" ? preparedAction : undefined}
                currentUserId={workspace.currentUser.id}
                people={displayPeople}
                requests={workspace.absenceRequests}
                summary={workspace.presenceSummary}
                token={session.accessToken}
                canAdmin={modulePermissions.absences?.admin === true}
                onCreate={handleCreateAbsence}
                onAction={handleAbsenceAction}
                onUploadDocument={async (requestId, file) => {
                  await uploadFiles("absence", requestId, [file]);
                }}
              />
            ) : null}
            {(displayedSection === "leave_approvals" || teamDecision?.section === "leave_approvals" && canView("leave_approvals")) ? (
              <TeamDecisionFrame active={teamDecision?.section === "leave_approvals"} onClose={closeTeamDecision} onRetry={refreshTeamDecision}>
              <LeaveView
                dialogOnly={teamDecision?.section === "leave_approvals"}
                onDialogClose={teamDecision?.section === "leave_approvals" ? closeTeamDecision : undefined} key={teamDecision?.section === "leave_approvals" ? teamDecision.entityId : focusTarget?.section === "leave_approvals" ? focusTarget.revision : undefined}
                token={session.accessToken} people={workspace.people}
                currentUserId={workspace.currentUser.id}
                focusRequestId={teamDecision?.section === "leave_approvals" ? teamDecision.entityId : focusTarget?.section === "leave_approvals" ? focusTarget.entityId : undefined}
                canCreate={modulePermissions.leave_approvals?.create === true} /></TeamDecisionFrame>
            ) : null}
            {displayedSection === "members" ? (
              <MembersView
                registry={membersRegistry}
                loading={membersLoading}
                error={membersError}
                onRefresh={() => void refreshMembers()}
              />
            ) : null}
            {displayedSection === "hr" ? (
              <HrView
                token={session.accessToken}
                people={displayPeople}
                departments={workspace.departments}
                currentUser={workspace.currentUser}
              />
            ) : null}
            {displayedSection === "employees" ? (
              <EmployeesView
                token={session.accessToken}
                currentUser={workspace.currentUser}
                allowAdministration={modulePermissions.employees?.admin ?? ["admin", "superadmin"].includes(workspace.currentUser.role)}
                allowChatAdministration={Boolean(modulePermissions.messenger?.admin) && ["admin", "superadmin"].includes(workspace.currentUser.role)}
                onInvite={() => { setAccountInvite(true); setAccountOpen(true); }}
                onEmployeeChanged={(employee) => setWorkspace((current) => ({
                  ...current,
                  currentUser: current.currentUser.id === employee.id
                    ? { ...current.currentUser, departmentId: employee.departmentId,
                      positionId: employee.positionId, jobTitle: employee.jobTitle }
                    : current.currentUser,
                  people: current.people.map((person) => person.id === employee.id
                    ? { ...person, departmentId: employee.departmentId,
                      positionId: employee.positionId, jobTitle: employee.jobTitle }
                    : person),
                }))}
                onDepartmentChanged={(department) => setWorkspace((current) => ({
                  ...current,
                  departments: current.departments.some((item) => item.id === department.id)
                    ? current.departments.map((item) => item.id === department.id ? department : item)
                    : [...current.departments, department],
                  people: department.memberIds ? current.people.map((person) => department.memberIds?.includes(person.id)
                    ? { ...person, departmentId: department.id }
                    : person.departmentId === department.id ? { ...person, departmentId: null } : person) : current.people,
                }))}
                onDepartmentDeleted={(departmentId) => setWorkspace((current) => ({
                  ...current,
                  departments: current.departments.filter((item) => item.id !== departmentId),
                }))}
                onCreateChat={chatActions.create}
                onChatCreated={(chatId) => {
                  setFocusTarget((current) => ({ section: "messenger", entityId: chatId, revision: (current?.revision ?? 0) + 1 }));
                  setActiveSection("messenger");
                }}
              />
            ) : null}
            </RecoveryBoundary>
            {canView("survey_analytics") && (displayedSection === "survey_analytics" || surveyVisitedBy === session.user.id) ? (
              <div style={{ display: displayedSection === "survey_analytics" ? "contents" : "none" }}>
                <RecoveryBoundary key={session.user.id} onHome={() => setActiveSection(chairmanHome ? "team_overview" : "home")}>
                  <SurveyAnalyticsView key={session.user.id} token={session.accessToken}
                    canCreate={modulePermissions.survey_analytics?.create ?? false}
                    canEdit={modulePermissions.survey_analytics?.edit ?? false} />
                </RecoveryBoundary>
              </div>
            ) : null}
          </WorkspaceSectionContent>
        </div>
      </div>
      {(!embeddedWorkspace || displayedSection === "messenger") && canView("messenger") ? <FloatingMessenger key={workspace.currentUser.id} messenger={messengerProps}
        fullPage={displayedSection === "messenger" || messengerPageSlot !== null} pageSlot={messengerPageSlot}
        onMinimizeFullPage={() => setActiveSection(lastMessengerBackground.current)}
        onOpenFullPage={(chatId) => {
          setFocusTarget((current) => ({ section: "messenger", entityId: chatId, revision: (current?.revision ?? 0) + 1 }));
          setActiveSection("messenger");
        }} /> : null}
      <AnimatePresence>{accountOpen ? (
        <Suspense fallback={null}>
        <RecoveryBoundary overlay onHome={closeAccount}>
        <AccountPanel
          token={session.accessToken}
          user={displayCurrentUser}
          locale={workspace.personalPreferences.locale}
          onLocaleChange={(locale) => personalMutation((token) => changeInterfaceLocale(token, locale, workspace.personalPreferences.revision))}
          onClose={closeAccount}
          initialSection={accountInvite ? "invite" : undefined}
          onLogout={handleAccountLogout}
          onAvatarChanged={(avatarVersion) => setWorkspace((current) => ({
            ...current,
            currentUser: { ...current.currentUser, avatarVersion },
            people: current.people.map((person) => person.id === current.currentUser.id ? { ...person, avatarVersion } : person),
          }))}
        />
        </RecoveryBoundary>
        </Suspense>
      ) : null}</AnimatePresence>
      <AnimatePresence>{profileUserId ? <Suspense fallback={null}><EmployeeProfileDialog
        token={session.accessToken}
        userId={profileUserId}
        currentUserId={workspace.currentUser.id}
        open={profileUserId !== undefined}
        people={displayPeople}
        showFullName={displayedSection === "employees"}
        onOpenPersonProfile={setProfileUserId}
        onOpenTask={canView("tasks") ? (taskId) => {
          setFocusTarget((current) => ({ section: "tasks", entityId: taskId, revision: (current?.revision ?? 0) + 1 }));
          setActiveSection("tasks");
        } : undefined}
        onOpenChat={canView("messenger") ? async (recipientId) => {
          const existing = workspace.chats.find((chat) => chat.kind === "direct"
            && chat.members.some((member) => member.userId === recipientId)
            && chat.members.some((member) => member.userId === workspace.currentUser.id));
          if (existing && !existing.permissions.sendMessages) {
            throw new Error("В этот чат нельзя отправлять сообщения.");
          }
          if (!existing && modulePermissions.messenger?.create !== true) {
            throw new Error("Нет права создавать личный чат с этим сотрудником.");
          }
          const chat = existing ?? await chatActions.create({ kind: "direct", title: "", description: "", memberIds: [recipientId] });
          setFocusTarget((current) => ({ section: "messenger", entityId: chat.id, revision: (current?.revision ?? 0) + 1 }));
          setActiveSection("messenger");
        } : undefined}
        onOpenChange={(open) => { if (!open) setProfileUserId(undefined); }}
      /></Suspense> : null}</AnimatePresence>
      {memoFocus?.userId === session.user.id ? <ChairmanMemosDialog key={session.user.id + ":" + (memoFocus.id ?? "list")} token={session.accessToken} userId={session.user.id}
        initialId={memoFocus.id} onClose={() => setMemoFocus(undefined)} /> : null}
      <AnimatePresence>{suggestionFocus?.userId === session.user.id ? <Suspense fallback={null}>
        <LeadershipSuggestionsDialog key={`${session.user.id}:${suggestionFocus.id ?? ""}`}
          token={session.accessToken} people={displayPeople} initialId={suggestionFocus.id}
          onClose={() => setSuggestionFocus(undefined)} />
      </Suspense> : null}</AnimatePresence>
      <AnimatePresence>{supportOpen ? (
        <Suspense fallback={null}>
        <SupportDialog
          token={session.accessToken}
          open
          registry={supportRegistry}
          focusRequestId={supportFocusRequestId}
          onOpenChange={(open) => {
            setSupportOpen(open);
            if (!open) setSupportFocusRequestId(undefined);
          }}
          onRegistryChange={handleSupportRegistryChange}
        />
        </Suspense>
      ) : null}</AnimatePresence>
      <AnimatePresence>{workItemFileTarget ? <WorkItemFilesDialog
        key={`${session.user.id}:${workItemFileTarget.owner}:${workItemFileTarget.id}:${workItemFileTarget.fileId ?? ""}`}
        token={session.accessToken} target={workItemFileTarget} onClose={() => {
          if (workItemFileLink(window.location.hash)) {
            window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
          }
          setWorkItemFileTarget(undefined);
        }} /> : null}</AnimatePresence>
      <AnimatePresence>{previewAttachment ? <Suspense fallback={null}><FileViewer key={previewAttachment.id} attachment={previewAttachment}
        onClose={closeAttachmentPreview} onLoad={handleLoadAttachment}
        images={previewImages}
        onGoToMessage={(image) => {
          closeAttachmentPreview();
          const target = image.messageId ? document.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(image.messageId)}"]`) : null;
          if (target) requestAnimationFrame(() => target.scrollIntoView({ block: "center", behavior: "instant" }));
          else if (image.chatId) { setFocusTarget((current) => ({ section: "messenger", entityId: image.chatId, messageId: image.messageId, revision: (current?.revision ?? 0) + 1 })); setActiveSection("messenger"); }
        }}
        onForward={canView("messenger") ? (image) => { closeAttachmentPreview(); setForwardPhoto(image); } : undefined}
        onLoadOffice={handleLoadOffice} onDownload={handleSaveAttachment} /></Suspense> : null}</AnimatePresence>
      <AnimatePresence>{forwardPhoto?.messageId && <ForwardDialog source={{ kind: "message", id: forwardPhoto.messageId }} preview={forwardPhoto.caption || forwardPhoto.attachment.fileName}
        chats={displayChats} excludeChatId={forwardPhoto.chatId} onForward={handleForwardContent} onClose={() => setForwardPhoto(undefined)} />}</AnimatePresence>
      <WorkspaceReleaseUpdates key={`${session.user.id}:${activeApiOrigin}`} token={session.accessToken}
        mandatory={Boolean(updatePolicy?.mandatory)} showHistory={!embeddedWorkspace} onAvailabilityChange={setWebUpdateAvailable} />
      </EmployeeProfileProvider>
      </WorkspacePeopleProvider>
      </UndoActionsProvider>
    </WorkspaceFluentProvider>
  );
}
