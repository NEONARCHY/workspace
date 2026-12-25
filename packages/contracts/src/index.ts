import type { ProjectHubPagination, ProjectHubPortfolioSummary, ProjectHubProjectSummary } from "./project-hub-page";

export * from "./project-imports";
export * from "./saas-runtime";
export * from "./file-preview";
export * from "./project-budget";
export * from "./reference";
export * from "./grants";
export * from "./mail";
export * from "./hr-dossiers";
export * from "./hr-talent-pool";
export * from "./monthly-reports";
import type { ProjectBudgetArticle } from "./project-budget";

export const moduleKeys = [
  "home",
  "tasks",
  "grants",
  "team_overview",
  "payment_requests",
  "ai_referent",
  "incoming_letters",
  "ai_hisobot",
  "ai_monthly_reports",
  "assistant",
  "telegram_access",
  "feed",
  "projects",
  "project_hub",
  "reference",
  "project_funding",
  "trip_approvals",
  "leave_approvals",
  "absences",
  "members",
  "hr",
  "messenger",
  "mail",
  "calendar",
  "zoom_meetings",
  "employees",
  "survey_analytics",
] as const;

export * from "./survey-analytics";
export type ModuleKey = (typeof moduleKeys)[number];
export const navigationKeys = [
  ...moduleKeys.filter((key): key is Exclude<ModuleKey, "assistant"> => key !== "assistant"),
  "notifications",
  "settings",
] as const;
export type NavigationKey = (typeof navigationKeys)[number];
export type PersonalChatAction = "pin" | "unpin" | "archive" | "unarchive";
export const interfaceLocales = ["ru", "uz_cyrl", "uz_latn"] as const;
export type InterfaceLocale = (typeof interfaceLocales)[number];
export interface PersonalPreferences {
  readonly pinnedChatIds: readonly string[];
  readonly archivedChatIds: readonly string[];
  readonly navigationOrder: readonly NavigationKey[];
  readonly locale: InterfaceLocale;
  readonly revision: number;
  /** Administrator-managed menu presentation; not a module permission. */
  readonly hiddenNavigationKeys?: readonly NavigationKey[];
}

export interface PersonalReactionSummary {
  readonly totalCount: number;
  readonly reactions: readonly { readonly emoji: string; readonly count: number }[];
}
export interface SidebarVisibility {
  readonly userId: string;
  readonly hiddenKeys: readonly NavigationKey[];
  readonly revision: number;
}
export type ModuleStatus = "placeholder" | "available";

export interface LocalizedLabel {
  readonly ru: string;
  readonly uz_cyrl: string;
  readonly uz_latn: string;
}

export interface ModuleDescriptor {
  readonly key: ModuleKey;
  readonly label: LocalizedLabel;
  readonly route: `/${string}`;
  readonly status: ModuleStatus;
}

export interface ModuleCatalogResponse {
  readonly modules: readonly ModuleDescriptor[];
}

export type WorkspaceSection = Exclude<ModuleKey, "assistant">;

export type WorkspaceRole = "superadmin" | "admin" | "manager" | "employee";
export type ModuleAccessAction = "view" | "create" | "edit" | "approve" | "admin";
export type ModuleAccessSubject = "role" | "department" | "position" | "user";

export interface ModulePermissionSet {
  readonly view: boolean;
  readonly create: boolean;
  readonly edit: boolean;
  readonly approve: boolean;
  readonly admin: boolean;
}

export interface EffectiveModuleAccess {
  readonly moduleKey: ModuleKey;
  readonly permissions: ModulePermissionSet;
}

export interface ModuleAccessRule {
  readonly id: string;
  readonly subjectType: ModuleAccessSubject;
  readonly subjectKey: string;
  readonly moduleKey: ModuleKey;
  readonly permissions: ModulePermissionSet;
}

export interface ModuleAccessDescriptor {
  readonly key: ModuleKey;
  readonly label: string;
  readonly status: ModuleStatus;
}

export interface WorkspaceDepartment {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly iconKey?: "building" | "team" | "briefcase" | "document" | "globe" | "finance";
  readonly scope?: "central" | "regional";
  readonly parentId?: string | null;
  readonly leadUserId?: string | null;
  readonly assignedUsersCount: number;
  readonly memberIds?: readonly string[];
  readonly chatId?: string | null;
}

export interface RoleDescriptor {
  readonly key: WorkspaceRole;
  readonly label: string;
  readonly description: string;
}

export interface WorkspacePosition {
  readonly id: string;
  readonly name: string;
  readonly isActive: boolean;
  readonly sortOrder: number;
  readonly source: string;
  readonly assignedUsersCount: number;
  readonly canReopenCompletedTasks?: boolean;
}

export interface DirectoryEmployee {
  readonly id: string;
  readonly username: string;
  readonly name: string;
  readonly role: WorkspaceRole;
  readonly departmentId?: string | null;
  readonly positionId?: string | null;
  readonly jobTitle?: string | null;
  readonly status: string;
  readonly directManagerUserId?: string | null;
  readonly avatarVersion?: string | null;
}

export interface DirectoryBootstrap {
  readonly canTerminateEmployees?: boolean;
  readonly roles: readonly RoleDescriptor[];
  readonly departments: readonly WorkspaceDepartment[];
  readonly positions: readonly WorkspacePosition[];
  readonly employees: readonly DirectoryEmployee[];
  readonly modules: readonly ModuleAccessDescriptor[];
  readonly accessRules: readonly ModuleAccessRule[];
}

export type ManagedEmployeeStatus = "active" | "blocked" | "archived";

export interface HrSettings {
  readonly hrUserId?: string | null;
  readonly chairUserId?: string | null;
  readonly accountantUserId?: string | null;
}
export interface HrProfile {
  readonly id: string;
  readonly userId?: string | null;
  readonly fullName: string;
  readonly jobTitle?: string | null;
  readonly employmentDate: string;
  readonly serviceAnchorDate: string;
  readonly serviceYears: number;
  readonly serviceMonths: number;
  readonly serviceDays: number;
  readonly allowancePercent: number;
  readonly employmentStatus: "active" | "terminated";
  readonly terminatedOn?: string | null;
  readonly terminationReason?: string | null;
  readonly hiddenAfterYear: boolean;
  readonly updatedAt: string;
}
export interface HrRegisterItem {
  readonly userId?: string | null;
  readonly fullName: string;
  readonly jobTitle?: string | null;
  readonly serviceYears: number;
  readonly serviceMonths: number;
  readonly serviceDays: number;
  readonly allowancePercent: number;
}
export interface HrRegister {
  readonly id: string;
  readonly period: string;
  readonly version: number;
  readonly status: string;
  readonly returnComment?: string | null;
  readonly createdAt: string;
  readonly submittedAt?: string | null;
  readonly approvedAt?: string | null;
  readonly accountedAt?: string | null;
  readonly items: readonly HrRegisterItem[];
}
export interface HrOverview {
  readonly settings: HrSettings;
  readonly calculatedAt: string;
  readonly profiles: readonly HrProfile[];
  readonly registers: readonly HrRegister[];
}
export interface HrProfileImportRow {
  readonly sourceRow: number;
  readonly fullName: string;
  readonly jobTitle?: string | null;
  readonly employmentDate: string;
  readonly serviceAnchorDate: string;
  readonly serviceYears: number;
  readonly serviceMonths: number;
  readonly serviceDays: number;
  readonly serviceReason: string;
}
export interface HrWorkbookPreview {
  readonly sourceLabel: string;
  readonly controlDate: string;
  readonly rows: readonly HrProfileImportRow[];
}

export interface AdministrativeChatMember {
  readonly userId: string;
  readonly name: string;
  readonly status: string;
}

export interface AdministrativeChat {
  readonly id: string;
  readonly title: string;
  readonly kind: string;
  readonly members: readonly AdministrativeChatMember[];
  readonly messageCount: number;
  readonly updatedAt: string;
}

export interface AdministrativeChatMessage {
  readonly id: string;
  readonly authorUserId: string;
  readonly authorName: string;
  readonly body: string;
  readonly createdAt: string;
  readonly editedAt?: string | null;
  readonly deletedAt?: string | null;
}

export interface AdministrativeChatInspection {
  readonly id: string;
  readonly chat: AdministrativeChat;
  readonly messages: readonly AdministrativeChatMessage[];
  readonly reason: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly totalMessages: number;
  readonly truncated: boolean;
}

export interface WorkspacePerson {
  readonly id: string;
  readonly username?: string;
  readonly name: string;
  readonly initials: string;
  readonly role: string;
  /** Present only for the current administrator's effective session. */
  readonly adminModeEnabled?: boolean | null;
  readonly departmentId?: string | null;
  readonly positionId?: string | null;
  readonly jobTitle?: string | null;
  readonly color: string;
  readonly status?: "pending" | "active" | "blocked" | "archived";
  readonly avatarVersion?: string | null;
}

export type RecognitionTier =
  | "bronze"
  | "silver"
  | "gold"
  | "platinum"
  | "sapphire"
  | "amethyst"
  | "prism"
  | "cosmic";
export type RecognitionCategory =
  | "tasks"
  | "projects"
  | "trips"
  | "meetings"
  | "correspondence"
  | "feed"
  | "payment_creation"
  | "payment_completion"
  | "efficiency"
  | "tenure"
  | "communication"
  | "support";

export interface EmployeeAchievement {
  readonly code: string;
  readonly title: string;
  readonly description: string;
  readonly category: RecognitionCategory;
  readonly tier: RecognitionTier;
  readonly iconKey: string;
  readonly progress: number;
  readonly target: number;
  readonly unlocked: boolean;
  readonly earnedAt?: string | null;
}

export interface EmployeeReward {
  readonly id: string;
  readonly iconKey: string;
  readonly title: string;
  readonly description: string;
  readonly contextNote?: string | null;
  readonly recipientUserId: string;
  readonly issuerUserId: string;
  readonly issuerName: string;
  readonly createdAt: string;
}

export type EmployeeRewardIcon =
  | "appreciation"
  | "leadership"
  | "rescue"
  | "mentorship"
  | "innovation"
  | "reliability"
  | "teamwork"
  | "initiative"
  | "mastery";

export interface EmployeeRewardCatalogItem {
  readonly iconKey: EmployeeRewardIcon;
  readonly title: string;
  readonly description: string;
}

export interface EmployeeRecognitionProfile {
  readonly person: WorkspacePerson;
  readonly departmentName?: string | null;
  readonly employmentDate?: string | null;
  readonly serviceYears?: number | null;
  readonly serviceMonths?: number | null;
  readonly serviceDays?: number | null;
  readonly activeTaskCount?: number | null;
  readonly activeTaskCountVisible: boolean;
  readonly achievements: readonly EmployeeAchievement[];
  readonly rewards: readonly EmployeeReward[];
  readonly rewardCatalog: readonly EmployeeRewardCatalogItem[];
  readonly canIssueReward: boolean;
  readonly canManageSettings: boolean;
}

export interface RecognitionSettings {
  readonly activeTaskCountVisible: boolean;
  readonly updatedAt?: string | null;
}

export interface EmployeeRewardInput {
  readonly iconKey: EmployeeRewardIcon;
  readonly contextNote?: string | null;
}

export interface WorkflowPosition {
  readonly id: string;
  readonly name: string;
}

export interface ChatPermissions {
  readonly sendMessages: boolean;
  readonly uploadFiles: boolean;
  readonly inviteMembers: boolean;
  readonly manageMembers: boolean;
  readonly editInfo: boolean;
  readonly manageMessages?: boolean;
}

export interface ChatMember {
  readonly userId: string;
  readonly role: "owner" | "moderator" | "member";
  readonly permissions: ChatPermissions;
}

export const chatAvatarIconKeys = ["team", "plane", "project", "briefcase", "building", "globe", "calendar", "document", "target", "compass", "star", "sparkles"] as const;
export type ChatAvatarIconKey = (typeof chatAvatarIconKeys)[number];

export interface CreateChatInput {
  readonly kind: "direct" | "group";
  readonly title: string;
  readonly description: string;
  readonly memberIds: readonly string[];
  readonly avatarIconKey?: ChatAvatarIconKey | null;
}

export interface MessageEntity {
  readonly type: "bold" | "italic" | "underline" | "strikethrough" | "code" | "quote" | "link";
  /** UTF-16 offsets into the plain message body. */
  readonly offset: number;
  readonly length: number;
  readonly url?: string;
}

export interface MessageQuote {
  readonly offset: number;
  readonly text: string;
}

export interface MessageOptions {
  readonly entities?: readonly MessageEntity[];
  readonly replyQuote?: MessageQuote | null;
  readonly replyToMessageId?: string | null;
  readonly mentionUserIds: readonly string[];
}

export interface ChatSummary {
  readonly id: string;
  readonly title: string;
  readonly kind: "direct" | "group" | "department" | "project" | "task" | "approval";
  readonly contextType?: string | null;
  readonly contextId?: string | null;
  readonly preview: string;
  readonly time: string;
  readonly lastMessageAt?: string | null;
  readonly unread: number;
  readonly firstUnreadMessageId?: string | null;
  readonly description: string;
  readonly ownerId?: string | null;
  readonly canDelete?: boolean;
  readonly canLeave?: boolean;
  readonly avatarIconKey?: ChatAvatarIconKey | null;
  readonly canEditAvatar?: boolean;
  /** Chats made for a task, project, trip or grant; ordinary groups use permissions. */
  readonly canAddMembers?: boolean;
  readonly canRemoveMembers?: boolean;
  readonly members: readonly ChatMember[];
  readonly permissions: ChatPermissions;
}

export interface MessageReadReceipt {
  readonly userId: string;
  readonly name: string;
  readonly readAt: string;
}

export interface ChatMessage {
  readonly entities?: readonly MessageEntity[];
  readonly replyQuote?: MessageQuote | null;
  readonly pinProtected?: boolean;
  readonly pinHiddenForMe?: boolean;
  readonly canUnpinForSelf?: boolean;
  readonly canUnpinForAll?: boolean;
  readonly id: string;
  readonly chatId: string;
  readonly authorId: string;
  readonly body: string;
  readonly forwarded?: ForwardedContent | null;
  readonly zoomInvitation?: ZoomInvitation | null;
  readonly systemKind?: "member_left" | "ownership_transferred" | "task_deadline_request" | null;
  readonly time: string;
  readonly createdAt?: string;
  readonly own?: boolean;
  /** True only after a recipient other than the author opens the conversation. */
  readonly readByRecipient?: boolean;
  readonly replyToMessageId?: string | null;
  readonly mentionUserIds?: readonly string[];
  readonly editedAt?: string | null;
  readonly deletedAt?: string | null;
  readonly revision?: number;
  readonly canEdit?: boolean;
  readonly canDelete?: boolean;
  readonly reactions?: readonly MessageReaction[];
  readonly isPinned?: boolean;
  readonly pinnedAt?: string | null;
  readonly pinnedByUserId?: string | null;
  readonly canPin?: boolean;
}

export interface ChatMessagePreview {
  readonly id: string;
  readonly chatId: string;
  readonly authorId: string;
  readonly body: string;
  readonly time: string;
  readonly createdAt: string;
  readonly pinnedAt?: string | null;
  readonly isPinned: boolean;
  readonly pinHiddenForMe: boolean;
  readonly attachmentName?: string | null;
}

export interface ChatMessagePage {
  readonly messages: readonly ChatMessage[];
  readonly attachments: readonly WorkspaceAttachment[];
  readonly hasOlder: boolean;
  readonly hasNewer: boolean;
  readonly pins: readonly ChatMessagePreview[];
  readonly replyPreviews: readonly ChatMessagePreview[];
}

export interface ChatMessageSearchResult {
  readonly chatIds: readonly string[];
}

export interface ZoomInvitation {
  readonly meetingId: string;
  readonly topic: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly timezone: string;
  readonly status: string;
  readonly organizerId: string | null;
  readonly participants: readonly { readonly userId: string; readonly response: "pending" | "accepted" | "declined" }[];
  readonly joinUrl: string | null;
  readonly passcode: string | null;
  readonly response: "pending" | "accepted" | "declined" | null;
  readonly canRespond: boolean;
  readonly available: boolean;
}

/** Provenance is set by the server, never inferred from message text. */
export interface ForwardedContent {
  readonly kind: "message" | "feed";
  readonly authorId: string | null;
  readonly authorName: string;
  readonly postId?: string | null;
  readonly title?: string | null;
  readonly available: boolean;
}

export interface ForwardSource {
  readonly kind: "message" | "feed";
  readonly id: string;
}

export interface LinkPreview {
  readonly url: string;
  readonly canonicalUrl: string;
  readonly kind: "page" | "video" | "youtube" | "instagram";
  readonly title: string;
  readonly description: string;
  readonly siteName: string;
  readonly imageUrl?: string | null;
  readonly embedUrl?: string | null;
}

export type MessageReactionEmoji = string;

export interface MessageReaction {
  readonly emoji: MessageReactionEmoji;
  readonly count: number;
  readonly reactedByCurrentUser: boolean;
  readonly reactorUserIds?: readonly string[];
}

export interface FeedComment {
  readonly id: string;
  readonly authorUserId: string;
  readonly body: string;
  readonly parentCommentId?: string | null;
  readonly reactions?: readonly MessageReaction[];
  readonly canDelete?: boolean;
  readonly createdAt: string;
}

export interface FeedPost {
  readonly id: string;
  readonly authorUserId: string | null;
  readonly systemKind?: "birthday" | null;
  readonly birthdayUserId?: string | null;
  readonly title: string;
  readonly body: string;
  readonly isPinned: boolean;
  readonly likedByCurrentUser: boolean;
  readonly likeCount: number;
  readonly reactions?: readonly MessageReaction[];
  readonly canEdit: boolean;
  readonly canDelete?: boolean;
  readonly canPin: boolean;
  readonly comments: readonly FeedComment[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type AssistantModel = "pro" | "flash" | "flash-lite";

export interface AssistantReference {
  readonly label: string;
  readonly section: "tasks" | "notifications" | "messenger" | "ai_referent" | "payment_requests" | "trip_approvals";
  readonly entityId: string | null;
}

export type AssistantActionKind = "task" | "project" | "trip" | "absence" | "feed" | "message";
export interface AssistantActionDraft {
  readonly kind: AssistantActionKind;
  readonly fields: Readonly<Record<string, string>>;
  readonly ready: boolean;
}

export interface AssistantChat {
  readonly id: string;
  readonly title: string;
  readonly isDefault: boolean;
  readonly isPinned?: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AssistantMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly model: AssistantModel;
  readonly content: string;
  readonly createdAt: string;
  readonly sourceLabels?: readonly string[];
  readonly references?: readonly AssistantReference[];
  readonly actionDraft?: AssistantActionDraft;
  /** Spoken request, returned only with the live response to a voice command. */
  readonly voicePrompt?: string;
}

export interface BirthdayPreference {
  readonly month: number | null;
  readonly day: number | null;
}

export type GreetingLanguage = "ru" | "uz_latn" | "uz_cyrl";

export type CalendarEventType = "meeting" | "deadline" | "trip" | "task" | "general";
export type CalendarAttendanceStatus = "accepted" | "pending" | "declined";
export type CalendarEventIconKey = "trees" | "blood" | "hearing" | "assembly" | "meeting" | "trip" | "project" | "teambuilding" | "mountains" | "contract" | "memorandum" | "training" | "interview";

export interface CalendarEventAttendee {
  readonly userId: string;
  readonly status: CalendarAttendanceStatus;
  readonly respondedAt?: string | null;
}

export interface CalendarEvent {
  readonly id: string;
  readonly organizerUserId: string;
  readonly projectId?: string | null;
  readonly workstreamId?: string | null;
  readonly projectItemId?: string | null;
  readonly title: string;
  readonly description: string;
  readonly eventType: CalendarEventType;
  readonly color?: string | null;
  readonly iconKey?: CalendarEventIconKey | null;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly allDay: boolean;
  readonly location: string;
  readonly status: "scheduled" | "cancelled";
  readonly attendeeIds: readonly string[];
  /** Includes the organiser and each invited colleague with their reply state. */
  readonly attendees: readonly CalendarEventAttendee[];
  readonly currentUserAttendanceStatus?: CalendarAttendanceStatus | null;
  readonly canRespond: boolean;
  readonly canEdit: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CalendarEventInput {
  readonly title: string;
  readonly description: string;
  readonly eventType: CalendarEventType;
  readonly color?: string | null;
  readonly iconKey?: CalendarEventIconKey | null;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly allDay: boolean;
  readonly location: string;
  readonly attendeeIds: readonly string[];
  /** Explicit command; the API resolves all active staff of this scope at save time. */
  readonly audienceScope?: "central" | "regional" | "all" | null;
  readonly projectId?: string | null;
  readonly workstreamId?: string | null;
  readonly projectItemId?: string | null;
}

export type AbsenceKind = "vacation" | "personal_time" | "late_arrival" | "sick_leave" | "business_event";
export type AbsenceStatus = "draft" | "pending" | "approved" | "acknowledged" | "rejected" | "cancelled";
export type AbsenceAction = "submit" | "approve" | "acknowledge" | "reject" | "cancel";

export type LeaveStatus = "pending_hr" | "pending_deputy" | "needs_revision" | "approved" | "rejected" | "withdrawn";
export type LeaveDecision = "approve" | "return" | "reject";

export interface LeaveActionHistory {
  readonly id: string;
  readonly actorUserId: string;
  readonly fromStatus: LeaveStatus | null;
  readonly toStatus: LeaveStatus;
  readonly action: "created" | "revised" | "hr_corrected" | "hr_approved" | "deputy_approved" | "returned" | "rejected" | "withdrawn";
  readonly comment: string | null;
  readonly createdAt: string;
}

export interface LeaveRequest {
  readonly id: string;
  readonly requesterUserId: string;
  readonly applicationText: string;
  readonly requestedStartsOn: string;
  readonly requestedEndsOn: string | null;
  readonly startsOn: string | null;
  readonly endsOn: string | null;
  readonly workYearStartsOn: string | null;
  readonly workYearEndsOn: string | null;
  readonly calendarDays: number | null;
  readonly paidDays: number | null;
  readonly tenureAdditionalDays: number | null;
  readonly organizationEmploymentDate: string | null;
  readonly returnOn: string | null;
  readonly accountingOfficer: string | null;
  readonly orderEmployeeName: string | null;
  readonly orderJobTitle: string | null;
  readonly orderSignerName: string | null;
  readonly orderClause1: string | null;
  readonly orderClause2: string | null;
  readonly orderClause3: string | null;
  readonly status: LeaveStatus;
  readonly statusLabel: string;
  readonly orderNumber: string | null;
  readonly orderYear: number | null;
  readonly signedByUserId: string | null;
  readonly approvedAt: string | null;
  readonly canRevise: boolean;
  readonly canReviewHr: boolean;
  readonly canReviewDeputy: boolean;
  readonly canWithdraw: boolean;
  readonly hasOrder: boolean;
  readonly actions: readonly LeaveActionHistory[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface LeaveContext {
  readonly hrUserId: string;
  readonly deputyUserId: string;
  readonly canConfigureSignature: boolean;
  readonly signatureReady: boolean;
  readonly tenureRules: readonly LeaveTenureRule[];
  readonly canEditTenureRules: boolean;
}

export type TeamApprovalInboxKind = "trips" | "leaves";

export interface TeamApprovalItem {
  readonly id: string;
  readonly title: string;
  readonly requesterName: string;
  readonly startsOn: string;
  readonly endsOn: string | null;
}

export interface TeamApprovalInbox {
  readonly enabled: boolean;
  readonly items: readonly TeamApprovalItem[];
}

export interface LeaveTenureRule {
  readonly afterYears: number;
  readonly extraDays: number;
}

export interface LeaveRequestInput {
  readonly expectedUpdatedAt?: string;
  readonly applicationText: string;
  readonly startsOn: string;
  readonly endsOn?: string | null;
}

export interface LeaveHrDecisionInput {
  readonly expectedUpdatedAt?: string;
  readonly action: LeaveDecision;
  readonly startsOn?: string;
  readonly endsOn?: string;
  readonly workYearStartsOn?: string;
  readonly workYearEndsOn?: string;
  readonly calendarDays?: number;
  readonly paidDays?: number;
  readonly tenureAdditionalDays?: number;
  readonly returnOn?: string;
  readonly accountingOfficer?: string;
  readonly orderEmployeeName?: string;
  readonly orderJobTitle?: string;
  readonly orderSignerName?: string;
  readonly orderNumber?: string;
  readonly orderClause1?: string;
  readonly orderClause2?: string;
  readonly orderClause3?: string;
  readonly comment?: string;
}

export interface LeaveDeputyDecisionInput {
  readonly expectedUpdatedAt?: string;
  readonly action: LeaveDecision;
  readonly comment?: string;
}

export interface AbsenceActionHistory {
  readonly id: string;
  readonly actorUserId: string;
  readonly action: AbsenceAction | "created";
  readonly comment?: string | null;
  readonly createdAt: string;
}

export interface AbsenceRequest {
  readonly id: string;
  readonly requesterUserId: string;
  readonly directManagerUserId: string;
  readonly kind: AbsenceKind;
  readonly reason: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly status: AbsenceStatus;
  readonly statusLabel: string;
  readonly documentStatus: "not_required" | "required" | "uploaded" | "overdue";
  readonly canEdit: boolean;
  readonly allowedActions: readonly AbsenceAction[];
  readonly actions: readonly AbsenceActionHistory[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AbsenceRequestInput {
  readonly kind: AbsenceKind;
  readonly reason: string;
  readonly startsAt: string;
  readonly endsAt: string;
}

export interface PresenceSummaryItem {
  readonly userId: string;
  readonly status: "working" | "trip" | AbsenceKind;
  readonly startsAt?: string | null;
  readonly endsAt?: string | null;
}

export type WorkdayStatus = "working" | "finished" | "approved_absence" | "not_started" | "weekend_off";

export interface WorkdaySchedule {
  readonly userId: string;
  readonly startsAt: string;
  readonly endsAt: string;
}

export interface WorkdaySession {
  readonly id: string;
  readonly userId: string;
  readonly workDate: string;
  readonly startedAt: string;
  readonly endedAt: string | null;
  readonly scheduledStartAt: string;
  readonly scheduledEndAt: string;
  readonly closedAt: string | null;
  readonly closeSource: "manual" | "automatic" | null;
  readonly isWeekend: boolean;
}

export interface WorkdayMe {
  readonly status: WorkdayStatus;
  readonly schedule: WorkdaySchedule;
  readonly session: WorkdaySession | null;
  readonly absenceKind: string | null;
  readonly asOf: string;
}

export interface WorkdayTeamMember {
  readonly userId: string;
  readonly name: string;
  readonly jobTitle: string | null;
  readonly status: WorkdayStatus;
  readonly schedule: WorkdaySchedule;
  readonly session: WorkdaySession | null;
  readonly absenceKind: string | null;
  readonly canEditSchedule: boolean;
  readonly avatarVersion?: string | null;
}

export interface WorkdayTeam {
  readonly asOf: string;
  readonly workingCount: number;
  readonly members: readonly WorkdayTeamMember[];
}

export interface MemberDirectoryItem {
  readonly id: number;
  readonly telegramId?: string | null;
  readonly username?: string | null;
  readonly firstName: string;
  readonly lastName?: string | null;
  readonly language?: string | null;
  readonly phone?: string | null;
  readonly status: string;
  readonly createdAt: string;
  readonly regionId?: number | null;
  readonly regionNameRu?: string | null;
  readonly regionNameUz?: string | null;
  readonly sphereId?: number | null;
  readonly sphereNameRu?: string | null;
  readonly sphereNameUz?: string | null;
  readonly gender?: "male" | "female" | null;
  readonly birthDate?: string | null;
  readonly profileStatus?: string | null;
  readonly updatedAt?: string | null;
}

export interface MemberDirectoryReference {
  readonly id: number;
  readonly nameRu: string;
  readonly nameUz: string;
  readonly nameEn?: string | null;
}

export interface MembersRegistry {
  readonly configured: boolean;
  readonly generatedAt?: string | null;
  readonly members: readonly MemberDirectoryItem[];
  readonly regions: readonly MemberDirectoryReference[];
  readonly spheres: readonly MemberDirectoryReference[];
}

export type NotificationKind =
  | "message"
  | "task"
  | "approval"
  | "trip"
  | "calendar"
  | "absence"
  | "zoom"
  | "hisobot"
  | "support"
  | "leadership_suggestion"
  | "birthday"
  | "feed";
export interface LeadershipSuggestionAccess {
  readonly canSend: boolean;
  readonly canReadInbox: boolean;
  readonly recipientIds: readonly string[] | null;
}
export interface LeadershipSuggestion {
  readonly id: string;
  readonly body: string;
  readonly authorName: string | null;
  readonly authorPosition: string | null;
  readonly createdAt: string;
}
export interface LeadershipSuggestionPage {
  readonly items: readonly LeadershipSuggestion[];
  readonly nextBefore: string | null;
}

export type NotificationPriority = "normal" | "attention" | "urgent";
export type NotificationSection = Extract<
  WorkspaceSection,
  | "home"
  | "grants"
  | "messenger"
  | "tasks"
  | "payment_requests"
  | "project_hub"
  | "project_funding"
  | "trip_approvals"
  | "leave_approvals"
  | "calendar"
  | "absences"
  | "zoom_meetings"
  | "hr"
  | "ai_referent"
  | "ai_hisobot"
  | "ai_monthly_reports"
  | "feed"
> | "notifications";

export type ChairmanMemoStatus = "draft" | "pending" | "approved" | "needs_revision" | "hr_pending" | "accountant_pending" | "completed";
export type MemoDocumentScript = "latin" | "cyrillic";
export interface ChairmanMemoContext {
  readonly documentLabels?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly requesterName: string;
  readonly requesterTitle: string;
  readonly enabled: boolean;
  readonly canCreate: boolean;
  readonly canReview: boolean;
  readonly pendingCount: number;
  readonly chairName: string | null;
  readonly configurationError: string | null;
}
export interface ChairmanMemoSummary {
  readonly id: string;
  readonly title: string;
  readonly status: ChairmanMemoStatus;
  readonly revision: number;
  readonly requesterName: string;
  readonly chairName: string;
  readonly createdAt: string;
  readonly submittedAt: string | null;
  readonly decidedAt: string | null;
}
export interface ChairmanMemo extends ChairmanMemoSummary {
  readonly documentScript?: MemoDocumentScript | null;
  readonly documentLabels?: Readonly<Record<string, string>>;
  readonly canStartProcessing?: boolean;
  readonly canAttachOrder?: boolean;
  readonly canComplete?: boolean;
  readonly hrName?: string | null;
  readonly accountantName?: string | null;
  readonly orderFileName?: string | null;
  readonly orderByteSize?: number;
  readonly hrCompletedAt?: string | null;
  readonly completedAt?: string | null;
  readonly body: string;
  readonly requesterTitle: string;
  readonly decisionComment: string;
  readonly canEdit: boolean;
  readonly canSubmit: boolean;
  readonly canDecide: boolean;
  readonly canWithdraw: boolean;
  readonly hasPdf: boolean;
  readonly pdfByteSize: number;
}
export interface ChairmanMemoRegistry {
  readonly items: readonly ChairmanMemoSummary[];
  readonly total: number;
}
export interface ChairmanMemoFields { readonly title: string; readonly body: string; readonly documentScript?: MemoDocumentScript }

export interface ExchangeRate {
  readonly code: string;
  readonly rateUzs: string;
  readonly changeUzs: string | null;
}
export interface ExchangeSnapshot {
  readonly effectiveDate: string;
  readonly fetchedAt: string;
  readonly stale: boolean;
  readonly rates: readonly ExchangeRate[];
}
export interface WeatherConditions {
  readonly asOf: string;
  readonly temperature: number | null;
  readonly feelsLike: number | null;
  readonly humidity: number | null;
  readonly isDay: boolean;
  readonly code: number;
  readonly precipitation: number | null;
  readonly cloudCover: number | null;
  readonly pressure: number | null;
  readonly windSpeed: number | null;
  readonly windDirection: number | null;
  readonly windGusts: number | null;
  readonly todayMin: number | null;
  readonly todayMax: number | null;
  readonly sunrise: string | null;
  readonly sunset: string | null;
}
export interface AirConditions {
  readonly asOf: string;
  readonly usAqi: number | null;
  readonly pm25: number | null;
  readonly pm10: number | null;
  readonly ozone: number | null;
  readonly nitrogenDioxide: number | null;
}
export interface PlaceWeather {
  readonly id: string;
  readonly region: string;
  readonly city: string;
  readonly weather: WeatherConditions | null;
  readonly air: AirConditions | null;
}
export interface WeatherSnapshot {
  readonly weatherFetchedAt: string | null;
  readonly airFetchedAt: string | null;
  readonly weatherStale: boolean;
  readonly airStale: boolean;
  readonly locations: readonly PlaceWeather[];
}

export interface WorkspaceNotification {
  readonly id: string;
  readonly kind: NotificationKind;
  readonly priority: NotificationPriority;
  readonly title: string;
  readonly body: string;
  readonly section: NotificationSection;
  readonly entityId?: string | null;
  readonly requiresAction: boolean;
  readonly isReminder: boolean;
  readonly occurredAt: string;
  readonly readAt?: string | null;
  readonly resolvedAt?: string | null;
  readonly desktopDeliveredAt?: string | null;
}

export interface NotificationPreferences {
  readonly feedEnabled?: boolean;
  readonly soundEnabled?: boolean;
  readonly soundVolume?: number;
  readonly desktopEnabled: boolean;
  readonly messagesEnabled: boolean;
  readonly tasksEnabled: boolean;
  readonly approvalsEnabled: boolean;
  readonly tripsEnabled: boolean;
  readonly calendarEnabled: boolean;
  readonly absencesEnabled: boolean;
  readonly zoomEnabled: boolean;
  readonly remindersEnabled: boolean;
}

export type SupportRequestCategory = "comment" | "bug" | "improvement";
export type SupportRequestStatus = "open" | "implemented" | "rejected";
export type SupportResponseTone = "positive" | "negative";
export type SupportRejectionReason =
  | "insufficient_information"
  | "not_needed"
  | "already_implemented";
export type SupportMessageKind = "submission" | "comment" | "implemented" | "rejected";

export interface SupportRequestMessage {
  readonly id: string;
  readonly requestId: string;
  readonly authorId: string;
  readonly authorName: string;
  readonly kind: SupportMessageKind;
  readonly body: string;
  readonly createdAt: string;
}

export interface SupportRequest {
  readonly id: string;
  readonly authorId: string;
  readonly authorName: string;
  readonly authorUsername: string;
  readonly category: SupportRequestCategory;
  readonly subject: string;
  readonly body: string;
  readonly status: SupportRequestStatus;
  readonly resolutionCode?: SupportRejectionReason | "implemented" | null;
  readonly responseUnread: boolean;
  readonly latestResponseTone?: SupportResponseTone | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly resolvedAt?: string | null;
  readonly messages: readonly SupportRequestMessage[];
}

export interface SupportRegistry {
  readonly mode: "support" | "inbox";
  readonly indicator?: SupportResponseTone | null;
  readonly unreadResponseCount: number;
  readonly requests: readonly SupportRequest[];
}

export interface SupportRequestInput {
  readonly category: SupportRequestCategory;
  readonly subject: string;
  readonly body: string;
}

export interface SupportAdminActionInput {
  readonly action: "comment" | "implement" | "reject";
  readonly body?: string;
  readonly rejectionReason?: SupportRejectionReason;
}

export type ZoomMeetingStatus =
  | "provisioning"
  | "scheduled"
  | "cancellation_pending"
  | "cancelled"
  | "failed";
export type ZoomMeetingSource = "workspace" | "zoombot";
export type ZoomBusySource = "workspace" | "external";

export interface ZoomMeeting {
  readonly id: string;
  readonly topic: string;
  readonly description: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly durationMinutes: number;
  readonly status: ZoomMeetingStatus;
  readonly source: ZoomMeetingSource;
  readonly organizerUserId?: string | null;
  readonly organizerName: string;
  readonly participantIds: readonly string[];
  /** Connection details are omitted for people outside the meeting. */
  readonly zoomMeetingId?: string | null;
  readonly joinUrl?: string | null;
  readonly passcode?: string | null;
  readonly canEdit: boolean;
  readonly canCancel: boolean;
}

export interface ZoomMeetingInput {
  readonly topic: string;
  readonly description: string;
  readonly startsAt: string;
  readonly durationMinutes: number;
  readonly participantIds: readonly string[];
}

export interface ZoomMeetingsRegistry {
  readonly configured: boolean;
  readonly timezone: string;
  readonly reminderMinutes: number;
  readonly bookingHorizonDays: number;
  readonly slotMinutes: number;
  readonly meetings: readonly ZoomMeeting[];
}

export interface ZoomBusyInterval {
  readonly startsAt: string;
  readonly endsAt: string;
  readonly topic: string;
  readonly source: ZoomBusySource;
  readonly meetingId?: string | null;
}

export interface ZoomAvailability {
  readonly configured: boolean;
  readonly timezone: string;
  readonly slotMinutes: number;
  /** False when the Zoom host calendar could not be read: the day may be incomplete. */
  readonly hostCalendarSynced: boolean;
  readonly intervals: readonly ZoomBusyInterval[];
}

export type AttachmentOwnerType =
  | "grant"
  | "message"
  | "task"
  | "project"
  | "approval_request"
  | "project_funding_request"
  | "absence"
  | "ai_referent_letter";

export type WorkItemFileOwner = "task" | "project";

export interface WorkItemFile {
  readonly id: string;
  readonly name: string;
  readonly byteSize: number;
  readonly contentType: string;
}

export interface WorkItemFilesPage {
  readonly title: string;
  readonly canUpload: boolean;
  readonly items: readonly WorkItemFile[];
  readonly nextOffset: number | null;
}

export interface WorkspaceAttachment {
  readonly id: string;
  readonly ownerType: AttachmentOwnerType;
  readonly ownerId: string;
  readonly fileName: string;
  readonly contentType: string;
  readonly byteSize: number;
  readonly sha256: string;
  readonly uploadedByUserId: string;
  readonly documentRole: "general" | "primary" | "additional";
  readonly mediaKind?: "file" | "voice";
  readonly mediaDurationMs?: number | null;
  readonly mediaCodec?: "opus" | null;
  readonly imageWidth?: number | null;
  readonly imageHeight?: number | null;
  readonly createdAt: string;
}

export type AIReferentRoute = "exat" | "webmail";
export type AIReferentStatus =
  | "operator_revision"
  | "awaiting_final_send"
  | "referent_review_pending"
  | "delivery_unknown"
  | "draft"
  | "pending_review"
  | "needs_revision"
  | "approved"
  | "queued"
  | "sending"
  | "sent"
  | "failed"
  | "cancelled"
  | "rejected"
  | "signed";
export type AIReferentWorkflowKind = "delivery" | "sign_only";
export type AIReferentSource = "workspace" | "telegram" | "import";
export type AIReferentAction =
  | "remind"
  | "replace_document"
  | "mark_sent"
  | "prepare_replacement"
  | "retry_failed_delivery"
  | "release_delivery"
  | "send"
  | "confirm_sent"
  | "confirm_not_sent"
  | "submit"
  | "approve"
  | "return_for_revision"
  | "reject"
  | "cancel"
  | "queue_delivery"
  | "retry_delivery"
  | "stop_mailing"
  | "retry_recipient"
  | "confirm_recipient_sent"
  | "confirm_recipient_not_sent";

export interface AIReferentMailingRecipientInput {
  readonly organization: string;
  readonly address: string;
  readonly directoryId?: string | null;
}

export interface AIReferentMailingRecipient extends AIReferentMailingRecipientInput {
  readonly id: string;
  readonly route: AIReferentRoute;
  readonly status: "draft" | "queued" | "sending" | "sent" | "failed" | "unknown" | "stopped";
  readonly detail: string;
  readonly attempts: number;
}

export interface AIReferentGroupedDeliveryJob {
  readonly kind: "send_group";
  readonly id: string;
  readonly leaseToken: string;
  readonly letterId: string;
  readonly route: AIReferentRoute;
  readonly mailing: true;
  readonly recipientOrganization: string;
  readonly recipients: readonly Pick<AIReferentMailingRecipient, "id" | "address" | "organization">[];
  readonly signedFile: { readonly id: string; readonly sha256: string } | null;
  readonly files: readonly {
    readonly id: string;
    readonly name: string;
    readonly role: string;
    readonly sha256: string;
    readonly byteSize: number;
  }[];
}

export interface AIReferentDocumentCheck {
  readonly id: string;
  readonly status: "pending" | "checking" | "passed" | "failed";
  readonly reviewerKeys: readonly string[];
  readonly detail: string;
}

export interface AIReferentCommentAudio {
  readonly id: string;
  readonly contentType: string;
  readonly durationMs: number;
  readonly byteSize: number;
}

export interface AIReferentEvent {
  readonly id: string;
  readonly eventType: string;
  readonly actorUserId?: string | null;
  readonly actorName: string;
  readonly fromStatus?: AIReferentStatus | null;
  readonly toStatus?: AIReferentStatus | null;
  readonly comment: string;
  readonly audio?: AIReferentCommentAudio | null;
  readonly recipientId?: string | null;
  readonly createdAt: string;
}

export interface AIReferentLetter {
  readonly mailingRecipients?: readonly AIReferentMailingRecipient[] | null;
  readonly retryBlockReason?: string;
  readonly submissionBlockReason?: string;
  readonly documentCheck?: AIReferentDocumentCheck | null;
  readonly finalPdfFileId?: string | null;
  readonly canDelete?: boolean;
  readonly canReplaceDocument?: boolean;
  readonly initialReviewerUserId?: string | null;
  readonly finalReviewerUserId?: string | null;
  readonly finalReviewerName?: string | null;
  readonly deliveryError?: string;
  readonly id: string;
  readonly displayNumber?: string | null;
  readonly outgoingNumber?: number | null;
  readonly yearSuffix?: string | null;
  readonly subject: string;
  readonly recipientOrganization: string;
  readonly recipientAddress: string;
  readonly route: AIReferentRoute;
  readonly note: string;
  readonly status: AIReferentStatus;
  readonly workflowKind: AIReferentWorkflowKind;
  readonly source: AIReferentSource;
  readonly createdByUserId: string;
  readonly createdByName: string;
  readonly reviewerUserId?: string | null;
  readonly reviewerName?: string | null;
  readonly revision: number;
  readonly sentAt?: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly attachments: readonly WorkspaceAttachment[];
  readonly events: readonly AIReferentEvent[];
  readonly availableActions: readonly AIReferentAction[];
  readonly canEdit: boolean;
}

export type AIReferentParticipation = "all" | "mine";

export interface AIReferentRegistry {
  readonly participation?: AIReferentParticipation;
  readonly letters: readonly AIReferentLetter[];
  readonly totalCount: number;
  readonly pendingReviewCount: number;
  readonly readyCount: number;
  readonly sentCount: number;
  readonly signedCount: number;
}

export interface AIReferentRecipient {
  readonly id: string;
  readonly name: string;
  readonly categoryKey: "ministries" | "agencies" | "committees" | "other" | "international";
  readonly addresses: readonly string[];
  readonly route: AIReferentRoute;
  readonly addressBookOrganization: string;
}

export interface AIReferentRecipientRegistry {
  readonly entries: readonly AIReferentRecipient[];
  readonly totalCount: number;
  readonly updatedAt: string | null;
}

export interface AIReferentManualRecipientInput {
  readonly name: string;
  readonly address: string;
  readonly categoryKey: AIReferentRecipient["categoryKey"];
}

export interface AIReferentLetterInput {
  readonly mailingRecipients?: readonly AIReferentMailingRecipientInput[];
  readonly workflowKind?: AIReferentWorkflowKind;
  readonly finalReviewerUserId?: string | null;
  readonly operationId?: string;
  readonly subject: string;
  readonly recipientOrganization: string;
  readonly recipientAddress: string;
  readonly route: AIReferentRoute;
  readonly note: string;
  readonly reviewerUserId?: string | null;
}

export type AIReferentPacketKind = "incoming" | "outgoing" | "archive" | "journal";
export interface AIReferentPacketFile {
  readonly id: string;
  readonly name: string;
  readonly byteSize: number;
  readonly sha256: string;
  readonly source: "packet" | "attachment";
  readonly createdAt: string;
}
export interface AIReferentArchiveLetter {
  readonly id: string;
  readonly displayNumber: string;
  readonly subject: string;
  readonly senderName: string;
  readonly recipientOrganization: string;
  readonly route: string;
  readonly status: string;
  readonly sentAt?: string | null;
}
export interface AIReferentJournalFile {
  readonly id: string;
  readonly ownerId: string;
  readonly name: string;
  readonly byteSize: number;
  readonly createdAt: string;
}

export type AIReferentIncomingSource = "exat" | "webmail" | "import";

export type IncomingDocumentFilter = "all" | "unassigned" | "active" | "review" | "completed" | "overdue";
export type DocumentRegistryDirection = "incoming" | "outgoing";

export interface IncomingDocumentExecution {
  readonly taskId: string;
  readonly status: TaskStatus;
  readonly dueAt: string | null;
  readonly assigneeId: string;
  readonly assigneeName: string;
  readonly authorId: string;
}

export interface IncomingDocument {
  readonly id: string;
  readonly revision: number;
  readonly direction?: DocumentRegistryDirection;
  readonly number: string;
  readonly subject: string;
  readonly sender: string;
  readonly receivedAt: string | null;
  /** Registration timestamp supplied by the source; never inferred from import time. */
  readonly registeredAt?: string | null;
  readonly registrationDate?: string | null;
  /** First persisted in Workspace; unchanged by later source synchronizations. */
  readonly addedAt?: string | null;
  readonly source: string;
  readonly filesExpected: boolean;
  readonly execution: IncomingDocumentExecution | null;
  readonly canAssign: boolean;
  readonly canOpenTask: boolean;
}

export interface IncomingDocumentFile {
  readonly id: string;
  readonly name: string;
  readonly byteSize: number;
  readonly sha256: string;
}

export interface IncomingDocumentDetail {
  readonly document: IncomingDocument;
  readonly files: readonly IncomingDocumentFile[];
  readonly executionDetail?: IncomingExecutionDetail | null;
}

export interface IncomingExecutionDetail {
  readonly description: string;
  readonly resultText: string | null;
  readonly coAssigneeIds: readonly string[];
  readonly latestReturn: NonNullable<WorkspaceTask["latestReturn"]> | null;
  readonly files: readonly WorkspaceAttachment[];
  readonly canSubmit: boolean;
  readonly canAccept: boolean;
  readonly canReturn: boolean;
}

export interface IncomingDocumentPage {
  readonly documents: readonly IncomingDocument[];
  readonly total: number;
  readonly offset: number;
  readonly limit: number;
  readonly canRegister?: boolean;
}

export interface DocumentRegistryRegistration {
  readonly operationId: string;
  readonly direction: DocumentRegistryDirection;
  readonly number: string;
  readonly subject: string;
  readonly counterparty: string;
  readonly registrationDate: string;
}

export interface IncomingDocumentAssign {
  readonly operationId: string;
  readonly expectedRevision: number;
  readonly instruction: string;
  readonly assigneeId: string;
  readonly coAssigneeIds: readonly string[];
  readonly fileIds: readonly string[];
  readonly dueAt: string;
}

export type EdoIncomingStatus = null | 1 | 2 | 3;
export type EdoIncomingFilter = "unread" | "in_progress" | "completed" | "confirmed";

export interface EdoIncomingAssignment {
  readonly user_id: number;
  readonly employee_id: string | null;
  readonly queue: number;
  readonly assigned_at_legacy: string | null;
  readonly viewed: boolean;
}

export interface EdoIncomingAttachment {
  readonly id: string;
  readonly name: string;
  readonly size: number;
}

export interface EdoIncomingLetter {
  readonly id: number;
  readonly version: number;
  readonly status: EdoIncomingStatus;
  readonly in_num: string | null;
  readonly in_date: string | null;
  readonly out_num: string | null;
  readonly out_date: string | null;
  readonly organization: string | null;
  readonly region: string | null;
  readonly description: string | null;
  readonly deadline: string | null;
  readonly deadline2: string | null;
  readonly type: string | null;
  readonly comment: string | null;
  readonly result: string | null;
  readonly result_time: string | null;
  readonly legacy_dates_timezone: string;
  readonly assignments: readonly EdoIncomingAssignment[];
  readonly attachments: readonly EdoIncomingAttachment[];
  readonly overdue: boolean | null;
}

export type EdoVisibility = "assigned" | "departments" | "all";

export interface EdoAccessRule {
  readonly userId: string;
  readonly mode: EdoVisibility;
  readonly departmentIds: readonly string[];
  readonly revision: number;
  readonly editable: boolean;
}

export interface EdoAccessConfiguration {
  readonly rules: readonly EdoAccessRule[];
  readonly departments: readonly { readonly id: string; readonly name: string }[];
}

export interface EdoEmployeeSyncStatus {
  readonly enabled: boolean;
  readonly configured: boolean;
  readonly entries: readonly {
    readonly userId: string;
    readonly name: string;
    readonly status: "pending" | "synced" | "retry" | "conflict";
    readonly revision: number;
    readonly deliveredRevision: number;
    readonly edoUserId: number | null;
    readonly attempts: number;
    readonly lastErrorCode: string | null;
    readonly lastSyncedAt: string | null;
  }[];
}

export interface EdoAccessUpdate {
  readonly expectedRevision: number;
  readonly mode: EdoVisibility;
  readonly departmentIds: readonly string[];
}

export interface EdoIncomingPage {
  readonly data: readonly EdoIncomingLetter[];
  readonly meta: { readonly page: number; readonly limit: number; readonly total: number };
  readonly deadline_timezone_verified: boolean;
  readonly visibility?: EdoVisibility;
}

export interface EdoIncomingDetail {
  readonly data: EdoIncomingLetter;
  readonly deadline_timezone_verified: boolean;
  readonly visibility?: EdoVisibility;
}

export interface AIReferentIncomingLetter {
  readonly id: string;
  readonly agentId: string;
  readonly externalId: string;
  readonly sequenceNumber: string;
  readonly platformIncomingNumber: string;
  readonly senderLetterNumber: string;
  readonly platformIncomingDate?: string | null;
  readonly platformOutgoingDate?: string | null;
  readonly receivedAt?: string | null;
  readonly processedAt?: string | null;
  readonly registeredAt?: string | null;
  readonly senderOrganization: string;
  readonly senderPerson: string;
  readonly subject: string;
  readonly responsibleExternalId: string;
  readonly responsibleDisplayName: string;
  readonly responsibleUserId?: string | null;
  readonly responsibleUserName?: string | null;
  readonly urgency: string;
  readonly hasAttachments: boolean;
  readonly attachmentsCount: number;
  readonly mainDocumentFilename: string;
  readonly platformRecordId: string;
  readonly status: string;
  readonly fallbackUsed: boolean;
  readonly errorMessage: string;
  readonly source: AIReferentIncomingSource;
  readonly revision: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AIReferentJournal {
  readonly available: boolean;
  readonly fileName?: string | null;
  readonly byteSize?: number | null;
  readonly sha256?: string | null;
  readonly updatedAt?: string | null;
  readonly agentName?: string | null;
}

export type AIReferentReviewerKey = "askar" | "bobur" | "umid" | "davronbek";

export interface AIReferentReviewerBinding {
  readonly key: AIReferentReviewerKey;
  readonly label: string;
  readonly suggestedUsername: string;
  readonly userId: string | null;
  readonly username: string;
  readonly fullName: string;
  readonly telegramId: string | null;
  readonly enabled: boolean;
  readonly accountActive: boolean;
  readonly canApprove: boolean;
}

export type AIReferentIncomingMode = "none" | "assigned" | "all";
export type AIReferentIncomingRuleMode = "default" | AIReferentIncomingMode;

export interface AIReferentIncomingResponsible {
  readonly agentId: string;
  readonly externalId: string;
}

export interface AIReferentIncomingAccessRule {
  readonly userId: string;
  readonly mode: AIReferentIncomingRuleMode;
  readonly effectiveMode: AIReferentIncomingMode;
  readonly responsibles: readonly AIReferentIncomingResponsible[];
  readonly revision: number;
}

export interface AIReferentIncomingAccess {
  readonly rules: readonly AIReferentIncomingAccessRule[];
  readonly responsibles: readonly (AIReferentIncomingResponsible & { readonly displayName: string })[];
}

export interface AIReferentIncomingAccessUpdate {
  readonly expectedRevision: number;
  readonly mode: AIReferentIncomingRuleMode;
  readonly responsibles: readonly AIReferentIncomingResponsible[];
}

export interface AIReferentVisibility {
  readonly incomingMode: AIReferentIncomingMode;
  readonly canViewJournals: boolean;
  readonly canManageVisibility: boolean;
  readonly revision: number;
}

export interface AIReferentConfiguration {
  readonly revision: number;
  readonly updatedAt: string;
  readonly reviewers: readonly AIReferentReviewerBinding[];
  readonly runtimes: readonly {
    readonly agentId: string;
    readonly agentName: string;
    readonly appliedRevision: number | null;
    readonly appliedAt: string | null;
    readonly lastSeenAt: string;
    readonly error: string | null;
  }[];
}

export interface AIReferentAuthorityStatus {
  readonly mailingEnabled?: boolean;
  readonly writable: boolean;
  readonly mode: "legacy" | "online" | "replay_required";
  readonly leaseUntil: string | null;
  readonly detail: string;
}

export interface AIReferentConfigurationUpdate {
  readonly expectedRevision: number;
  readonly reviewers: readonly {
    readonly key: AIReferentReviewerKey;
    readonly username: string;
    readonly telegramId: string | null;
    readonly enabled: boolean;
  }[];
}

export type TelegramBotKey = "ai_referent" | "hisobot" | "takliflar" | "hudud_rating" | "ai_news_reader" | "workspace_notifications";

export interface WorkspaceNoticeTarget {
  readonly section: WorkspaceSection;
  readonly entityId: string;
}

export interface TelegramBotDescriptor {
  readonly key: TelegramBotKey;
  readonly label: string;
  readonly connected: boolean;
}

export interface TelegramAccessPerson {
  readonly userId: string;
  readonly username: string;
  readonly fullName: string;
  readonly jobTitle: string | null;
  readonly departmentId?: string | null;
  readonly telegramId: string | null;
  readonly verified: boolean;
  readonly verificationSource: string | null;
  readonly botKeys: readonly TelegramBotKey[];
  readonly hisobotScope: "central" | "hudud" | null;
  readonly hisobotRegion: string | null;
  readonly hisobotReportRequired: boolean;
  readonly hisobotManager: boolean;
  readonly revision: number;
}

export interface TelegramAccessRegistry {
  readonly bots: readonly TelegramBotDescriptor[];
  readonly people: readonly TelegramAccessPerson[];
}

export interface TelegramAccessUpdate {
  readonly telegramId: string | null;
  readonly botKeys: readonly TelegramBotKey[];
  readonly hisobotScope: "central" | "hudud" | null;
  readonly hisobotRegion: string | null;
  readonly hisobotReportRequired: boolean;
  readonly hisobotManager: boolean;
  readonly expectedRevision: number;
}

export interface HisobotReport {
  readonly id: string;
  readonly userId: string | null;
  readonly telegramId: string;
  readonly employeeKey: string;
  readonly fullName: string;
  readonly position: string;
  readonly reportScope: "central" | "hudud";
  readonly regionName: string | null;
  readonly reportDate: string;
  readonly content: string;
  readonly submittedAt: string;
  readonly isLate: boolean;
  readonly source: "telegram" | "workspace";
}

export interface HisobotUnitReport {
  readonly id: string;
  readonly departmentId: string;
  readonly departmentName: string;
  readonly reporterTelegramId: string;
  readonly reporterEmployeeKey: string;
  readonly reporterName: string;
  readonly reporterPosition: string;
  readonly reportScope: "central" | "hudud";
  readonly regionName: string | null;
  readonly coveredTelegramIds: readonly string[];
  readonly reportDate: string;
  readonly content: string;
  readonly submittedAt: string;
  readonly isLate: boolean;
  readonly source: "telegram" | "workspace";
}

export interface HisobotUnit {
  readonly id: string;
  readonly name: string;
  readonly isLead: boolean;
  readonly memberCount: number;
}

export interface HisobotActivityDraft {
  readonly reportDate: string;
  readonly generatedAt: string;
  readonly seenAt: string | null;
  readonly content: string;
  readonly activityCount: number;
  readonly omittedCount: number;
}

export interface HisobotProfile {
  readonly telegramId: string;
  readonly fullName: string;
  readonly position: string;
  readonly reportScope: "central" | "hudud";
  readonly regionName: string | null;
  readonly reportRequired: boolean;
  readonly dayRequired: boolean;
  readonly canManageReportingDays: boolean;
  readonly managementAccess: boolean;
  readonly absenceKind: "vacation" | "sick_leave" | "personal_time" | null;
  readonly today: string;
  readonly canSubmit: boolean;
  readonly canSubmitUnit?: boolean;
  readonly windowOpensAt: string;
  readonly windowClosesAt: string;
  readonly deadlineAt: string;
  readonly isOverdue: boolean;
  readonly todayReport: HisobotReport | null;
  readonly unit?: HisobotUnit | null;
  readonly todayUnitReport?: HisobotUnitReport | null;
  readonly coveredByReport?: boolean;
  readonly activityDraft?: HisobotActivityDraft | null;
}

export interface HisobotReportingDay {
  readonly reportDate: string;
  readonly forceRequired: boolean;
  readonly required: boolean;
}

export interface AIReferentIncomingRegistry {
  readonly letters: readonly AIReferentIncomingLetter[];
  readonly totalCount: number;
  readonly filteredCount: number;
  readonly registeredCount: number;
  readonly attentionCount: number;
  readonly withAttachmentsCount: number;
  readonly lastSyncAt?: string | null;
  readonly journal: AIReferentJournal;
}

export type TaskStatus =
  | "new"
  | "in_progress"
  | "awaiting_review"
  | "completed"
  | "overdue"
  | "cancelled";

export type TaskParticipantRole = "co_assignee" | "observer";

export interface TaskParticipant {
  readonly userId: string;
  readonly role: TaskParticipantRole;
}

export interface TaskChecklistItem {
  readonly id: string;
  readonly title: string;
  readonly isCompleted: boolean;
  readonly sortOrder: number;
  readonly createdByUserId: string;
  readonly completedByUserId?: string | null;
  readonly completedAt?: string | null;
  readonly createdAt: string;
}

export interface TaskComment {
  readonly id: string;
  readonly authorUserId: string;
  readonly body: string;
  readonly createdAt: string;
  readonly editedAt?: string | null;
  readonly reactions?: readonly MessageReaction[];
}

export interface TaskDependency {
  readonly dependsOnTaskId: string;
  readonly dependencyKind: "blocks" | "relates";
  readonly title: string;
  readonly status: TaskStatus;
}

export interface TaskCycle {
  readonly id: string;
  readonly title: string;
  readonly scheduleKind: "daily" | "weekly" | "monthly" | "calendar";
  readonly interval: number;
  readonly calendarRule?: "weekdays" | "month_days" | null;
  readonly weekdays?: readonly number[];
  readonly monthDays?: readonly number[];
  readonly timezone: string;
  readonly nextRunAt?: string | null;
  readonly isEnabled: boolean;
}

export interface TaskReturn {
  readonly reasonCode: string;
  readonly reasonText?: string | null;
  readonly actorUserId: string;
  readonly createdAt: string;
}

export interface WorkspaceTask {
  readonly id: string;
  readonly title: string;
  readonly incomingDocumentId?: string | null;
  readonly description?: string;
  readonly project: string;
  readonly projectId?: string | null;
  readonly authorId: string;
  readonly assigneeId: string;
  readonly dueLabel: string;
  readonly startsAt?: string | null;
  readonly dueAt?: string | null;
  readonly status: TaskStatus;
  readonly priority: "low" | "normal" | "high" | "urgent";
  readonly checklistDone: number;
  readonly checklistTotal: number;
  readonly sourceMessageId?: string | null;
  readonly calendarEventId?: string | null;
  readonly resultText?: string | null;
  readonly parentTaskId?: string | null;
  readonly parentTaskTitle?: string | null;
  readonly chatId?: string | null;
  readonly latestReturn?: TaskReturn | null;
  readonly efficiencyExcluded?: boolean;
  readonly deadlineRequests?: readonly TaskDeadlineRequest[];
  readonly participants: readonly TaskParticipant[];
  readonly checklist: readonly TaskChecklistItem[];
  readonly comments: readonly TaskComment[];
  readonly dependencies: readonly TaskDependency[];
  readonly cycle?: TaskCycle | null;
}

export interface TaskHistoryEvent {
  readonly id: string;
  readonly kind: string;
  readonly occurredAt: string;
  readonly actorUserId?: string | null;
  readonly actorName?: string | null;
  readonly oldDueAt?: string | null;
  readonly dueAt?: string | null;
  readonly oldStatus?: string | null;
  readonly status?: string | null;
  readonly reasonCode?: string | null;
  readonly reason?: string | null;
}

export interface TaskHistoryPage {
  readonly events: readonly TaskHistoryEvent[];
  readonly historyComplete: boolean;
  readonly nextOffset?: number | null;
}

export interface TaskDeadlineRequest {
  readonly id: string;
  readonly messageId: string;
  readonly requesterUserId: string;
  readonly oldDueAt: string;
  readonly proposedDueAt: string;
  readonly reason: string;
  readonly status: "pending" | "approved" | "rejected" | "superseded";
  readonly decidedByUserId?: string | null;
  readonly decidedAt?: string | null;
  readonly createdAt: string;
}

export interface TaskCycleInput {
  readonly title: string;
  readonly scheduleKind: "daily" | "weekly" | "monthly" | "calendar";
  readonly interval: number;
  readonly calendarRule?: "weekdays" | "month_days" | null;
  readonly weekdays?: readonly number[];
  readonly monthDays?: readonly number[];
  readonly timezone?: string;
  readonly nextRunAt?: string | null;
  readonly isEnabled?: boolean;
}

export interface WorkspaceTaskCreateInput {
  readonly title: string;
  readonly description?: string;
  readonly project?: string;
  readonly projectId?: string | null;
  readonly planIds?: readonly string[] | null;
  readonly assigneeId: string;
  readonly sourceMessageId?: string;
  readonly calendarEventId?: string;
  readonly parentTaskId?: string;
  readonly priority?: WorkspaceTask["priority"];
  readonly dueAt?: string;
  readonly participants?: readonly {
    readonly userId: string;
    readonly role: TaskParticipantRole;
  }[];
  readonly checklist?: readonly { readonly title: string }[];
  readonly dependencies?: readonly {
    readonly dependsOnTaskId: string;
    readonly dependencyKind: "blocks" | "relates";
  }[];
  readonly cycle?: TaskCycleInput | null;
}

export interface WorkspaceTaskUpdateInput {
  readonly title: string;
  readonly description: string;
  readonly project: string;
  readonly projectId?: string | null;
  /** Omitted/null preserves links; an empty array removes all plan links. */
  readonly planIds?: readonly string[] | null;
  readonly assigneeId: string;
  readonly priority: WorkspaceTask["priority"];
  readonly dueAt?: string | null;
}

/** Pending imports may wait for the chair to select a primary assignee. */
export type TaskProposalDraft = Omit<WorkspaceTaskCreateInput, "assigneeId"> & { readonly assigneeId?: string | null };

export interface TaskProposal {
  readonly id: string;
  readonly creatorUserId: string;
  readonly authorUserId: string;
  readonly status: "pending" | "approved" | "rejected" | "cancelled";
  readonly task: TaskProposalDraft;
  readonly taskId: string | null;
  readonly reason: string;
  readonly createdAt: string;
  readonly decidedAt: string | null;
  readonly importBatchId?: string | null;
  readonly importSourceKey?: string | null;
}

export interface TaskProposalWrite {
  readonly requestId: string;
  readonly authorUserId: string;
  readonly task: WorkspaceTaskCreateInput;
}

export interface TaskProposalContext {
  readonly chairmanAuthorId: string | null;
}

export interface TaskProposalImportContext {
  readonly canImport: boolean;
  readonly chairUserId: string | null;
  readonly chairName: string | null;
  readonly configurationError: string | null;
}

export interface TaskProposalImportRow {
  readonly sourceKey: string;
  readonly numberHint: string;
  readonly title: string;
  readonly description: string;
  readonly assigneeHint: string;
  readonly coexecutorHints: readonly string[];
  readonly dueDateHint: string | null;
  readonly dueAtHint: string | null;
  readonly deadlineText: string;
  readonly note: string;
  readonly warnings: readonly string[];
}

export interface TaskProposalImportPreview {
  readonly sourceName: string;
  readonly rows: readonly TaskProposalImportRow[];
}

export interface TaskProposalImportWrite {
  readonly requestId: string;
  readonly authorUserId: string;
  readonly sourceName: string;
  readonly items: readonly { readonly sourceKey: string; readonly task: TaskProposalDraft }[];
}

export interface TaskProposalImportResult {
  readonly batchId: string;
  readonly proposals: readonly TaskProposal[];
  readonly reused: boolean;
}

export interface TaskProjectOption {
  readonly id: string;
  readonly code: string;
  readonly title: string;
}

export interface TaskPlan {
  readonly id: string;
  readonly title: string;
  readonly kind: "work" | "regional" | "other";
  readonly periodStart: string | null;
  readonly periodEnd: string | null;
  readonly ownerUserId: string;
  readonly status: "active" | "completed";
  readonly createdByUserId: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly taskIds: readonly string[];
}

export interface TaskPlanWrite {
  readonly title: string;
  readonly kind: TaskPlan["kind"];
  readonly periodStart?: string | null;
  readonly periodEnd?: string | null;
  readonly ownerUserId?: string | null;
}

export interface TaskPlanImportRow {
  readonly title: string;
  readonly source: string;
  readonly warning: string | null;
  readonly assigneeHint?: string | null;
  readonly coexecutorsHint?: string | null;
  readonly groupKey?: string | null;
  readonly dueDateHint?: string | null;
  readonly deadlineText?: string | null;
  readonly mechanismItems?: readonly string[];
  readonly completedWorkText?: string | null;
  readonly originalTitle?: string | null;
  readonly responsibleText?: string | null;
  readonly executorsText?: string | null;
  readonly section?: string | null;
  readonly greenCompletion?: boolean;
  readonly deadlineNeedsReview?: boolean;
}

export interface TaskPlanImportPreview {
  readonly suggestedTitle: string;
  readonly rows: readonly TaskPlanImportRow[];
  readonly annualWorkPlan?: boolean;
}

export interface TaskPlanImportItem {
  readonly title: string;
  readonly source: string;
  readonly mode: "create" | "link";
  readonly assigneeId?: string | null;
  readonly coAssigneeIds?: readonly string[];
  readonly observerIds?: readonly string[];
  readonly dueAt?: string | null;
  readonly taskId?: string | null;
  readonly description?: string;
  readonly checklist?: readonly string[];
  readonly historicalCompleted?: boolean;
}

export interface TaskPlanImportConfirm {
  readonly operationId: string;
  readonly plan: TaskPlanWrite;
  readonly items: readonly TaskPlanImportItem[];
  readonly annualWorkPlan?: boolean;
}

export type EfficiencyHistoryCompleteness = "complete" | "partial" | "unavailable";

export interface EfficiencyHistoryPoint {
  readonly period: string;
  readonly percentage?: number | null;
  readonly onTimeCount: number;
  readonly eligibleCount: number;
  readonly historyCompleteness: EfficiencyHistoryCompleteness;
}

export interface EmployeeEfficiency {
  readonly userId: string;
  readonly name: string;
  readonly jobTitle: string;
  readonly avatarVersion?: string | null;
  readonly period: string;
  readonly timezone: string;
  readonly percentage?: number | null;
  readonly onTimeCount: number;
  readonly eligibleCount: number;
  readonly overdueCount: number;
  readonly awaitingReviewCount: number;
  readonly noDueDateCount: number;
  readonly returnedForRevisionCount: number;
  readonly excludedCount: number;
  readonly sampleSize: number;
  readonly methodologyVersion: string;
  readonly trackingStartedAt: string;
  readonly historyCompleteness: EfficiencyHistoryCompleteness;
  readonly smallSample: boolean;
  readonly history: readonly EfficiencyHistoryPoint[];
}

export interface EfficiencyOverview {
  readonly period: string;
  readonly timezone: string;
  readonly methodologyVersion: string;
  readonly trackingStartedAt: string;
  readonly currentUserId: string;
  readonly employees: readonly EmployeeEfficiency[];
}

export interface PersonalEfficiencyTask {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly dueAt: string | null;
  readonly updatedAt: string;
  readonly onTimeCount: number;
  readonly overdueCount: number;
  readonly excludedCount: number;
  readonly returnedForRevisionCount: number;
}

export interface PersonalEfficiency {
  readonly employee: EmployeeEfficiency;
  readonly taskDetailsVisible: boolean;
  readonly workload: Readonly<Record<"new" | "inProgress" | "awaitingReview" | "completed", number>>;
  readonly recentTasks: readonly PersonalEfficiencyTask[];
  readonly impactTasks: readonly PersonalEfficiencyTask[];
  readonly impactTaskCount: number;
}

export type TaskReturnReason =
  | "incomplete_result"
  | "requirements_not_met"
  | "corrections_required"
  | "other";

export type TaskEfficiencyExclusionReason =
  | "cancelled"
  | "external_dependency"
  | "requirements_changed"
  | "duplicate"
  | "other";

export type ProjectStage = "start" | "preparation" | "approval" | "success" | "failure";
export type ProjectStatus = "new" | "in_progress" | "completed";

export interface ProjectStageAction {
  readonly id: string;
  readonly actorUserId: string;
  readonly fromStage?: ProjectStage | null;
  readonly toStage: ProjectStage;
  readonly action: "created" | "moved";
  readonly comment?: string | null;
  readonly createdAt: string;
}

export interface WorkspaceProject {
  readonly id: string;
  readonly code: string;
  readonly title: string;
  readonly description: string;
  readonly managerUserId: string;
  readonly startDate?: string | null;
  readonly endDate?: string | null;
  readonly budget: number;
  readonly spentBudget: number;
  readonly remainingBudget: number;
  readonly currency: "UZS" | "USD" | "EUR";
  readonly status: ProjectStatus;
  readonly stage: ProjectStage;
  readonly createdByUserId: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly canEdit: boolean;
  readonly canMove: boolean;
  readonly chatId?: string | null;
  readonly history: readonly ProjectStageAction[];
}

export interface ProjectInput {
  readonly chatIconKey?: ChatAvatarIconKey | null;
  readonly code: string;
  readonly title: string;
  readonly description: string;
  readonly managerUserId: string;
  readonly startDate?: string | null;
  readonly endDate?: string | null;
  readonly budget: number;
  readonly spentBudget: number;
  readonly currency: "UZS" | "USD" | "EUR";
}

export interface ProjectHubProject {
  readonly id: string;
  readonly chatId?: string | null;
  readonly code: string;
  readonly title: string;
  readonly description: string;
  readonly managerUserId: string;
  readonly responsibleUserIds: readonly string[];
  readonly approverUserIds: readonly string[];
  /** null/omitted: legacy route; []: chairman directly; otherwise sequential deputies. */
  readonly paymentApproverUserIds?: readonly string[] | null;
  readonly startDate?: string | null;
  readonly endDate?: string | null;
  readonly budget: number;
  readonly currency: "UZS" | "USD" | "EUR";
  readonly accessStatus: "open" | "closed";
  readonly lifecycleStatus: "active" | "completed";
  readonly approvedAmount: number;
  readonly canEdit: boolean;
  readonly createdByUserId: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type ProjectHubProjectInput = Pick<ProjectHubProject,
  "code" | "title" | "description" | "managerUserId" | "responsibleUserIds" |
  "approverUserIds" | "startDate" | "endDate" | "budget" | "currency" |
  "accessStatus" | "lifecycleStatus" | "paymentApproverUserIds"> & { readonly chatIconKey?: ChatAvatarIconKey | null };

export interface ProjectHubWorkstream {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly description: string;
  readonly startDate?: string | null;
  readonly endDate?: string | null;
  readonly sortOrder: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type ProjectHubWorkstreamInput = Pick<ProjectHubWorkstream, "title" | "description" | "startDate" | "endDate">;

export interface ProjectHubItemAction {
  readonly actorUserId: string;
  readonly action: "status" | "comment";
  readonly fromStatus?: ProjectHubItem["status"] | null;
  readonly toStatus?: ProjectHubItem["status"] | null;
  readonly comment?: string | null;
  readonly createdAt: string;
}

export interface ProjectHubItem {
  readonly schedulePending?: boolean;
  readonly id: string;
  readonly projectId: string;
  readonly workstreamId: string;
  readonly kind: "task" | "event";
  readonly title: string;
  readonly description: string;
  readonly startsAt?: string | null;
  readonly dueAt?: string | null;
  readonly budget: number;
  readonly status: "planned" | "active" | "completed" | "rejected" | "cancelled";
  readonly assigneeUserIds: readonly string[];
  readonly calendarEventId?: string | null;
  readonly createdByUserId: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly requestCount: number;
  readonly approvedRequestCount: number;
  readonly actions: readonly ProjectHubItemAction[];
}

export type ProjectHubItemInput = Pick<ProjectHubItem,
  "workstreamId" | "kind" | "title" | "description" | "startsAt" | "dueAt" | "budget" | "assigneeUserIds">;

export interface ProjectHubRequestAction {
  readonly actorUserId: string;
  readonly action: "submit" | "approve" | "reject";
  readonly step: number;
  readonly comment?: string | null;
  readonly createdAt: string;
}

export interface ProjectHubRequest {
  readonly id: string;
  readonly projectId: string;
  readonly projectTitle: string;
  readonly itemId: string;
  readonly itemTitle: string;
  readonly title: string;
  readonly purpose: string;
  readonly amount: number;
  readonly currency: string;
  readonly status: "draft" | "pending" | "approved" | "rejected";
  readonly approverUserIds: readonly string[];
  readonly currentStep: number;
  readonly approvalDueAt?: string | null;
  readonly requesterUserId: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly canDecide: boolean;
  readonly actions: readonly ProjectHubRequestAction[];
  readonly attachments: readonly WorkspaceAttachment[];
}

export interface ProjectHubOverview {
  readonly projects: readonly ProjectHubProject[];
  readonly pagination?: ProjectHubPagination;
  readonly portfolio?: ProjectHubPortfolioSummary;
  readonly summaries?: readonly ProjectHubProjectSummary[];
  readonly detailProjectId?: string | null;
  readonly canImportDocuments?: boolean;
  readonly canCreate?: boolean;
  readonly canAdmin?: boolean;
  readonly canWrite?: boolean;
  readonly workstreams: readonly ProjectHubWorkstream[];
  readonly items: readonly ProjectHubItem[];
  readonly requests: readonly ProjectHubRequest[];
}

export type {
  ProjectHubPageOptions, ProjectHubPagination, ProjectHubPortfolioBudget,
  ProjectHubPortfolioCounts, ProjectHubPortfolioDeadline, ProjectHubPortfolioMember,
  ProjectHubPortfolioSummary,
} from "./project-hub-page";

export type TripStage = "launch" | "deputy_approval" | "manager_approval" | "hr" | "approved" | "rejected";
export type TripStatus = "draft" | "running" | "needs_revision" | "approved" | "rejected" | "annulled";
export type TripAction = "submit" | "approve" | "return" | "reject" | "resubmit" | "move" | "withdraw" | "annul" | "complete"
  | "update_order_details"
  | "revise_order" | "approve_revision" | "complete_revision" | "cancel_revision";

export interface TripCertificateMark {
  readonly departurePlace: string;
  readonly departureDate: string | null;
  readonly arrivalPlace: string;
  readonly arrivalDate: string | null;
}

export interface TripCertificateState {
  readonly orderVersion: string;
  readonly revision: number;
  readonly marks: readonly TripCertificateMark[];
}

export type TripDocumentKind = "attachment" | "brief" | "brief-preview" | "order" | "order-preview" | "revision-brief" | "archived" | "certificate";

export interface TripDocumentVersion {
  readonly id: string;
  readonly kind: "order" | "resolution" | "brief";
  readonly number: string;
  readonly series: string;
  readonly issued: string;
  readonly createdAt: string;
}

export interface TripOrderInput {
  readonly orderNumber: string;
  readonly orderSeries: string;
  readonly orderPurpose: string;
  readonly orderDate?: string;
}

export interface TripActionHistory {
  readonly id: string;
  readonly actorUserId: string;
  readonly fromStage?: TripStage | null;
  readonly toStage: TripStage;
  readonly action: "created" | "deleted" | TripAction;
  readonly comment?: string | null;
  readonly createdAt: string;
}

export interface TripRequest {
  readonly hrProcessingRequired?: boolean;
  readonly hrProcessorUserId?: string | null;
  readonly hasResolution?: boolean;
  readonly resolutionAt?: string | null;
  readonly orderSeries?: string;
  readonly orderPurpose?: string;
  readonly orderManuallyRegistered?: boolean;
  readonly orderRevisionStage?: "chair" | "hr" | null;
  readonly orderRevisionHrUserId?: string | null;
  readonly documentVersions?: readonly TripDocumentVersion[];
  readonly id: string;
  readonly number: string;
  readonly requesterUserId: string;
  readonly workflowVersion?: number;
  readonly purpose: string;
  readonly destination: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly employeeIds: readonly string[];
  readonly briefText?: string;
  readonly briefFormat?: "manual" | "generated" | "edited";
  readonly briefFontSize?: number;
  readonly briefFontWeight?: "regular" | "bold";
  readonly expenseSource?: string;
  readonly briefAttachmentName?: string | null;
  readonly briefAttachmentType?: string | null;
  readonly briefAttachmentSize?: number | null;
  readonly originalSignatureConfirmed?: boolean;
  readonly hasEmployeeSignature?: boolean;
  readonly hasSignedBrief?: boolean;
  readonly orderNumber?: string | null;
  readonly orderIssuedAt?: string | null;
  readonly hasOrderPdf?: boolean;
  readonly hasTravelCertificate?: boolean;
  readonly canEditTravelCertificate?: boolean;
  readonly stage: TripStage;
  readonly stageLabel: string;
  readonly status: TripStatus;
  readonly statusLabel: string;
  readonly canEdit: boolean;
  readonly canDelete?: boolean;
  readonly allowedActions: readonly TripAction[];
  readonly chatId?: string | null;
  readonly actions: readonly TripActionHistory[];
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly finishedAt?: string | null;
}

export interface TripRequestInput {
  readonly chatIconKey?: ChatAvatarIconKey | null;
  readonly purpose: string;
  readonly destination: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly employeeIds: readonly string[];
  readonly briefText?: string;
  readonly briefFormat?: "manual" | "generated" | "edited";
  readonly briefFontSize?: number;
  readonly briefFontWeight?: "regular" | "bold";
  readonly expenseSource?: string;
}

export type ApprovalNodeKind =
  | "start"
  | "approval"
  | "condition"
  | "parallel"
  | "correction"
  | "end";

export interface ApprovalNodeData extends Record<string, unknown> {
  readonly label: string;
  readonly kind: ApprovalNodeKind;
  readonly detail: string;
}

export type ApprovalStatus =
  | "draft"
  | "running"
  | "needs_revision"
  | "approved"
  | "rejected"
  | "cancelled";

export interface ApprovalRequestVersion {
  readonly version: number;
  readonly title: string;
  readonly amount: number;
  readonly currency: string;
  readonly purpose: string;
  readonly details: PaymentRequestDetails;
  readonly attachmentIds: readonly string[];
  readonly editedByUserId: string;
  readonly changeReason: string;
  readonly changeComment?: string | null;
  readonly createdAt: string;
}

export interface ApprovalActionHistory {
  readonly action: string;
  readonly comment?: string | null;
  readonly actorUserId: string;
  readonly delegatedToUserId?: string | null;
  readonly nodeKey: string;
  readonly createdAt: string;
}

export interface ApprovalStage {
  readonly key: string;
  readonly label: string;
  readonly kind: string;
  readonly canAct: boolean;
}

export interface ApprovalDeadlineEvent {
  readonly id: string;
  readonly eventType: "reminder" | "overdue" | "escalation";
  readonly recipientUserId: string;
  readonly recipientRole: "approver" | "requester" | "process_owner";
  readonly nodeKey: string;
  readonly thresholdHours: number;
  readonly deadlineAt: string;
  readonly createdAt: string;
}

export interface ApprovalDeadlineControl {
  readonly status: "not_set" | "on_track" | "due_soon" | "overdue" | "finished";
  readonly remainingSeconds?: number | null;
  readonly reminderHoursBefore: readonly number[];
  readonly escalationAfterHours?: number | null;
  readonly nextEventAt?: string | null;
  readonly escalationAt?: string | null;
  readonly events: readonly ApprovalDeadlineEvent[];
}

export interface PaymentRequestDetails {
  readonly budgetArticleId?: string | null;
  readonly budgetArticleTitle?: string;
  readonly transferType?: "Гонорар (с расчетом)" | "Конвертация" | "Другие услуги" | null;
  readonly projectName: string;
  readonly projectCode: string;
  readonly projectId?: string | null;
  readonly workstreamId?: string | null;
  readonly projectItemId?: string | null;
  readonly calendarEventId?: string | null;
  readonly sourceAccount: string;
  readonly destinationAccount: string;
  readonly requestPriority: "normal" | "urgent";
  readonly deadline?: string | null;
  readonly comment: string;
  readonly tripPurpose: string;
  readonly tripStartDate?: string | null;
  readonly tripEndDate?: string | null;
  readonly employeeIds: readonly string[];
  readonly paymentPurpose?: "Мероприятия" | "Гонорары" | "Зарплаты" | "Перелеты" | "Оплата за услуги" | "Другие" | null;
  readonly paymentReason: string;
  readonly responsibleUserId?: string | null;
}

export interface PaymentProjectTargets {
  readonly budgetArticles?: readonly ProjectBudgetArticle[];
  readonly projects: readonly { readonly id: string; readonly code: string; readonly title: string;
    readonly paymentApproverUserIds?: readonly string[] | null;
    readonly accessStatus?: "open" | "closed";
    readonly lifecycleStatus?: "active" | "completed" }[];
  readonly workstreams: readonly { readonly id: string; readonly projectId: string; readonly title: string }[];
  readonly items: readonly { readonly id: string; readonly projectId: string; readonly workstreamId: string;
    readonly kind: "task" | "event"; readonly title: string }[];
}

export interface ApprovalRequestSummary {
  readonly id: string;
  readonly workflowId?: string;
  readonly number: string;
  readonly title: string;
  readonly amount: number;
  readonly currency: string;
  readonly status: ApprovalStatus;
  readonly statusLabel: string;
  readonly routeVariant?: "subsidy" | null;
  readonly paymentApprovalRoute?: readonly { readonly userId: string; readonly name: string }[] | null;
  readonly paymentApprovalStep?: number;
  readonly activeNodeKeys: readonly string[];
  readonly activeStages: readonly ApprovalStage[];
  readonly stageLabel: string;
  readonly requesterId: string;
  readonly responsibleUserId: string;
  readonly sourceTaskId?: string | null;
  readonly calendarEventId?: string | null;
  readonly purpose: string;
  readonly details: PaymentRequestDetails;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly revision: number;
  readonly versions: readonly ApprovalRequestVersion[];
  readonly actions: readonly ApprovalActionHistory[];
  readonly deadlineControl?: ApprovalDeadlineControl;
}

export interface WorkflowNodeDefinition {
  readonly id: string;
  readonly kind: ApprovalNodeKind;
  readonly label: string;
  readonly detail: string;
  readonly positionX: number;
  readonly positionY: number;
  readonly config: Readonly<Record<string, unknown>>;
}

export interface WorkflowEdgeDefinition {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly outcome: string;
  readonly label?: string | null;
  readonly condition: Readonly<Record<string, unknown>>;
  readonly sortOrder: number;
}

export interface WorkflowDefinition {
  readonly id: string;
  readonly name: string;
  readonly version: number;
  readonly status: string;
  readonly publishedVersion?: number | null;
  readonly formSchema: Readonly<Record<string, unknown>>;
  readonly nodes: readonly WorkflowNodeDefinition[];
  readonly edges: readonly WorkflowEdgeDefinition[];
}

export type ApprovalArchiveStatus = "completed" | "cancelled" | "finished";

export type ApprovalArchiveScope = "all" | "mine";

export interface ArchivePage<T> {
  readonly items: readonly T[];
  readonly total: number;
  readonly offset: number;
}

export type TripMapEntry = Pick<
  TripRequest,
  "id" | "number" | "status" | "destination" | "startDate" | "endDate" | "employeeIds"
>;

export interface PaymentArchiveYearTotal {
  readonly year: number;
  readonly status: "completed" | "cancelled";
  readonly currency: string;
  readonly amount: string;
}

export interface PaymentArchiveYears {
  readonly currentYear: number;
  readonly totals: readonly PaymentArchiveYearTotal[];
}

export interface ApprovalArchiveCounts {
  readonly completed: number;
  readonly cancelled: number;
}

export interface WorkspaceApprovalArchiveCounts {
  readonly payments: ApprovalArchiveCounts;
  readonly trips: ApprovalArchiveCounts;
}

export interface ApprovalRequestDetail {
  readonly request: ApprovalRequestSummary;
  readonly attachments: readonly WorkspaceAttachment[];
}

export interface ApprovalRequestLink {
  readonly id: string;
  readonly title: string;
  readonly number: string;
  readonly statusLabel: string;
  readonly stageLabel: string;
  readonly calendarEventId?: string | null;
  readonly details: Pick<PaymentRequestDetails, "projectId" | "workstreamId" | "projectItemId">;
}

export interface WorkspaceBootstrap {
  readonly personalPreferences: PersonalPreferences;
  readonly currentUser: WorkspacePerson;
  readonly moduleAccess: readonly EffectiveModuleAccess[];
  readonly canCreatePaymentRequests: boolean;
  /** Older APIs omit this capability, so bulk invitations remain hidden. */
  readonly canInviteCalendarAudience?: boolean;
  readonly canReopenCompletedTasks?: boolean;
  readonly ownerConsoleUrl?: string | null;
  readonly people: readonly WorkspacePerson[];
  readonly departments: readonly WorkspaceDepartment[];
  readonly positions: readonly WorkflowPosition[];
  readonly chats: readonly ChatSummary[];
  readonly messageHistoryPaged?: boolean;
  readonly messages: readonly ChatMessage[];
  readonly tasks: readonly WorkspaceTask[];
  readonly requests: readonly ApprovalRequestSummary[];
  readonly approvalArchiveCounts?: WorkspaceApprovalArchiveCounts | null;
  readonly linkedArchivedPayments?: readonly ApprovalRequestLink[] | null;
  readonly requestWorkflows?: readonly WorkflowDefinition[];
  readonly projects: readonly WorkspaceProject[];
  readonly tripRequests: readonly TripRequest[];
  readonly absenceRequests: readonly AbsenceRequest[];
  readonly presenceSummary: readonly PresenceSummaryItem[];
  /** Explicit open workday sessions; older servers omit the avatar signal. */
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

export interface DevelopmentSession {
  readonly accessToken: string;
  readonly tokenType: "bearer";
  readonly user: WorkspacePerson;
}

export interface AuthenticationSession {
  readonly accessToken: string;
  readonly refreshToken?: string;
  readonly csrfToken?: string;
  readonly tokenType: "bearer";
  readonly expiresIn: number;
  readonly user: WorkspacePerson;
}

export interface InvitationResult {
  readonly id: string;
  readonly username: string;
  readonly fullName: string;
  readonly role: string;
  readonly inviteToken: string;
  readonly expiresAt: string;
}

export interface PasswordResetResult {
  readonly id: string;
  readonly username: string;
  readonly resetToken: string;
  readonly resetTotp: boolean;
  readonly expiresAt: string;
}

export interface TotpSetup {
  readonly secret: string;
  readonly otpauthUri: string;
}

export interface SessionSummary {
  readonly id: string;
  readonly deviceLabel: string;
  readonly createdAt: string;
  readonly lastSeenAt: string;
  readonly expiresAt: string;
  readonly current: boolean;
}

export interface DesktopRelease {
  readonly version: string;
  readonly title: string;
  readonly notes: readonly string[];
  readonly fileName: string;
  readonly sha512: string;
  readonly sizeBytes: number;
  readonly uploadedAt: string;
  readonly publishedAt: string | null;
}

export interface DesktopUpdatePolicy {
  readonly publishedVersion: string | null;
  readonly minimumVersion: string | null;
  readonly mandatory: boolean;
  readonly updatedAt: string | null;
  readonly release: DesktopRelease | null;
}
export type { HiringFields, HiringSignatureBox, HiringSummary, HiringDetail, HiringRegistry,
  HiringActionName, HiringActionRequest, HiringDocumentKind, IdentityRecognition } from "./hr-hiring";
export type { ReleaseReadState, ReleaseReadInput } from "./release-history";
