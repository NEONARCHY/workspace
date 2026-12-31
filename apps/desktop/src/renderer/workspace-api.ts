import { formatInterfaceMessage, translateText } from "@yuksalish/i18n";
import type { AnnualReport, AnnualReportOverview, MonthlyOverview, MonthlyCycle, MonthlyCalendarDay, MonthlyReport } from "@yuksalish/contracts";
import { assertRuntimeMutationAllowed, isSaasBuild, markRuntimeReadOnly } from "./workspace-runtime";
import type {
  DocumentRegistryDirection, DocumentRegistryRegistration, IncomingDocumentAssign, IncomingDocumentDetail,
  IncomingDocumentFilter, IncomingDocumentPage,
} from "@yuksalish/contracts";
import type { OfficePreviewResult } from "./file-viewer-kind";
import type { LeadershipSuggestion, LeadershipSuggestionAccess, LeadershipSuggestionPage, WorkspaceNoticeTarget } from "@yuksalish/contracts";
import type { TaskProposalContext, TaskProposalImportContext, TaskProposalImportPreview, TaskProposalImportResult, TaskProposalImportWrite } from "@yuksalish/contracts";
import type { ChairmanMemo, ChairmanMemoContext, ChairmanMemoFields, ChairmanMemoRegistry } from "@yuksalish/contracts";
import type { ReleaseReadState, ReleaseReadInput } from "@yuksalish/contracts";
import type { ApprovalArchiveCounts, ApprovalArchiveScope, ApprovalArchiveStatus, ApprovalRequestDetail, ArchivePage, PaymentArchiveYears, TripMapEntry } from "@yuksalish/contracts";

import type { TeamApprovalInbox, TeamApprovalInboxKind } from "@yuksalish/contracts";
import type { TalentCandidateDetail, TalentCandidateFields, TalentCandidatePage, TalentCandidateSearch } from "@yuksalish/contracts";
import type { DossierAccessSettings, DossierContext, DossierDetail, DossierFields, DossierHistory, DossierImportPreview, DossierPermissions, DossierReminder, DossierReminderAnswer, DossierSummary, PersonnelPhotoCard, PhotoRosterExport, PhotoRosterFormat } from "@yuksalish/contracts";
import { validateGrantSourceFiles } from "./grant-source-files";
import type { HisobotActivityDraft } from "@yuksalish/contracts";
import type { MailConnection, MailConnect, MailConnectStatus, MailPage, MailThread, MailDraft, MailDraftSummary, MailDraftWrite, MailSignedFile, MailTaskExport } from "@yuksalish/contracts";
import type { GrantAction, GrantDetail, GrantFields, GrantRegistryWrite, GrantSettings, GrantSummary } from "@yuksalish/contracts";
import type {
  ReferenceDirectory, ReferenceExpert, ReferenceExpertFields,
  ReferencePartner, ReferencePartnerFields, ReferenceProfile, ReferenceProfileFields,
  ReferenceTemplate, ReferenceTemplateFields, ReferenceTemplateVersion,
} from "@yuksalish/contracts";
import type {
  MessageEntity,
  ExchangeSnapshot, WeatherSnapshot,
  HiringDetail, HiringRegistry, HiringFields, HiringSignatureBox, HiringActionName, HiringActionRequest, HiringDocumentKind, IdentityRecognition,
  SurveyAnalysis, SurveyAnalysisDetail, SurveyAnalysisUpdate, SurveyExport,
  OfficeFilePreview,
  OnecReceipt,
  OnecReceiptAssignInput,
  OnecReceiptPage,
  ProjectBudgetSummary,
  ProjectBudgetPlanInput,
  ProjectBudgetArticle,
  ProjectBudgetArticleInput,
  ProjectDocumentImport,
  ProjectImportContent,
  ProjectImportPublication,
  PersonalReactionSummary,
  AssistantChat,
  AssistantMessage,
  AssistantModel,
  BirthdayPreference,
  GreetingLanguage,
  AIReferentCommentAudio,
  AIReferentDocumentCheck,
  AIReferentArchiveLetter,
  AIReferentJournalFile,
  AIReferentPacketFile,
  AIReferentPacketKind,
  AIReferentAction,
  AIReferentConfiguration,
  AIReferentAuthorityStatus,
  AIReferentConfigurationUpdate,
  AIReferentIncomingRegistry,
  AIReferentIncomingAccess,
  AIReferentIncomingAccessRule,
  AIReferentIncomingAccessUpdate,
  AIReferentVisibility,
  EdoAccessConfiguration,
  EdoAccessRule,
  EdoAccessUpdate,
  EdoEmployeeSyncStatus,
  EdoIncomingDetail,
  EdoIncomingFilter,
  EdoIncomingPage,
  AIReferentLetter,
  AIReferentLetterInput,
  AIReferentRegistry,
  AIReferentParticipation,
  TelegramAccessPerson,
  TelegramAccessRegistry,
  TelegramAccessUpdate,
  HisobotProfile,
  HisobotReportingDay,
  HisobotReport,
  HisobotUnitReport,
  AIReferentRecipientRegistry,
  AIReferentRecipient,
  AIReferentManualRecipientInput,
  NavigationKey,
  AdministrativeChat,
  AbsenceAction,
  AbsenceRequest,
  AbsenceRequestInput,
  LeaveContext,
  LeaveTenureRule,
  LeaveRequest,
  LeaveRequestInput,
  LeaveHrDecisionInput,
  LeaveDeputyDecisionInput,
  AdministrativeChatInspection,
  PersonalChatAction,
  PersonalPreferences,
  SidebarVisibility,
  InterfaceLocale,
  ApprovalRequestSummary,
  AttachmentOwnerType,
  WorkItemFileOwner,
  WorkItemFilesPage,
  AuthenticationSession,
  CalendarEvent,
  CalendarEventInput,
  ChatMessage,
  ChatMessagePage,
  ChatMember,
  ChatSummary,
  ChatAvatarIconKey,
  CreateChatInput,
  MessageOptions,
  ForwardSource,
  MessageReactionEmoji,
  MessageReadReceipt,
  LinkPreview,
  ModuleAccessRule,
  ModuleAccessSubject,
  ModulePermissionSet,
  DirectoryBootstrap,
  DirectoryEmployee,
  EfficiencyOverview,
  PersonalEfficiency,
  EmployeeRecognitionProfile,
  EmployeeReward,
  EmployeeRewardInput,
  FeedPost,
  DevelopmentSession,
  InvitationResult,
  NotificationPreferences,
  PasswordResetResult,
  PaymentRequestDetails,
  PaymentProjectTargets,
  ProjectInput,
  ProjectHubOverview,
  ProjectHubPageOptions,
  ProjectHubProject,
  ProjectHubProjectInput,
  ProjectHubWorkstream,
  ProjectHubWorkstreamInput,
  ProjectHubItem,
  ProjectHubItemInput,
  ProjectHubRequest,
  ProjectStage,
  SessionSummary,
  SupportAdminActionInput,
  SupportRegistry,
  SupportRequest,
  SupportRequestInput,
  TaskParticipantRole,
  TaskEfficiencyExclusionReason,
  TaskReturnReason,
  TaskStatus,
  TaskProjectOption,
  TaskPlan,
  TaskPlanWrite,
  TaskPlanImportConfirm,
  TaskPlanImportPreview,
  TripAction,
  TripOrderInput,
  TripCertificateState,
  TripDocumentKind,
  TripStage,
  TripRequest,
  TripRequestInput,
  WorkflowDefinition,
  WorkspaceBootstrap,
  WorkspaceAttachment,
  WorkspaceTask,
  TaskHistoryPage,
  WorkspaceTaskCreateInput,
  WorkspaceTaskUpdateInput,
  TaskProposal,
  TaskProposalWrite,
  TotpSetup,
  WorkspacePosition,
  WorkspaceDepartment,
  WorkspaceProject,
  WorkspaceNotification,
  WorkspaceRole,
  WorkdayMe,
  WorkdaySchedule,
  WorkdayTeam,
  ManagedEmployeeStatus,
  RecognitionSettings,
  MembersRegistry,
  HrOverview,
  HrProfile,
  HrRegister,
  HrSettings,
  HrProfileImportRow,
  HrWorkbookPreview,
  ZoomAvailability,
  ZoomMeeting,
  ZoomMeetingInput,
  ZoomMeetingsRegistry,
  DesktopRelease,
  DesktopUpdatePolicy,
} from "@yuksalish/contracts";
import { workspacePlatform } from "./platform-adapter";
import type { AssistantActionDraft } from "@yuksalish/contracts";
import { failoverApiOrigin, getApiBaseUrl, isRemoteApiOrigin, switchApiOrigin } from "./api-origin";

export { apiConnectionLabel, getApiBaseUrl, initializeApiOrigin, subscribeToApiOrigin, supportsDualApiOrigins } from "./api-origin";

let pendingMutations = 0;
export const hasPendingMutation = () => pendingMutations > 0;

export function loadPersonalReactions(token: string, signal?: AbortSignal): Promise<PersonalReactionSummary> {
  return apiRequest("/home/reactions", { signal }, token);
}

interface ApiValidationIssue {
  readonly field: string;
  readonly type: string;
}

function bodyValidationIssues(detail: unknown): ApiValidationIssue[] {
  if (!Array.isArray(detail)) return [];
  return detail.flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null || !("loc" in item) || !("type" in item)
      || !Array.isArray(item.loc) || item.loc[0] !== "body" || typeof item.loc[1] !== "string"
      || typeof item.type !== "string") return [];
    return [{ field: item.loc[1], type: item.type }];
  });
}

export class ApiHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
    readonly validationIssues: readonly ApiValidationIssue[] = [],
  ) {
    super(message);
    this.name = "ApiHttpError";
  }
}

/** Subscription and entitlement refusals do not invalidate an employee's session. */
export function isAuthenticationRejection(error: unknown): boolean {
  return error instanceof ApiHttpError && [401, 403].includes(error.status)
    && !["subscription_read_only", "feature_disabled"].includes(error.code ?? "");
}

export async function switchWorkspaceOrigin(): Promise<string> {
  if (hasPendingMutation()) {
    throw new Error("Дождитесь завершения текущей операции перед сменой соединения.");
  }
  return await switchApiOrigin();
}

function checkRemoteUploadSize(file: Blob): void {
  if (isRemoteApiOrigin() && file.size > 90_000_000) {
    throw new Error("Удалённая загрузка ограничена 90 МБ. Для крупного файла подключитесь из офиса.");
  }
}

export function loadDesktopUpdatePolicy(token: string): Promise<DesktopUpdatePolicy> {
  return apiRequest<DesktopUpdatePolicy>("/updates/policy", {}, token);
}

export function loadLinkPreview(token: string, url: string): Promise<LinkPreview> {
  return apiRequest<LinkPreview>(
    `/messenger/link-preview?url=${encodeURIComponent(url)}`,
    {},
    token,
  );
}

export function loadMembersRegistry(token: string): Promise<MembersRegistry> {
  return apiRequest<MembersRegistry>("/members", {}, token);
}

export function loadEdoAccess(token: string) {
  return apiRequest<EdoAccessConfiguration>(
    "/incoming-letters/access", {}, token,
  );
}

export function loadEdoEmployeeSync(token: string) {
  return apiRequest<EdoEmployeeSyncStatus>("/incoming-letters/employee-sync", {}, token);
}

export function retryEdoEmployeeSync(token: string, userId: string) {
  return apiRequest<void>(`/incoming-letters/employee-sync/${encodeURIComponent(userId)}/retry`,
    { method: "POST" }, token);
}

export function saveEdoAccess(
  token: string, userId: string, payload: EdoAccessUpdate,
) {
  return apiRequest<EdoAccessRule>(
    `/incoming-letters/access/${encodeURIComponent(userId)}`,
    { method: "PUT", body: JSON.stringify(payload) }, token,
  );
}

export function loadEdoIncomingLetters(
  token: string,
  options: { readonly page?: number; readonly q?: string; readonly status?: EdoIncomingFilter; readonly personal?: boolean } = {},
  signal?: AbortSignal,
): Promise<EdoIncomingPage> {
  const query = new URLSearchParams({ page: String(options.page ?? 1), limit: "20" });
  if (options.q?.trim()) query.set("q", options.q.trim());
  if (options.status) query.set("status", options.status);
  if (options.personal) query.set("personal", "true");
  return apiRequest<EdoIncomingPage>(`/incoming-letters?${query}`, { signal }, token);
}

export function loadEdoIncomingLetter(token: string, id: number): Promise<EdoIncomingDetail> {
  return apiRequest<EdoIncomingDetail>(`/incoming-letters/${id}`, {}, token);
}

export function addEdoIncomingAssignment(
  token: string, id: number, expectedVersion: number, employeeId: string, operationKey: string,
): Promise<EdoIncomingDetail> {
  return apiRequest<EdoIncomingDetail>(`/incoming-letters/${id}/assignments`, {
    method: "POST", headers: { "Idempotency-Key": operationKey },
    body: JSON.stringify({ expected_version: expectedVersion, employee_id: employeeId }),
  }, token);
}

export function completeEdoIncomingLetter(
  token: string, id: number, expectedVersion: number, operationKey: string, result?: string,
): Promise<EdoIncomingDetail> {
  return apiRequest<EdoIncomingDetail>(`/incoming-letters/${id}/complete`, {
    method: "POST", headers: { "Idempotency-Key": operationKey },
    body: JSON.stringify(result === undefined ? { expected_version: expectedVersion } : {
      expected_version: expectedVersion, result,
    }),
  }, token);
}

export function downloadEdoIncomingAttachment(
  token: string, id: number, attachmentId: string, signal?: AbortSignal,
): Promise<Blob> {
  return boundedRequest(`${getApiBaseUrl()}/api/v1/incoming-letters/${id}/attachments/${encodeURIComponent(attachmentId)}`, {
    headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal,
  }, (response) => response.blob(), 120_000);
}

export function loadIncomingDocuments(
  token: string, query: string, category: IncomingDocumentFilter, offset: number,
  signal?: AbortSignal, personal = false, direction?: DocumentRegistryDirection,
) {
  const params = new URLSearchParams({ q: query, category, offset: String(offset), limit: "30" });
  if (personal) params.set("personal", "true");
  if (direction) params.set("direction", direction);
  return apiRequest<IncomingDocumentPage>(`/incoming-documents?${params}`, { signal, cache: "no-store" }, token);
}

export function registerDocument(token: string, registration: DocumentRegistryRegistration, files: readonly File[]) {
  const body = new FormData();
  body.set("operation_id", registration.operationId);
  body.set("direction", registration.direction);
  body.set("number", registration.number);
  body.set("subject", registration.subject);
  body.set("counterparty", registration.counterparty);
  body.set("registration_date", registration.registrationDate);
  for (const file of files) body.append("files", file);
  return apiRequest<IncomingDocumentDetail>("/incoming-documents", { method: "POST", body }, token, 120_000);
}

export function loadIncomingDocument(token: string, id: string, signal?: AbortSignal) {
  return apiRequest<IncomingDocumentDetail>(`/incoming-documents/${encodeURIComponent(id)}`, { signal, cache: "no-store" }, token);
}

export function assignIncomingDocument(token: string, id: string, payload: IncomingDocumentAssign) {
  return apiRequest<IncomingDocumentDetail>(`/incoming-documents/${encodeURIComponent(id)}/execution`, {
    method: "POST", body: JSON.stringify(payload),
  }, token, 60_000);
}

export function downloadIncomingDocumentFile(token: string, id: string, fileId: string, signal?: AbortSignal) {
  return apiRequest<Blob>(`/incoming-documents/${encodeURIComponent(id)}/files/${encodeURIComponent(fileId)}`,
    { signal, cache: "no-store" }, token, 120_000, response => response.blob());
}

export function previewIncomingDocumentFile(token: string, id: string, fileId: string, sheet = 0, offset = 0, signal?: AbortSignal) {
  return apiRequest<OfficePreviewResult>(`/incoming-documents/${encodeURIComponent(id)}/files/${encodeURIComponent(fileId)}/preview?sheet=${sheet}&offset=${offset}`,
    { signal, cache: "no-store" }, token, 60_000, readOfficePreview);
}

async function readOfficePreview(response: Response): Promise<OfficePreviewResult> {
  return response.headers.get("Content-Type")?.split(";", 1)[0]?.trim().toLowerCase() === "application/pdf"
    ? response.blob() : await response.json() as OfficeFilePreview;
}

export function loadEdoIncomingOfficePreview(
  token: string, id: number, attachmentId: string, sheet = 0, offset = 0, signal?: AbortSignal,
): Promise<OfficePreviewResult> {
  return apiRequest<OfficePreviewResult>(
    `/incoming-letters/${id}/attachments/${encodeURIComponent(attachmentId)}/preview?sheet=${sheet}&offset=${offset}&render=true`,
    { signal, headers: { Accept: "application/pdf, application/json" } }, token, 120_000, readOfficePreview,
  );
}

export function previewAIReferentLocalFile(
  token: string, file: File, sheet = 0, offset = 0, signal?: AbortSignal,
): Promise<OfficePreviewResult> {
  return boundedRequest(
    `${getApiBaseUrl()}/api/v1/ai-referent/file-preview?fileName=${encodeURIComponent(file.name)}&sheet=${sheet}&offset=${offset}&render=true`,
    { method: "POST", body: file, signal, cache: "no-store", headers: {
      Authorization: `Bearer ${token}`, "Content-Type": file.type || "application/octet-stream",
      Accept: "application/pdf, application/json",
    } }, readOfficePreview, 120_000,
  );
}

export function loadEmployeeRecognitionProfile(
  token: string,
  userId: string,
  signal?: AbortSignal,
): Promise<EmployeeRecognitionProfile> {
  return apiRequest<EmployeeRecognitionProfile>(
    `/recognition/profiles/${encodeURIComponent(userId)}`,
    { signal },
    token,
  );
}

export function loadRecognitionSettings(token: string): Promise<RecognitionSettings> {
  return apiRequest<RecognitionSettings>("/recognition/settings", {}, token);
}

export function updateRecognitionSettings(
  token: string,
  activeTaskCountVisible: boolean,
): Promise<RecognitionSettings> {
  return apiRequest<RecognitionSettings>(
    "/recognition/settings",
    {
      method: "PATCH",
      body: JSON.stringify({ activeTaskCountVisible }),
    },
    token,
  );
}

export function issueEmployeeReward(
  token: string,
  userId: string,
  payload: EmployeeRewardInput,
): Promise<EmployeeReward> {
  return apiRequest<EmployeeReward>(
    `/recognition/profiles/${encodeURIComponent(userId)}/rewards`,
    { method: "POST", body: JSON.stringify(payload) },
    token,
  );
}

export function loadAIReferentRegistry(
  token: string,
  filters: { readonly query?: string; readonly status?: string; readonly offset?: number; readonly workflowKind?: "delivery" | "sign_only"; readonly participation?: AIReferentParticipation } = {},
  signal?: AbortSignal,
): Promise<AIReferentRegistry> {
  const query = new URLSearchParams();
  if (filters.query?.trim()) query.set("query", filters.query.trim());
  if (filters.status) query.set("status", filters.status);
  if (filters.offset) query.set("offset", String(filters.offset));
  if (filters.workflowKind) query.set("workflow_kind", filters.workflowKind);
  if (filters.participation) query.set("participation", filters.participation);
  const suffix = query.size > 0 ? `?${query.toString()}` : "";
  return apiRequest<AIReferentRegistry>(`/ai-referent/letters${suffix}`, { signal }, token);
}

export function loadSignatureInbox(token: string, offset = 0): Promise<AIReferentRegistry> {
  return apiRequest<AIReferentRegistry>(`/ai-referent/signature-inbox?offset=${offset}`, {}, token);
}

export function loadAIReferentRecipients(
  token: string,
  filters: { readonly query?: string; readonly category?: string; readonly offset?: number; readonly limit?: number } = {},
): Promise<AIReferentRecipientRegistry> {
  const search = new URLSearchParams();
  if (filters.query?.trim()) search.set("query", filters.query.trim());
  if (filters.category) search.set("category", filters.category);
  if (filters.offset) search.set("offset", String(filters.offset));
  search.set("limit", String(filters.limit ?? 8));
  return apiRequest<AIReferentRecipientRegistry>(`/ai-referent/recipients?${search}`, {}, token);
}

export function loadAIReferentManualRecipients(token: string): Promise<readonly AIReferentRecipient[]> {
  return apiRequest<readonly AIReferentRecipient[]>("/ai-referent/recipients/manual", {}, token);
}

export function addAIReferentManualRecipient(
  token: string, recipient: AIReferentManualRecipientInput,
): Promise<AIReferentRecipient> {
  return apiRequest<AIReferentRecipient>("/ai-referent/recipients/manual", {
    method: "POST", body: JSON.stringify(recipient),
  }, token);
}

export function removeAIReferentManualRecipient(token: string, id: string): Promise<void> {
  return apiRequest<void>(`/ai-referent/recipients/manual/${encodeURIComponent(id)}`, {
    method: "DELETE",
  }, token);
}

export function loadAIReferentVisibility(token: string, signal?: AbortSignal) {
  return apiRequest<AIReferentVisibility>("/ai-referent/visibility", { signal }, token);
}

export function loadAIReferentIncomingAccess(token: string) {
  return apiRequest<AIReferentIncomingAccess>("/ai-referent/incoming-access", {}, token);
}

export function saveAIReferentIncomingAccess(
  token: string, userId: string, payload: AIReferentIncomingAccessUpdate,
) {
  return apiRequest<AIReferentIncomingAccessRule>(
    `/ai-referent/incoming-access/${encodeURIComponent(userId)}`,
    { method: "PUT", body: JSON.stringify(payload) }, token,
  );
}

export function loadAIReferentConfiguration(token: string, signal?: AbortSignal) {
  return apiRequest<AIReferentConfiguration>(
    "/ai-referent/configuration", { signal }, token,
  );
}

export function loadAIReferentAuthority(token: string, signal?: AbortSignal): Promise<AIReferentAuthorityStatus> {
  return apiRequest<AIReferentAuthorityStatus>("/ai-referent/authority", { signal }, token);
}

export function loadAIReferentReviewers(token: string, signal?: AbortSignal) {
  return apiRequest<AIReferentConfiguration>(
    "/ai-referent/reviewers", { signal }, token,
  );
}

export function saveAIReferentConfiguration(
  token: string, payload: AIReferentConfigurationUpdate,
) {
  return apiRequest<AIReferentConfiguration>(
    "/ai-referent/configuration", { method: "PUT", body: JSON.stringify(payload) }, token,
  );
}

export function loadAIReferentIncomingRegistry(
  token: string,
  filters: { readonly query?: string; readonly status?: string; readonly offset?: number; readonly category?: string } = {},
  signal?: AbortSignal,
): Promise<AIReferentIncomingRegistry> {
  const query = new URLSearchParams();
  if (filters.query?.trim()) query.set("query", filters.query.trim());
  if (filters.status) query.set("status", filters.status);
  if (filters.offset) query.set("offset", String(filters.offset));
  if (filters.category) query.set("category", filters.category);
  const suffix = query.size > 0 ? `?${query.toString()}` : "";
  return apiRequest<AIReferentIncomingRegistry>(`/ai-referent/incoming${suffix}`, { signal }, token);
}

export function downloadAIReferentJournal(token: string): Promise<Blob> {
  return boundedRequest(`${getApiBaseUrl()}/api/v1/ai-referent/journal/latest`, {
    headers: { Authorization: `Bearer ${token}` },
  }, (response) => response.blob(), 120_000);
}

export function createAIReferentLetter(
  token: string,
  payload: AIReferentLetterInput,
): Promise<AIReferentLetter> {
  return apiRequest<AIReferentLetter>(
    "/ai-referent/letters",
    { method: "POST", body: JSON.stringify(payload) },
    token,
  );
}

export function updateAIReferentLetter(
  token: string,
  letterId: string,
  payload: AIReferentLetterInput,
  expectedRevision: number,
): Promise<AIReferentLetter> {
  return apiRequest<AIReferentLetter>(
    `/ai-referent/letters/${letterId}`,
    { method: "PATCH", body: JSON.stringify({ ...payload, expectedRevision }) },
    token,
  );
}

export function actOnAIReferentLetter(
  token: string,
  letter: Pick<AIReferentLetter, "id" | "revision" | "mailingRecipients">,
  action: AIReferentAction,
  comment = "",
  operationId?: string,
  commentAudioId?: string,
  recipientId?: string,
): Promise<AIReferentLetter> {
  return apiRequest<AIReferentLetter>(
    `/ai-referent/letters/${letter.id}/actions`,
    {
      method: "POST",
      body: JSON.stringify({
        action, comment, expectedRevision: letter.revision, operationId, commentAudioId,
        recipientId, mailing: letter.mailingRecipients ? true : undefined,
      }),
    },
    token,
  );
}

export function loadAIReferentLetter(token: string, id: string, signal?: AbortSignal) {
  return apiRequest<AIReferentLetter>(`/ai-referent/letters/${id}`, { signal }, token);
}

export function deleteAIReferentLetter(token: string, letter: Pick<AIReferentLetter, "id" | "revision">) {
  return apiRequest<{ readonly queued: boolean }>(`/ai-referent/letters/${letter.id}?expectedRevision=${letter.revision}`, { method: "DELETE" }, token);
}

export function checkAIReferentDocument(token: string, file: File, workflowKind: string) {
  checkRemoteUploadSize(file);
  return boundedRequest(`${getApiBaseUrl()}/api/v1/ai-referent/document-checks?${new URLSearchParams({ fileName: file.name, workflowKind })}`, {
    method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": file.type || "application/octet-stream" }, body: file,
  }, (response) => response.json() as Promise<AIReferentDocumentCheck>, 120_000);
}

export function loadAIReferentDocumentCheck(token: string, id: string) {
  return apiRequest<AIReferentDocumentCheck>(`/ai-referent/document-checks/${id}`, {}, token);
}

export function uploadAIReferentCommentAudio(token: string, letter: Pick<AIReferentLetter, "id" | "revision">, file: File, durationMs: number) {
  checkRemoteUploadSize(file);
  return boundedRequest(`${getApiBaseUrl()}/api/v1/ai-referent/letters/${letter.id}/comment-audio?${new URLSearchParams({ expectedRevision: String(letter.revision), durationMs: String(Math.round(durationMs)) })}`, {
    method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": file.type }, body: file,
  }, (response) => response.json() as Promise<AIReferentCommentAudio>, 120_000);
}

export function downloadAIReferentCommentAudio(token: string, id: string) {
  return boundedRequest(`${getApiBaseUrl()}/api/v1/ai-referent/comment-audio/${id}`, {
    headers: { Authorization: `Bearer ${token}` },
  }, (response) => response.blob(), 120_000);
}

export function loadAIReferentPacket(token: string, kind: AIReferentPacketKind, owner: string) {
  return apiRequest<{ readonly files: readonly AIReferentPacketFile[] }>(`/ai-referent/packets/${kind}/${owner}`, {}, token);
}

export function downloadAIReferentPacket(token: string, kind: AIReferentPacketKind, owner: string, file?: AIReferentPacketFile, signal?: AbortSignal) {
  const suffix = file ? `/files/${file.id}?source=${file.source}` : "/zip";
  return boundedRequest(`${getApiBaseUrl()}/api/v1/ai-referent/packets/${kind}/${owner}${suffix}`, {
    headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal,
  }, (response) => response.blob(), 120_000);
}

export function previewAIReferentPacketFile(token: string, kind: AIReferentPacketKind, owner: string, file: AIReferentPacketFile, sheet = 0, offset = 0, signal?: AbortSignal): Promise<OfficePreviewResult> {
  return apiRequest<OfficePreviewResult>(
    `/ai-referent/packets/${kind}/${owner}/files/${file.id}/preview?${new URLSearchParams({ source: file.source, sheet: String(sheet), offset: String(offset) })}`,
    { signal, cache: "no-store", headers: { Accept: "application/pdf, application/json" } }, token, 120_000, readOfficePreview,
  );
}

export function loadAIReferentArchive(token: string, offset = 0, query = "") {
  return apiRequest<{ readonly letters: readonly AIReferentArchiveLetter[] }>(
    `/ai-referent/archive?${new URLSearchParams({ offset: String(offset), query })}`, {}, token);
}

export function loadAIReferentJournals(token: string) {
  return apiRequest<{ readonly files: readonly AIReferentJournalFile[] }>("/ai-referent/journals", {}, token);
}

export function loadAIReferentTelegramLink(token: string, signal?: AbortSignal) {
  return apiRequest<{ readonly telegramId: string | null }>("/ai-referent/telegram-link", { signal }, token);
}

export function loadTelegramAccess(token: string, signal?: AbortSignal): Promise<TelegramAccessRegistry> {
  return apiRequest<TelegramAccessRegistry>("/telegram-access", { signal }, token);
}

export function saveTelegramAccess(
  token: string, userId: string, payload: TelegramAccessUpdate,
): Promise<TelegramAccessPerson> {
  return apiRequest<TelegramAccessPerson>(
    `/telegram-access/${encodeURIComponent(userId)}`,
    { method: "PUT", body: JSON.stringify(payload) }, token,
  );
}

export function loadHisobotProfile(token: string, signal?: AbortSignal): Promise<HisobotProfile> {
  return apiRequest<HisobotProfile>("/hisobot/me", { signal }, token);
}

export function loadHisobotReportingDay(token: string, date: string): Promise<HisobotReportingDay> {
  return apiRequest<HisobotReportingDay>(`/hisobot/reporting-days/${encodeURIComponent(date)}`, {}, token);
}

export function saveHisobotReportingDay(token: string, date: string, forceRequired: boolean): Promise<HisobotReportingDay> {
  return apiRequest<HisobotReportingDay>(`/hisobot/reporting-days/${encodeURIComponent(date)}`,
    { method: "PUT", body: JSON.stringify({ forceRequired }) }, token);
}

export function loadHisobotActivityDraft(token: string): Promise<HisobotActivityDraft | null> {
  return apiRequest<HisobotActivityDraft | null>("/hisobot/me/activity-draft", {}, token);
}

export function acknowledgeHisobotActivityDraft(token: string, reportDate: string): Promise<void> {
  return apiRequest<void>("/hisobot/me/activity-draft/seen", {
    method: "POST", body: JSON.stringify({ reportDate }),
  }, token);
}

export function saveHisobotReport(token: string, content: string): Promise<HisobotReport> {
  return apiRequest<HisobotReport>(
    "/hisobot/me/report", { method: "PUT", body: JSON.stringify({ content }) }, token,
  );
}

export function saveHisobotUnitReport(token: string, content: string): Promise<HisobotUnitReport> {
  return apiRequest<HisobotUnitReport>(
    "/hisobot/me/unit-report", { method: "PUT", body: JSON.stringify({ content }) }, token,
  );
}

export function loadHisobotHistory(token: string, beforeDate?: string, signal?: AbortSignal): Promise<readonly HisobotReport[]> {
  const suffix = beforeDate ? `?before_date=${encodeURIComponent(beforeDate)}` : "";
  return apiRequest<readonly HisobotReport[]>(`/hisobot/me/history${suffix}`, { signal }, token);
}

export function loadHisobotUnitHistory(token: string, beforeDate?: string, signal?: AbortSignal): Promise<readonly HisobotUnitReport[]> {
  const suffix = beforeDate ? `?before_date=${encodeURIComponent(beforeDate)}` : "";
  return apiRequest<readonly HisobotUnitReport[]>(`/hisobot/me/unit-history${suffix}`, { signal }, token);
}

export function loadHisobotReports(token: string, startDate: string, endDate: string, signal?: AbortSignal): Promise<readonly HisobotReport[]> {
  const params = new URLSearchParams({ start_date: startDate, end_date: endDate });
  return apiRequest<readonly HisobotReport[]>(`/hisobot/reports?${params}`, { signal }, token);
}

export function loadHisobotUnitReports(token: string, startDate: string, endDate: string, signal?: AbortSignal): Promise<readonly HisobotUnitReport[]> {
  const params = new URLSearchParams({ start_date: startDate, end_date: endDate });
  return apiRequest<readonly HisobotUnitReport[]>(`/hisobot/unit-reports?${params}`, { signal }, token);
}

export function loadHrOverview(token: string, signal?: AbortSignal): Promise<HrOverview> {
  return apiRequest<HrOverview>("/hr", { signal }, token);
}

export function searchTalentCandidates(token: string, search: TalentCandidateSearch, signal?: AbortSignal) {
  return apiRequest<TalentCandidatePage>("/hr/talent-pool/search", {
    method: "POST", body: JSON.stringify(search), signal,
  }, token);
}

export function loadTalentCandidate(token: string, id: string, signal?: AbortSignal) {
  return apiRequest<TalentCandidateDetail>(`/hr/talent-pool/${encodeURIComponent(id)}`, { signal }, token);
}

export function saveTalentCandidate(token: string, id: string, revision: number,
  fields: TalentCandidateFields, file?: File) {
  if (file && file.size > 10 * 1024 * 1024) throw new Error("Резюме должно быть не больше 10 МиБ");
  const form = new FormData();
  form.append("candidate", JSON.stringify({ ...fields, revision }));
  if (file) form.append("resume", file);
  const headers = new Headers({ Authorization: `Bearer ${token}` });
  if (workspacePlatform.kind === "electron") headers.set("X-Desktop-Version", workspacePlatform.version);
  return boundedRequest(`${getApiBaseUrl()}/api/v1/hr/talent-pool/${encodeURIComponent(id)}`,
    { method: "PUT", body: form, headers }, async response => await response.json() as TalentCandidateDetail,
    120_000);
}

export function downloadTalentCandidateResume(token: string, id: string, revision: number) {
  return apiRequest<Blob>(`/hr/talent-pool/${encodeURIComponent(id)}/resume?revision=${revision}`, {}, token,
    120_000, response => response.blob());
}

export const loadDossierContext = (token: string) => apiRequest<DossierContext>("/personnel-dossiers/context", {}, token);
export const loadDossierReminder = (token: string) => apiRequest<DossierReminder>("/personnel-dossiers/reminder", {}, token);
export const answerDossierReminder = (token: string, payload: DossierReminderAnswer) => apiRequest<DossierReminder>("/personnel-dossiers/reminder", { method: "POST", body: JSON.stringify(payload) }, token);
export const loadDossierList = (token: string) => apiRequest<readonly DossierSummary[]>("/personnel-dossiers", {}, token);
export const loadPersonnelPhotos = (token: string) => apiRequest<readonly PersonnelPhotoCard[]>("/personnel-dossiers/photos", {}, token);
export const downloadPersonnelPhotos = (token: string, format: PhotoRosterFormat, payload: PhotoRosterExport): Promise<Blob> => boundedRequest(`${getApiBaseUrl()}/api/v1/personnel-dossiers/photos/export/${format}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(payload) }, (response) => response.blob(), 120_000);
export const loadDossierPermissions = (token: string, id: string) => apiRequest<DossierPermissions>(`/personnel-dossiers/${encodeURIComponent(id)}/permissions`, {}, token);
export const loadDossier = (token: string, id: string) => apiRequest<DossierDetail>(`/personnel-dossiers/${encodeURIComponent(id)}`, {}, token);
export const loadDossierHistory = (token: string, id: string) => apiRequest<readonly DossierHistory[]>(`/personnel-dossiers/${encodeURIComponent(id)}/history`, {}, token);
export const downloadDossierWord = (token: string, id: string, revision: number): Promise<Blob> => boundedRequest(`${getApiBaseUrl()}/api/v1/personnel-dossiers/${encodeURIComponent(id)}/word?revision=${revision}`, { headers: { Authorization: `Bearer ${token}` } }, (response) => response.blob(), 120_000);
export const downloadDossierPdf = (token: string, id: string, revision: number): Promise<Blob> => boundedRequest(`${getApiBaseUrl()}/api/v1/personnel-dossiers/${encodeURIComponent(id)}/pdf?revision=${revision}`, { headers: { Authorization: `Bearer ${token}` } }, (response) => response.blob(), 120_000);
export function previewDossierImport(token: string, id: string, file: File): Promise<DossierImportPreview> {
  if (!file.name.toLowerCase().endsWith(".docx") || file.size < 1 || file.size > 5 * 1024 * 1024) throw new Error("Выберите DOCX размером до 5 МБ. Старый DOC сначала сохраните как DOCX в Word.");
  return boundedRequest(`${getApiBaseUrl()}/api/v1/personnel-dossiers/${encodeURIComponent(id)}/import-preview`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }, body: file }, (response) => response.json() as Promise<DossierImportPreview>, 60_000);
}
export const saveDossier = (token: string, id: string, payload: { readonly revision: number; readonly status: "draft" | "saved"; readonly fields: DossierFields }) => apiRequest<DossierDetail>(`/personnel-dossiers/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(payload) }, token);
export const loadDossierAccess = (token: string) => apiRequest<DossierAccessSettings>("/personnel-dossiers/access", {}, token);
export const saveDossierAccess = (token: string, payload: DossierAccessSettings & { readonly reason: string }) => apiRequest<DossierAccessSettings>("/personnel-dossiers/access", { method: "PUT", body: JSON.stringify(payload) }, token);

export function loadHiringRegistry(token: string, offset = 0): Promise<HiringRegistry> {
  return apiRequest<HiringRegistry>(`/hr/hiring?offset=${offset}`, {}, token);
}

export function recognizeHiringIdentity(token: string, file: File, rotation = 0): Promise<IdentityRecognition> {
  if (file.size > 5 * 1024 * 1024) throw new Error("Фото ID-карты должно быть не больше 5 МиБ");
  return boundedRequest(`${getApiBaseUrl()}/api/v1/hr/hiring/identity-card/recognize?rotation=${rotation}`,
    { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/octet-stream" }, body: file },
    async (response) => await response.json() as IdentityRecognition, 60_000);
}

export function loadHiringCase(token: string, id: string): Promise<HiringDetail> {
  return apiRequest<HiringDetail>(`/hr/hiring/${id}`, {}, token);
}

export function saveHiringCase(token: string, id: string, expectedRevision: number,
  fields: HiringFields, applicationBox: HiringSignatureBox): Promise<HiringDetail> {
  return apiRequest<HiringDetail>(`/hr/hiring/${id}`, { method: "PUT",
    body: JSON.stringify({ expectedRevision, fields, applicationBox }) }, token);
}

export function actHiringCase(token: string, id: string, expectedRevision: number,
  action: HiringActionName, requestId: string, comment = "", employeeSignatureConfirmed = false): Promise<HiringDetail> {
  const payload: HiringActionRequest = { expectedRevision, action, requestId, comment, employeeSignatureConfirmed };
  return apiRequest<HiringDetail>(`/hr/hiring/${id}/actions`, { method: "POST",
    body: JSON.stringify(payload) }, token);
}

export function uploadHiringDocument(token: string, id: string, expectedRevision: number,
  kind: "application" | "employee-scan", file: File): Promise<HiringDetail> {
  if (file.size > 10 * 1024 * 1024) throw new Error("Документ должен быть не больше 10 МиБ");
  return boundedRequest(`${getApiBaseUrl()}/api/v1/hr/hiring/${id}/documents/${kind}?expectedRevision=${expectedRevision}`,
    { method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/octet-stream" }, body: file },
    async (response) => await response.json() as HiringDetail, 120_000);
}

export function saveHiringSignature(token: string, file: File): Promise<void> {
  if (file.size > 1024 * 1024) throw new Error("Подпись должна быть не больше 1 МиБ");
  return boundedRequest(`${getApiBaseUrl()}/api/v1/hr/hiring/signature`,
    { method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "image/png" }, body: file },
    async () => undefined, 120_000);
}

export function downloadHiringDocument(token: string, id: string, kind: HiringDocumentKind): Promise<Blob> {
  return boundedRequest(`${getApiBaseUrl()}/api/v1/hr/hiring/${id}/documents/${kind}`,
    { headers: { Authorization: `Bearer ${token}` } }, (response) => response.blob(), 120_000);
}

export function saveHrSettings(token: string, payload: HrSettings): Promise<HrSettings> {
  return apiRequest<HrSettings>("/hr/settings", { method: "PUT", body: JSON.stringify(payload) }, token);
}

export function saveHrProfile(token: string, userId: string, payload: {
  employmentDate: string; serviceAnchorDate: string; serviceYears: number; serviceMonths: number;
  serviceDays: number; serviceReason: string;
}): Promise<HrProfile> {
  return apiRequest<HrProfile>(`/hr/profiles/${userId}`, { method: "PUT", body: JSON.stringify(payload) }, token);
}

export function createHrProfile(token: string, payload: {
  fullName: string; jobTitle?: string | null; employmentDate: string; serviceAnchorDate: string;
  serviceYears: number; serviceMonths: number; serviceDays: number; serviceReason: string;
}): Promise<HrProfile> {
  return apiRequest<HrProfile>("/hr/profiles", { method: "POST", body: JSON.stringify(payload) }, token);
}

export function previewHrWorkbook(token: string, file: File): Promise<HrWorkbookPreview> {
  if (file.size > 10 * 1024 * 1024) throw new Error("Файл Excel должен быть не больше 10 МБ");
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension !== "xlsx") throw new Error("Выберите файл Excel формата .xlsx");
  const headers = new Headers({
    Accept: "application/json",
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  if (workspacePlatform.kind === "electron") headers.set("X-Desktop-Version", workspacePlatform.version);
  return boundedRequest(
    `${getApiBaseUrl()}/api/v1/hr/profiles/import/preview?filename=${encodeURIComponent(file.name)}`,
    { method: "POST", headers, body: file },
    async (response) => await response.json() as HrWorkbookPreview,
    120_000,
  );
}

export function importHrProfiles(token: string, payload: {
  sourceLabel: string; rows: readonly HrProfileImportRow[];
}): Promise<{ created: number; alreadyImported: number }> {
  return apiRequest<{ created: number; alreadyImported: number }>("/hr/profiles/import", {
    method: "POST", body: JSON.stringify(payload),
  }, token);
}

export function terminateHrProfile(token: string, profileId: string, payload: { terminatedOn: string; terminationReason: string }): Promise<HrProfile> {
  return apiRequest<HrProfile>(`/hr/profiles/${profileId}/terminate`, { method: "POST", body: JSON.stringify(payload) }, token);
}

export function generateHrRegister(token: string, period: string): Promise<HrRegister> {
  return apiRequest<HrRegister>(`/hr/registers/generate?period=${encodeURIComponent(period)}`, { method: "POST" }, token);
}

export function actHrRegister(token: string, registerId: string, action: "submit" | "approve" | "return" | "account", comment?: string): Promise<HrRegister> {
  return apiRequest<HrRegister>(`/hr/registers/${registerId}/actions`, { method: "POST", body: JSON.stringify({ action, comment }) }, token);
}

export function loadZoomMeetings(token: string): Promise<ZoomMeetingsRegistry> {
  return apiRequest<ZoomMeetingsRegistry>("/zoom-meetings", {}, token);
}

/** `day` is a local calendar date (YYYY-MM-DD) in the organization timezone. */
export function loadZoomAvailability(token: string, day: string, signal?: AbortSignal): Promise<ZoomAvailability> {
  return apiRequest<ZoomAvailability>(`/zoom-meetings/availability?day=${encodeURIComponent(day)}`, { signal }, token);
}

export function createZoomMeeting(token: string, payload: ZoomMeetingInput): Promise<ZoomMeeting> {
  return apiRequest<ZoomMeeting>("/zoom-meetings", { method: "POST", body: JSON.stringify(payload) }, token);
}

export function updateZoomMeeting(token: string, meetingId: string, payload: ZoomMeetingInput): Promise<ZoomMeeting> {
  return apiRequest<ZoomMeeting>(`/zoom-meetings/${meetingId}`, { method: "PATCH", body: JSON.stringify(payload) }, token);
}

export function cancelZoomMeeting(token: string, meetingId: string): Promise<ZoomMeeting> {
  return apiRequest<ZoomMeeting>(`/zoom-meetings/${meetingId}/cancel`, { method: "POST" }, token);
}

export function respondToZoomInvitation(token: string, messageId: string, response: "accepted" | "declined"): Promise<ChatMessage> {
  return apiRequest<ChatMessage>(`/messages/${messageId}/zoom-response`, { method: "POST", body: JSON.stringify({ response }) }, token);
}

export function loadDesktopReleases(token: string): Promise<readonly DesktopRelease[]> {
  return apiRequest<DesktopRelease[]>("/updates/releases", {}, token);
}

export function stageDesktopRelease(token: string, version: string, file: File, title: string, notes: readonly string[]): Promise<DesktopRelease> {
  checkRemoteUploadSize(file);
  const body = new FormData();
  body.append("metadata", JSON.stringify({ title, notes }));
  body.append("file", file, file.name);
  return boundedRequest(`${getApiBaseUrl()}/api/v1/updates/releases/upload`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "X-Release-Version": version,
    },
    body,
  }, (response) => response.json() as Promise<DesktopRelease>, 20 * 60_000);
}

export function publishDesktopRelease(token: string, version: string): Promise<DesktopUpdatePolicy> {
  return apiRequest<DesktopUpdatePolicy>(
    `/updates/releases/${encodeURIComponent(version)}/publish`, { method: "POST" }, token,
  );
}

export function setMandatoryDesktopUpdate(token: string, mandatory: boolean): Promise<DesktopUpdatePolicy> {
  return apiRequest<DesktopUpdatePolicy>(
    "/updates/mandatory", { method: "PUT", body: JSON.stringify({ mandatory }) }, token,
  );
}

export function changePersonalChat(token: string, chatId: string, action: PersonalChatAction) {
  return apiRequest<PersonalPreferences>(`/personal-preferences/chats/${chatId}`, {
    method: "PATCH", body: JSON.stringify({ action }),
  }, token);
}

export function loadReleaseReads(token: string): Promise<ReleaseReadState> {
  return apiRequest<ReleaseReadState>("/personal-preferences/release-history", {}, token);
}

export function acknowledgeReleaseReads(token: string, payload: ReleaseReadInput): Promise<ReleaseReadState> {
  return apiRequest<ReleaseReadState>("/personal-preferences/release-history", {
    method: "POST", body: JSON.stringify(payload),
  }, token);
}

export function reorderPinnedChats(token: string, chatIds: readonly string[], revision: number) {
  return apiRequest<PersonalPreferences>("/personal-preferences/pinned-chats", {
    method: "PUT", body: JSON.stringify({ chatIds, revision }),
  }, token);
}

export function reorderNavigation(token: string, order: readonly NavigationKey[], revision: number) {
  return apiRequest<PersonalPreferences>("/personal-preferences/navigation", {
    method: "PUT", body: JSON.stringify({ order, revision }),
  }, token);
}

export function loadSidebarVisibility(token: string, userId: string) {
  return apiRequest<SidebarVisibility>(`/directory/employees/${encodeURIComponent(userId)}/sidebar`, {}, token);
}

export function saveSidebarVisibility(token: string, userId: string, hiddenKeys: readonly NavigationKey[], revision: number) {
  return apiRequest<SidebarVisibility>(`/directory/employees/${encodeURIComponent(userId)}/sidebar`, {
    method: "PUT", body: JSON.stringify({ hiddenKeys, revision }),
  }, token);
}

export function changeInterfaceLocale(token: string, locale: InterfaceLocale, revision: number) {
  return apiRequest<PersonalPreferences>("/personal-preferences/locale", {
    method: "PUT", body: JSON.stringify({ locale, revision }),
  }, token);
}

async function boundedRequest<T>(url: string, options: RequestInit, read: (response: Response) => Promise<T>, timeout = 30_000): Promise<T> {
  if (options.body instanceof Blob) checkRemoteUploadSize(options.body);
  if (typeof options.body === "string" && isRemoteApiOrigin()
    && new Blob([options.body]).size > 90_000_000) {
    throw new Error("Удалённая загрузка ограничена 90 МБ. Для крупного файла подключитесь из офиса.");
  }
  const method = (options.method ?? "GET").toUpperCase();
  assertRuntimeMutationAllowed(url, method);
  const isMutation = !["GET", "HEAD", "OPTIONS"].includes(method);
  const headers = new Headers(options.headers);
  if (workspacePlatform.kind === "web" && isMutation) {
    const csrfToken = workspacePlatform.csrfToken();
    if (csrfToken) headers.set("X-CSRF-Token", csrfToken);
  }
  if (isMutation) pendingMutations += 1;
  try {
    let requestUrl = url;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const controller = new AbortController();
      const abort = () => controller.abort();
      options.signal?.addEventListener("abort", abort, { once: true });
      if (options.signal?.aborted) controller.abort();
      const timer = window.setTimeout(abort, timeout);
      let response: Response;
      try {
        response = await fetch(requestUrl, {
          ...options,
          headers,
          credentials: workspacePlatform.kind === "web" ? "same-origin" : "omit",
          signal: controller.signal,
        });
        if (!response.ok) {
          const payload = await response.json().catch(() => null) as { detail?: unknown; code?: unknown; message?: unknown } | null;
          const detail = payload?.detail && typeof payload.detail === "object" ? payload.detail as { code?: unknown; message?: unknown } : payload;
          const code = typeof detail?.code === "string" ? detail.code : undefined;
          const message = typeof payload?.detail === "string" ? payload.detail : typeof detail?.message === "string" ? detail.message : formatInterfaceMessage("Сервер вернул ошибку {0}", [response.status]);
          if (code === "subscription_read_only") markRuntimeReadOnly();
          const issues = response.status === 422 ? bodyValidationIssues(payload?.detail) : [];
          throw new ApiHttpError(response.status, message, code, issues);
        }
        // Keep cancellation and timeout alive until the response body is read.
        return await read(response);
      } catch (error) {
        if (error instanceof ApiHttpError) throw error;
        if (options.signal?.aborted) throw error;
        const failedOrigin = new URL(requestUrl).origin;
        const replacement = requestUrl.startsWith(`${failedOrigin}/`)
          ? await failoverApiOrigin(failedOrigin).catch(() => undefined) : undefined;
        if (replacement && !isMutation && attempt === 0) {
          requestUrl = replacement + requestUrl.slice(failedOrigin.length);
          continue;
        }
        if (replacement && isMutation) {
          throw new Error("Связь переключена. Запрос не повторён: сначала проверьте, сохранилось ли действие.", { cause: error });
        }
        if (controller.signal.aborted) {
          throw new Error("Сервер не ответил вовремя. Обновите данные перед повтором операции: изменения могли сохраниться.", { cause: error });
        }
        throw error;
      } finally {
        window.clearTimeout(timer);
        options.signal?.removeEventListener("abort", abort);
      }
    }
    throw new Error("Не удалось подключиться к Workspace.");
  } finally {
    if (isMutation) pendingMutations = Math.max(0, pendingMutations - 1);
  }
}

export const loadChairmanMemoContext = (token: string, signal?: AbortSignal) =>
  apiRequest<ChairmanMemoContext>("/chairman-memos/context", { signal }, token);
export const loadChairmanMemos = (token: string, offset = 0, signal?: AbortSignal) =>
  apiRequest<ChairmanMemoRegistry>(`/chairman-memos?offset=${offset}`, { signal }, token);
export const loadChairmanMemo = (token: string, id: string, signal?: AbortSignal) =>
  apiRequest<ChairmanMemo>(`/chairman-memos/${encodeURIComponent(id)}`, { signal }, token);
export const createChairmanMemo = (token: string, fields: ChairmanMemoFields, requestId: string) =>
  apiRequest<ChairmanMemo>("/chairman-memos", { method: "POST", body: JSON.stringify({ ...fields, requestId }) }, token);
export const saveChairmanMemo = (token: string, memo: ChairmanMemo, fields: ChairmanMemoFields) =>
  apiRequest<ChairmanMemo>(`/chairman-memos/${memo.id}`, { method: "PUT", body: JSON.stringify({ ...fields, expectedRevision: memo.revision }) }, token);
export const actOnChairmanMemo = (token: string, memo: ChairmanMemo, action: "submit" | "withdraw" | "approve" | "return" | "start-processing" | "hr-complete" | "complete", comment = "") =>
  apiRequest<ChairmanMemo>(`/chairman-memos/${memo.id}/${action === "approve" || action === "return" ? "decision" : action}`, {
    method: "POST", body: JSON.stringify({ expectedRevision: memo.revision,
      ...(action === "approve" || action === "return" ? { decision: action, comment } : {}) }),
  }, token);
export const downloadChairmanMemoPdf = (token: string, id: string, signal?: AbortSignal) =>
  apiRequest<Blob>(`/chairman-memos/${encodeURIComponent(id)}/pdf`, { signal }, token, 30_000, response => response.blob());

async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  token?: string,
  timeout?: number,
  readResponse?: (response: Response) => Promise<T>,
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has("Accept")) headers.set("Accept", "application/json");
  if (workspacePlatform.kind === "electron") {
    headers.set("X-Desktop-Version", workspacePlatform.version);
  }
  if (options.body !== undefined && !(options.body instanceof FormData)) headers.set("Content-Type", "application/json");
  if (token !== undefined) headers.set("Authorization", `Bearer ${token}`);
  return boundedRequest(`${getApiBaseUrl()}/api/v1${path}`, { ...options, headers }, readResponse ?? (async (response) =>
    response.status === 204 ? undefined as T : await response.json() as T), timeout);
}

export function updateOrganizationBranding(token: string, companyName: string): Promise<unknown> {
  return apiRequest("/runtime/branding", { method: "PUT", body: JSON.stringify({ companyName }) }, token);
}
export function uploadOrganizationLogo(token: string, file: File): Promise<void> {
  const form = new FormData();
  form.append("file", file);
  const headers = new Headers({ Authorization: `Bearer ${token}` });
  if (workspacePlatform.kind === "electron") headers.set("X-Desktop-Version", workspacePlatform.version);
  return boundedRequest(`${getApiBaseUrl()}/api/v1/runtime/branding/logo`, { method: "PUT", body: form,
    headers }, async () => undefined);
}
export function deleteOrganizationLogo(token: string): Promise<unknown> {
  return apiRequest("/runtime/branding/logo", { method: "DELETE" }, token);
}

export function loadExchangeRates(token: string, signal?: AbortSignal): Promise<ExchangeSnapshot> {
  return apiRequest<ExchangeSnapshot>("/context/exchange-rates", { signal }, token, 20_000).then(data => {
    if (!data || !Array.isArray(data.rates) || !data.rates.some(rate => rate.code === "USD")
      || !data.effectiveDate || !data.fetchedAt) throw new Error("Сервер вернул неполные курсы валют.");
    return data;
  });
}
export function loadUzbekistanWeather(token: string, signal?: AbortSignal): Promise<WeatherSnapshot> {
  return apiRequest<WeatherSnapshot>("/context/weather", { signal }, token, 20_000).then(data => {
    if (!data || !Array.isArray(data.locations) || !data.locations.some(place => place.id === "tashkent-city")) {
      throw new Error("Сервер вернул неполные погодные данные.");
    }
    return data;
  });
}

let warmedAssistantMessages: {
  token: string;
  startedAt: number;
  promise: Promise<readonly AssistantMessage[]>;
} | undefined;

export function prewarmAssistantMessages(token: string): void {
  if (warmedAssistantMessages?.token === token && Date.now() - warmedAssistantMessages.startedAt < 60_000) return;
  const promise = apiRequest<readonly AssistantMessage[]>("/assistant/messages", {}, token);
  const entry = { token, startedAt: Date.now(), promise };
  warmedAssistantMessages = entry;
  void promise.catch(() => {
    if (warmedAssistantMessages === entry) warmedAssistantMessages = undefined;
  });
}

export function clearAssistantPreload(): void { warmedAssistantMessages = undefined; }

export function listAssistantChats(token: string): Promise<readonly AssistantChat[]> {
  return apiRequest<readonly AssistantChat[]>("/assistant/chats", {}, token);
}

export function createAssistantChat(token: string): Promise<AssistantChat> {
  return apiRequest<AssistantChat>("/assistant/chats", { method: "POST" }, token);
}

export function clearAssistantChat(token: string, chatId: string): Promise<void> {
  clearAssistantPreload();
  return apiRequest<void>(`/assistant/chats/${encodeURIComponent(chatId)}/messages`, { method: "DELETE" }, token);
}

export function deleteAssistantChat(token: string, chatId: string): Promise<readonly AssistantChat[]> {
  clearAssistantPreload();
  return apiRequest<readonly AssistantChat[]>(`/assistant/chats/${encodeURIComponent(chatId)}`, { method: "DELETE" }, token);
}

export function pinAssistantChat(token: string, chatId: string, pinned: boolean): Promise<readonly AssistantChat[]> {
  return apiRequest<readonly AssistantChat[]>(`/assistant/chats/${encodeURIComponent(chatId)}/pin`,
    { method: "PATCH", body: JSON.stringify({ pinned }) }, token);
}

export function loadAssistantMessages(token: string, chatId?: string): Promise<readonly AssistantMessage[]> {
  const entry = warmedAssistantMessages;
  if (!chatId && entry?.token === token && Date.now() - entry.startedAt < 60_000) {
    warmedAssistantMessages = undefined;
    return entry.promise;
  }
  return apiRequest<readonly AssistantMessage[]>(`/assistant/messages${chatId ? `?chat_id=${encodeURIComponent(chatId)}` : ""}`, {}, token);
}

export interface AssistantAttachmentInput {
  readonly name: string;
  readonly mime_type: "application/pdf" | "image/png" | "image/jpeg" | "image/webp" | "text/plain"
    | "application/vnd.openxmlformats-officedocument.wordprocessingml.document" | "audio/webm";
  readonly data_base64: string;
  readonly as_prompt?: boolean;
}

export function sendAssistantMessage(
  token: string, model: AssistantModel, message: string, attachment?: AssistantAttachmentInput,
  continueDraft = false, chatId?: string, actionKind?: AssistantActionDraft["kind"],
): Promise<AssistantMessage> {
  clearAssistantPreload();
  return apiRequest<AssistantMessage>("/assistant/messages", {
    method: "POST", body: JSON.stringify({ model, message, attachment, continue_draft: continueDraft, chat_id: chatId, action_kind: actionKind }),
  }, token, attachment ? 180_000 : 65_000);
}

export type AssistantRewriteStyle = "conversational" | "friendly" | "professional" | "corporate" | "caveman";

export function rewriteMessengerDraft(
  token: string, text: string, style: AssistantRewriteStyle,
): Promise<{ readonly text: string }> {
  return apiRequest<{ readonly text: string }>("/assistant/rewrite", {
    method: "POST", body: JSON.stringify({ text, style }),
  }, token, 65_000);
}

export function transcribeAssistantVoice(token: string, audio: Blob): Promise<{ readonly text: string }> {
  const headers = new Headers({ "Accept": "application/json", "Content-Type": "audio/webm",
    "Authorization": `Bearer ${token}` });
  if (workspacePlatform.kind === "electron") headers.set("X-Desktop-Version", workspacePlatform.version);
  checkRemoteUploadSize(audio);
  return boundedRequest(`${getApiBaseUrl()}/api/v1/assistant/transcribe`, {
    method: "POST", headers, body: audio,
  }, (response) => response.json() as Promise<{ readonly text: string }>, 75_000);
}

export function loadBirthdayPreference(token: string): Promise<BirthdayPreference> {
  return apiRequest<BirthdayPreference>(isSaasBuild() ? "/profile/birthday" : "/assistant/birthday", {}, token);
}

export function saveBirthdayPreference(token: string, value: BirthdayPreference): Promise<BirthdayPreference> {
  return apiRequest<BirthdayPreference>(isSaasBuild() ? "/profile/birthday" : "/assistant/birthday", {
    method: "PUT", body: JSON.stringify(value),
  }, token);
}

export function generateBirthdayGreeting(
  token: string, postId: string, language: GreetingLanguage,
): Promise<{ readonly text: string }> {
  return apiRequest<{ readonly text: string }>("/assistant/birthday-greeting", {
    method: "POST", body: JSON.stringify({ post_id: postId, language }),
  }, token, 65_000);
}

export function login(
  username: string,
  password: string,
  totpCode?: string,
): Promise<AuthenticationSession> {
  const path = workspacePlatform.kind === "web" ? "/auth/web/login" : "/auth/login";
  return apiRequest<AuthenticationSession>(path, {
    method: "POST",
    body: JSON.stringify({
      username,
      password,
      totpCode,
      deviceLabel: workspacePlatform.kind === "web" ? "Yuksalish Web" : "Windows desktop",
    }),
  });
}

export function refreshAuthentication(refreshToken?: string): Promise<AuthenticationSession> {
  if (workspacePlatform.kind === "web") {
    return apiRequest<AuthenticationSession>("/auth/web/refresh", { method: "POST" });
  }
  if (!refreshToken) return Promise.reject(new Error("Refresh session is missing"));
  return apiRequest<AuthenticationSession>("/auth/refresh", {
    method: "POST",
    body: JSON.stringify({ refreshToken }),
  });
}

export function setAdministratorMode(token: string, enabled: boolean): Promise<AuthenticationSession["user"]> {
  return apiRequest<AuthenticationSession["user"]>("/auth/admin-mode", {
    method: "PUT", body: JSON.stringify({ enabled }),
  }, token);
}

export function logout(token: string): Promise<void> {
  return apiRequest<void>(
    workspacePlatform.kind === "web" ? "/auth/web/logout" : "/auth/logout",
    { method: "POST" },
    token,
  );
}

export function acceptInvitation(
  inviteToken: string,
  password: string,
): Promise<AuthenticationSession> {
  const path = workspacePlatform.kind === "web"
    ? "/auth/web/invitations/accept" : "/auth/invitations/accept";
  return apiRequest<AuthenticationSession>(path, {
    method: "POST",
    body: JSON.stringify({
      inviteToken,
      password,
      deviceLabel: workspacePlatform.kind === "web" ? "Yuksalish Web" : "Windows desktop",
    }),
  });
}

export function createInvitation(
  token: string,
  payload: {
    readonly username: string;
    readonly fullName: string;
    readonly jobTitle?: string;
    readonly positionId?: string;
    readonly role: "admin" | "manager" | "employee";
  },
): Promise<InvitationResult> {
  return apiRequest<InvitationResult>(
    "/auth/invitations",
    { method: "POST", body: JSON.stringify(payload) },
    token,
  );
}

export function loadDirectory(token: string): Promise<DirectoryBootstrap> {
  return apiRequest<DirectoryBootstrap>("/directory", {}, token);
}

export function createPosition(
  token: string,
  name: string,
  sortOrder = 0,
): Promise<WorkspacePosition> {
  return apiRequest<WorkspacePosition>(
    "/directory/positions",
    { method: "POST", body: JSON.stringify({ name, sortOrder }) },
    token,
  );
}

export function updatePosition(
  token: string,
  positionId: string,
  payload: { readonly name?: string; readonly isActive?: boolean; readonly sortOrder?: number; readonly canReopenCompletedTasks?: boolean },
): Promise<WorkspacePosition> {
  return apiRequest<WorkspacePosition>(
    `/directory/positions/${positionId}`,
    { method: "PATCH", body: JSON.stringify(payload) },
    token,
  );
}

export function deletePosition(token: string, positionId: string): Promise<void> {
  return apiRequest<void>(`/directory/positions/${positionId}`, { method: "DELETE" }, token);
}

export function updateEmployeeAccess(
  token: string,
  employeeId: string,
  role: Exclude<WorkspaceRole, "superadmin">,
  positionId?: string,
  departmentId?: string,
  directManagerUserId?: string,
): Promise<DirectoryEmployee> {
  return apiRequest<DirectoryEmployee>(
    `/directory/employees/${employeeId}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        role,
        positionId: positionId || null,
        departmentId: departmentId || null,
        directManagerUserId: directManagerUserId || null,
      }),
    },
    token,
  );
}

export function updateOwnSuperadminOrganization(
  token: string,
  positionId?: string,
  departmentId?: string,
): Promise<DirectoryEmployee> {
  return apiRequest<DirectoryEmployee>(
    "/directory/employees/me/organization",
    {
      method: "PATCH",
      body: JSON.stringify({
        positionId: positionId || null,
        departmentId: departmentId || null,
      }),
    },
    token,
  );
}

export function updateEmployeeStatus(
  token: string,
  employeeId: string,
  status: ManagedEmployeeStatus,
  reason: string,
): Promise<DirectoryEmployee> {
  return apiRequest<DirectoryEmployee>(
    `/directory/employees/${employeeId}/status`,
    { method: "PATCH", body: JSON.stringify({ status, reason }) },
    token,
  );
}

export function loadAdministrativeChats(token: string): Promise<readonly AdministrativeChat[]> {
  return apiRequest<readonly AdministrativeChat[]>("/administration/chats", {}, token);
}

export function createAdministrativeChatInspection(
  token: string,
  chatId: string,
  reason: string,
  durationMinutes: 15 | 30 | 60,
): Promise<AdministrativeChatInspection> {
  return apiRequest<AdministrativeChatInspection>(
    "/administration/chat-inspections",
    { method: "POST", body: JSON.stringify({ chatId, reason, durationMinutes }) },
    token,
  );
}

export function revokeAdministrativeChatInspection(token: string, inspectionId: string): Promise<void> {
  return apiRequest<void>(
    `/administration/chat-inspections/${inspectionId}`,
    { method: "DELETE" },
    token,
  );
}

export function createDepartment(
  token: string,
  payload: { readonly code: string; readonly name: string; readonly iconKey?: WorkspaceDepartment["iconKey"]; readonly scope: NonNullable<WorkspaceDepartment["scope"]>; readonly parentId?: string },
): Promise<WorkspaceDepartment> {
  return apiRequest<WorkspaceDepartment>(
    "/directory/departments",
    { method: "POST", body: JSON.stringify(payload) },
    token,
  );
}

export function updateDepartment(
  token: string,
  departmentId: string,
  payload: { readonly code?: string; readonly name?: string; readonly iconKey?: WorkspaceDepartment["iconKey"]; readonly scope?: WorkspaceDepartment["scope"]; readonly parentId?: string | null; readonly leadUserId?: string | null },
): Promise<WorkspaceDepartment> {
  return apiRequest<WorkspaceDepartment>(
    `/directory/departments/${departmentId}`,
    { method: "PATCH", body: JSON.stringify(payload) },
    token,
  );
}

export function deleteDepartment(token: string, departmentId: string): Promise<void> {
  return apiRequest<void>(`/directory/departments/${departmentId}`, { method: "DELETE" }, token);
}

export function updateDepartmentMembers(
  token: string,
  departmentId: string,
  memberIds: readonly string[],
): Promise<WorkspaceDepartment> {
  return apiRequest<WorkspaceDepartment>(
    `/directory/departments/${departmentId}/members`,
    { method: "PUT", body: JSON.stringify({ memberIds }) },
    token,
  );
}

export function setModuleAccessRule(
  token: string,
  subjectType: ModuleAccessSubject,
  subjectKey: string,
  moduleKey: string,
  permissions: ModulePermissionSet,
): Promise<ModuleAccessRule> {
  return apiRequest<ModuleAccessRule>(
    `/directory/access-rules/${subjectType}/${subjectKey}/${moduleKey}`,
    { method: "PUT", body: JSON.stringify({ permissions }) },
    token,
  );
}

export function setRegionalAssistantAccess(
  token: string,
  enabled: boolean,
): Promise<readonly ModuleAccessRule[]> {
  return apiRequest<readonly ModuleAccessRule[]>(
    "/directory/assistant-regional-access",
    { method: "POST", body: JSON.stringify({ enabled }) },
    token,
  );
}

export function deleteModuleAccessRule(
  token: string,
  subjectType: ModuleAccessSubject,
  subjectKey: string,
  moduleKey: string,
): Promise<void> {
  return apiRequest<void>(
    `/directory/access-rules/${subjectType}/${subjectKey}/${moduleKey}`,
    { method: "DELETE" },
    token,
  );
}

export function createPasswordReset(
  token: string,
  username: string,
  resetTotp: boolean,
): Promise<PasswordResetResult> {
  return apiRequest<PasswordResetResult>(
    "/auth/password-resets",
    { method: "POST", body: JSON.stringify({ username, resetTotp }) },
    token,
  );
}

export function changeOwnPassword(token: string, password: string): Promise<void> {
  return apiRequest<void>(
    "/auth/password",
    { method: "PUT", body: JSON.stringify({ password }) },
    token,
  );
}

export function changeUserPassword(token: string, userId: string, password: string): Promise<void> {
  return apiRequest<void>(
    `/auth/users/${encodeURIComponent(userId)}/password`,
    { method: "PUT", body: JSON.stringify({ password }) },
    token,
  );
}

export function completePasswordReset(
  resetToken: string,
  password: string,
): Promise<AuthenticationSession> {
  const path = workspacePlatform.kind === "web"
    ? "/auth/web/password-resets/complete" : "/auth/password-resets/complete";
  return apiRequest<AuthenticationSession>(path, {
    method: "POST",
    body: JSON.stringify({
      resetToken,
      password,
      deviceLabel: workspacePlatform.kind === "web" ? "Yuksalish Web" : "Windows desktop",
    }),
  });
}

export function getTotpStatus(token: string): Promise<{ readonly enabled: boolean }> {
  return apiRequest<{ readonly enabled: boolean }>("/auth/totp", {}, token);
}

export function setupTotp(token: string): Promise<TotpSetup> {
  return apiRequest<TotpSetup>("/auth/totp/setup", { method: "POST" }, token);
}

export function confirmTotp(
  token: string,
  code: string,
): Promise<{ readonly enabled: boolean }> {
  return apiRequest<{ readonly enabled: boolean }>(
    "/auth/totp/confirm",
    { method: "POST", body: JSON.stringify({ code }) },
    token,
  );
}

export function loadSessions(token: string): Promise<readonly SessionSummary[]> {
  return apiRequest<readonly SessionSummary[]>("/auth/sessions", {}, token);
}

export function revokeSession(token: string, sessionId: string): Promise<void> {
  return apiRequest<void>(`/auth/sessions/${sessionId}`, { method: "DELETE" }, token);
}

export function createDevelopmentSession(username: string): Promise<DevelopmentSession> {
  return apiRequest<DevelopmentSession>("/auth/development-session", {
    method: "POST",
    body: JSON.stringify({ username }),
  });
}

export function loadWorkspace(token: string): Promise<WorkspaceBootstrap> {
  const query = new URLSearchParams({ includeMessageHistory: "false", approvalArchive: "windowed" });
  return apiRequest<WorkspaceBootstrap>(`/workspace/bootstrap?${query}`, {}, token);
}

export interface ChatMessagePageOptions {
  readonly limit?: number;
  readonly before?: string;
  readonly after?: string;
  readonly around?: string;
  readonly pinned?: boolean;
  readonly own?: boolean;
  readonly query?: string;
}

export function loadMessageReadReceipts(token: string, chatId: string, messageId: string, signal?: AbortSignal) {
  return apiRequest<readonly MessageReadReceipt[]>(
    `/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/readers`,
    { signal }, token,
  );
}

export function loadChatMessagePage(token: string, chatId: string, options: ChatMessagePageOptions = {}, signal?: AbortSignal): Promise<ChatMessagePage> {
  if ([options.before, options.after, options.around].filter(Boolean).length > 1) {
    return Promise.reject(new Error("Выберите одно направление загрузки переписки."));
  }
  const query = new URLSearchParams({ limit: String(Math.min(15, Math.max(1, Math.trunc(options.limit ?? 15) || 15))) });
  for (const key of ["before", "after", "around", "query"] as const) if (options[key]) query.set(key, options[key]);
  if (options.pinned) query.set("pinned", "true");
  if (options.own) query.set("own", "true");
  return apiRequest<ChatMessagePage>(`/chats/${encodeURIComponent(chatId)}/messages?${query}`, { signal }, token);
}

export function searchChatMessageIds(token: string, query: string, signal?: AbortSignal): Promise<{ readonly chatIds: readonly string[] }> {
  return apiRequest(`/chats/message-search?${new URLSearchParams({ query })}`, { signal }, token);
}

export interface ApprovalArchiveQuery {
  readonly status: ApprovalArchiveStatus;
  readonly q?: string;
  readonly scope?: ApprovalArchiveScope;
  readonly offset?: number;
}

function archiveQuery(options: Pick<ApprovalArchiveQuery, "q" | "scope"> & Partial<Pick<ApprovalArchiveQuery, "offset" | "status">>): string {
  const query = new URLSearchParams({ scope: options.scope ?? "all" });
  if (options.status) { query.set("status", options.status); query.set("limit", "15"); query.set("offset", String(Math.max(0, Math.trunc(options.offset ?? 0)))); }
  if (options.q?.trim()) query.set("q", options.q.trim());
  return query.toString();
}

export function loadPaymentArchive(token: string, options: ApprovalArchiveQuery & { readonly year?: number }, signal?: AbortSignal): Promise<ArchivePage<ApprovalRequestSummary>> {
  const query = new URLSearchParams(archiveQuery(options));
  if (options.year !== undefined) query.set("year", String(options.year));
  return apiRequest(`/approval-requests/archive?${query}`, { signal }, token);
}

export function loadPaymentArchiveYears(token: string, signal?: AbortSignal): Promise<PaymentArchiveYears> {
  return apiRequest("/approval-requests/archive/years", { signal }, token);
}

export function loadTripArchive(token: string, options: ApprovalArchiveQuery, signal?: AbortSignal): Promise<ArchivePage<TripRequest>> {
  return apiRequest(`/trip-requests/archive?${archiveQuery(options)}`, { signal }, token);
}

export function loadPaymentArchiveCounts(token: string, options: Pick<ApprovalArchiveQuery, "q" | "scope"> = {}, signal?: AbortSignal): Promise<ApprovalArchiveCounts> {
  return apiRequest(`/approval-requests/archive/counts?${archiveQuery(options)}`, { signal }, token);
}

export function loadTripArchiveCounts(token: string, options: Pick<ApprovalArchiveQuery, "q" | "scope"> = {}, signal?: AbortSignal): Promise<ApprovalArchiveCounts> {
  return apiRequest(`/trip-requests/archive/counts?${archiveQuery(options)}`, { signal }, token);
}

export function loadPaymentRequestDetail(token: string, id: string, signal?: AbortSignal): Promise<ApprovalRequestDetail> {
  return apiRequest(`/approval-requests/${encodeURIComponent(id)}`, { signal }, token);
}

export function loadTripRequestDetail(token: string, id: string, signal?: AbortSignal): Promise<TripRequest> {
  return apiRequest(`/trip-requests/${encodeURIComponent(id)}`, { signal }, token);
}

export async function loadTripMapEntries(token: string, signal?: AbortSignal): Promise<readonly TripMapEntry[]> {
  const response = await apiRequest<{ readonly items: readonly TripMapEntry[] }>("/trip-requests/map", { signal }, token);
  return response.items;
}

export function deleteWorkspaceNotification(token: string, id: string): Promise<void> {
  return apiRequest<void>(`/notifications/${encodeURIComponent(id)}`, { method: "DELETE" }, token);
}

export function markWorkspaceNotificationRead(
  token: string,
  notificationId: string,
): Promise<WorkspaceNotification> {
  return apiRequest<WorkspaceNotification>(
    `/notifications/${notificationId}/read`,
    { method: "PATCH" },
    token,
  );
}

export function markAllWorkspaceNotificationsRead(token: string): Promise<void> {
  return apiRequest<void>("/notifications/read-all", { method: "POST" }, token);
}

export function markWorkspaceNotificationDesktopDelivered(
  token: string,
  notificationId: string,
): Promise<WorkspaceNotification> {
  return apiRequest<WorkspaceNotification>(
    `/notifications/${notificationId}/desktop-delivered`,
    { method: "PATCH" },
    token,
  );
}

export function updateWorkspaceNotificationPreferences(
  token: string,
  preferences: NotificationPreferences,
): Promise<NotificationPreferences> {
  return apiRequest<NotificationPreferences>(
    "/notification-preferences",
    { method: "PUT", body: JSON.stringify(preferences) },
    token,
  );
}

const leadershipSuggestionsPath = "/leadership-suggestions";

export function loadLeadershipSuggestionAccess(token: string, signal?: AbortSignal) {
  return apiRequest<LeadershipSuggestionAccess>(leadershipSuggestionsPath, { signal }, token);
}

export function loadLeadershipSuggestions(token: string, before?: string, signal?: AbortSignal) {
  const query = before ? `?before=${encodeURIComponent(before)}` : "";
  return apiRequest<LeadershipSuggestionPage>(`${leadershipSuggestionsPath}/inbox${query}`, { signal }, token);
}

export function loadLeadershipSuggestion(token: string, id: string, signal?: AbortSignal) {
  return apiRequest<LeadershipSuggestion>(`${leadershipSuggestionsPath}/inbox/${encodeURIComponent(id)}`, { signal }, token);
}

export function sendLeadershipSuggestion(token: string, body: string, anonymous: boolean) {
  return apiRequest<void>(leadershipSuggestionsPath, {
    method: "POST", body: JSON.stringify({ body, anonymous }),
  }, token);
}

export function saveLeadershipSuggestionRecipients(token: string, recipientIds: readonly string[]) {
  return apiRequest<string[]>(`${leadershipSuggestionsPath}/recipients`, {
    method: "PUT", body: JSON.stringify({ recipientIds }),
  }, token);
}

export function loadSupportRegistry(token: string, signal?: AbortSignal): Promise<SupportRegistry> {
  return apiRequest<SupportRegistry>("/support-requests", { signal }, token);
}

export function createSupportRequest(
  token: string,
  payload: SupportRequestInput,
): Promise<SupportRequest> {
  return apiRequest<SupportRequest>(
    "/support-requests",
    { method: "POST", body: JSON.stringify(payload) },
    token,
  );
}

export function actOnSupportRequest(
  token: string,
  requestId: string,
  payload: SupportAdminActionInput,
): Promise<SupportRequest> {
  return apiRequest<SupportRequest>(
    `/support-requests/${encodeURIComponent(requestId)}/actions`,
    { method: "POST", body: JSON.stringify(payload) },
    token,
  );
}

export function markSupportResponsesRead(token: string): Promise<void> {
  return apiRequest<void>("/support-requests/responses/read", { method: "POST" }, token);
}

export function sendWorkspaceMessage(
  token: string,
  chatId: string,
  body: string,
  options?: MessageOptions,
): Promise<ChatMessage> {
  return apiRequest<ChatMessage>(
    `/chats/${chatId}/messages`,
    { method: "POST", body: JSON.stringify({ body, ...options }) },
    token,
  );
}

export function createWorkspaceChat(token: string, payload: CreateChatInput): Promise<ChatSummary> {
  return apiRequest("/chats", { method: "POST", body: JSON.stringify(payload) }, token);
}

export function forwardWorkspaceContent(token: string, chatId: string, source: ForwardSource, requestId: string): Promise<ChatMessage> {
  return apiRequest(`/chats/${chatId}/forwards`, { method: "POST",
    body: JSON.stringify({ kind: source.kind, sourceId: source.id, requestId }) }, token);
}

export function loadWorkspaceFeedPost(token: string, id: string): Promise<FeedPost> {
  return apiRequest(`/feed/posts/${id}`, { method: "GET" }, token);
}

export function updateWorkspaceChat(token: string, id: string, title: string, description: string): Promise<ChatSummary> {
  return apiRequest(`/chats/${id}`, { method: "PATCH", body: JSON.stringify({ title, description }) }, token);
}

export function updateWorkspaceChatAvatar(token: string, id: string, avatarIconKey: ChatAvatarIconKey | null): Promise<ChatSummary> {
  return apiRequest(`/chats/${id}/avatar-icon`, { method: "PUT", body: JSON.stringify({ avatarIconKey }) }, token);
}

export function deleteWorkspaceChat(token: string, id: string): Promise<void> {
  return apiRequest(`/chats/${id}`, { method: "DELETE" }, token);
}

export function dismissWorkspaceChat(token: string, id: string): Promise<void> {
  return apiRequest<void>(`/chats/${encodeURIComponent(id)}/visibility`, { method: "DELETE" }, token);
}

export function addWorkspaceChatMembers(token: string, id: string, memberIds: readonly string[], showHistory: boolean): Promise<ChatSummary> {
  return apiRequest(`/chats/${id}/members`, { method: "POST", body: JSON.stringify({ memberIds, showHistory }) }, token);
}

export function setWorkspaceChatMember(token: string, id: string, member: ChatMember): Promise<ChatSummary> {
  return apiRequest(`/chats/${id}/members/${member.userId}`, { method: "PUT", body: JSON.stringify(member) }, token);
}

export function removeWorkspaceChatMember(token: string, id: string, userId: string): Promise<void> {
  return apiRequest(`/chats/${id}/members/${userId}`, { method: "DELETE" }, token);
}

export function transferWorkspaceChatOwner(token: string, id: string, userId: string): Promise<ChatSummary> {
  return apiRequest(`/chats/${id}/owner`, { method: "POST", body: JSON.stringify({ userId }) }, token);
}

export function editWorkspaceMessage(
  token: string,
  message: ChatMessage,
  body: string,
  mentionUserIds: readonly string[],
  entities?: readonly MessageEntity[],
): Promise<ChatMessage> {
  return apiRequest(`/messages/${message.id}`, {
    method: "PATCH", body: JSON.stringify({ body, expectedRevision: message.revision ?? 1, mentionUserIds, entities }),
  }, token);
}

export function deleteWorkspaceMessage(token: string, message: ChatMessage): Promise<ChatMessage> {
  return apiRequest(`/messages/${message.id}`, {
    method: "DELETE", body: JSON.stringify({ expectedRevision: message.revision ?? 1 }),
  }, token);
}

export function toggleWorkspaceMessageReaction(
  token: string,
  messageId: string,
  emoji: MessageReactionEmoji,
): Promise<ChatMessage> {
  return apiRequest(`/messages/${messageId}/reactions`, {
    method: "POST",
    body: JSON.stringify({ emoji }),
  }, token);
}

export function setWorkspaceMessagePinned(
  token: string,
  messageId: string,
  pinned: boolean,
  scope: "all" | "self" = "all",
): Promise<ChatMessage> {
  return apiRequest(`/messages/${messageId}/pin`, {
    method: "PUT",
    body: JSON.stringify({ pinned, scope }),
  }, token);
}

export function markWorkspaceChatRead(token: string, chatId: string): Promise<void> {
  return apiRequest<void>(`/chats/${chatId}/read`, { method: "POST" }, token);
}

export function searchWorkspaceMessages(
  token: string,
  query: string,
): Promise<readonly ChatMessage[]> {
  return apiRequest<readonly ChatMessage[]>(
    `/messages/search?q=${encodeURIComponent(query)}`,
    {},
    token,
  );
}

export function createWorkspaceFeedPost(
  token: string,
  title: string,
  body: string,
): Promise<FeedPost> {
  return apiRequest<FeedPost>(
    "/feed/posts",
    { method: "POST", body: JSON.stringify({ title, body }) },
    token,
  );
}

export function addWorkspaceFeedComment(
  token: string,
  postId: string,
  body: string,
  parentCommentId?: string,
): Promise<FeedPost> {
  return apiRequest<FeedPost>(
    `/feed/posts/${postId}/comments`,
    { method: "POST", body: JSON.stringify({ body, parentCommentId }) },
    token,
  );
}

export function deleteWorkspaceFeedComment(
  token: string,
  postId: string,
  commentId: string,
): Promise<FeedPost> {
  return apiRequest<FeedPost>(
    `/feed/posts/${postId}/comments/${commentId}`,
    { method: "DELETE" },
    token,
  );
}

export function setWorkspaceFeedReaction(
  token: string,
  postId: string,
  emoji: string,
  reacted: boolean,
  commentId?: string,
): Promise<FeedPost> {
  const target = commentId ? `/comments/${commentId}` : "";
  return apiRequest<FeedPost>(
    `/feed/posts/${postId}${target}/reactions/${encodeURIComponent(emoji)}`,
    { method: reacted ? "PUT" : "DELETE" },
    token,
  );
}

export function setWorkspaceFeedLike(
  token: string,
  postId: string,
  liked: boolean,
): Promise<FeedPost> {
  return apiRequest<FeedPost>(
    `/feed/posts/${postId}/like`,
    { method: liked ? "PUT" : "DELETE" },
    token,
  );
}

export function pinWorkspaceFeedPost(
  token: string,
  postId: string,
  isPinned: boolean,
): Promise<FeedPost> {
  return apiRequest<FeedPost>(
    `/feed/posts/${postId}/pin`,
    { method: "PATCH", body: JSON.stringify({ isPinned }) },
    token,
  );
}

export function deleteWorkspaceFeedPost(token: string, postId: string): Promise<void> {
  return apiRequest<void>(`/feed/posts/${postId}`, { method: "DELETE" }, token);
}

export function createWorkspaceCalendarEvent(
  token: string,
  payload: CalendarEventInput,
): Promise<CalendarEvent> {
  return apiRequest<CalendarEvent>(
    "/calendar/events",
    { method: "POST", body: JSON.stringify(payload) },
    token,
  );
}

export function updateWorkspaceCalendarEvent(
  token: string,
  eventId: string,
  payload: CalendarEventInput,
): Promise<CalendarEvent> {
  return apiRequest<CalendarEvent>(
    `/calendar/events/${eventId}`,
    { method: "PATCH", body: JSON.stringify(payload) },
    token,
  );
}

export function cancelWorkspaceCalendarEvent(
  token: string,
  eventId: string,
): Promise<CalendarEvent> {
  return apiRequest<CalendarEvent>(
    `/calendar/events/${eventId}/cancel`,
    { method: "POST" },
    token,
  );
}

export function respondToWorkspaceCalendarEvent(
  token: string,
  eventId: string,
  status: "accepted" | "declined",
): Promise<CalendarEvent> {
  return apiRequest<CalendarEvent>(
    `/calendar/events/${eventId}/response`,
    { method: "POST", body: JSON.stringify({ status }) },
    token,
  );
}

export function createWorkspaceTask(
  token: string,
  payload: WorkspaceTaskCreateInput,
): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(
    "/tasks",
    { method: "POST", body: JSON.stringify(payload) },
    token,
  );
}

export async function loadTaskProposals(token: string): Promise<readonly TaskProposal[]> {
  const proposals = await apiRequest<readonly TaskProposal[]>("/task-proposals", {}, token);
  if (!Array.isArray(proposals)) throw new Error("Сервер вернул некорректный список заявок");
  return proposals;
}

export function resolveWorkspaceNotice(token: string, id: string): Promise<WorkspaceNoticeTarget> {
  return apiRequest(`/telegram-notifications/open/${encodeURIComponent(id)}`, {}, token);
}

export function loadTaskProposalContext(token: string, signal?: AbortSignal): Promise<TaskProposalContext> {
  return apiRequest("/task-proposals/context", { signal, cache: "no-store" }, token);
}

export function proposeWorkspaceTask(token: string, payload: TaskProposalWrite): Promise<TaskProposal> {
  return apiRequest("/task-proposals", { method: "POST", body: JSON.stringify(payload) }, token);
}

export function decideTaskProposal(token: string, id: string, action: "approve" | "reject" | "cancel", reason = "", changes?: { readonly assigneeId?: string; readonly dueAt?: string | null; readonly importReviewed?: boolean }): Promise<TaskProposal> {
  return apiRequest(`/task-proposals/${encodeURIComponent(id)}/decision`, {
    method: "POST", body: JSON.stringify({ action, reason, ...changes }),
  }, token);
}

export function loadTaskHistory(token: string, taskId: string, offset = 0): Promise<TaskHistoryPage> {
  return apiRequest<TaskHistoryPage>(`/tasks/${encodeURIComponent(taskId)}/history?offset=${offset}`, {}, token);
}

export function loadTaskProjectOptions(token: string): Promise<readonly TaskProjectOption[]> {
  return apiRequest<readonly TaskProjectOption[]>("/tasks/project-options", {}, token);
}

export function loadTaskPlans(token: string): Promise<readonly TaskPlan[]> {
  return apiRequest<readonly TaskPlan[]>("/task-plans", {}, token);
}

export function createTaskPlan(token: string, payload: TaskPlanWrite): Promise<TaskPlan> {
  return apiRequest<TaskPlan>("/task-plans", {
    method: "POST", body: JSON.stringify(payload),
  }, token);
}

export function updateTaskPlan(token: string, planId: string, payload: TaskPlanWrite): Promise<TaskPlan> {
  return apiRequest<TaskPlan>(`/task-plans/${encodeURIComponent(planId)}`, {
    method: "PUT", body: JSON.stringify(payload),
  }, token);
}

export function setTaskPlanStatus(
  token: string, planId: string, status: TaskPlan["status"],
): Promise<TaskPlan> {
  return apiRequest<TaskPlan>(`/task-plans/${encodeURIComponent(planId)}/status`, {
    method: "PATCH", body: JSON.stringify({ status }),
  }, token);
}

export function previewTaskPlanImport(token: string, file: File): Promise<TaskPlanImportPreview> {
  if (file.size > 10 * 1024 * 1024) throw new Error("План не должен превышать 10 МБ");
  return boundedRequest(
    `${getApiBaseUrl()}/api/v1/task-plans/import/preview?fileName=${encodeURIComponent(file.name)}`,
    { method: "POST", body: file, headers: {
      Authorization: `Bearer ${token}`, "Content-Type": file.type || "application/octet-stream",
    } },
    (response) => response.json() as Promise<TaskPlanImportPreview>, 120_000,
  );
}

export function confirmTaskPlanImport(token: string, payload: TaskPlanImportConfirm): Promise<TaskPlan> {
  return apiRequest<TaskPlan>("/task-plans/import/confirm", {
    method: "POST", body: JSON.stringify(payload),
  }, token, 120_000);
}

export function setTaskPlanLink(
  token: string, planId: string, taskId: string, linked: boolean,
): Promise<void> {
  return apiRequest<void>(
    `/task-plans/${encodeURIComponent(planId)}/tasks/${encodeURIComponent(taskId)}`,
    { method: linked ? "PUT" : "DELETE" }, token,
  );
}

export function updateWorkspaceTask(
  token: string,
  taskId: string,
  payload: WorkspaceTaskUpdateInput,
): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(
    `/tasks/${taskId}`,
    { method: "PATCH", body: JSON.stringify(payload) },
    token,
  );
}

export function requestWorkspaceTaskDeadline(
  token: string, taskId: string, proposedDueAt: string, reason: string,
): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(`/tasks/${taskId}/deadline-requests`, {
    method: "POST", body: JSON.stringify({ proposedDueAt, reason }),
  }, token);
}

export function decideWorkspaceTaskDeadline(
  token: string, taskId: string, requestId: string, approved: boolean,
): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(`/tasks/${taskId}/deadline-requests/${requestId}/decision`, {
    method: "POST", body: JSON.stringify({ approved }),
  }, token);
}

export function extendWorkspaceTaskDeadline(
  token: string, taskId: string, proposedDueAt: string,
): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(`/tasks/${taskId}/extend-deadline`, {
    method: "POST", body: JSON.stringify({ proposedDueAt }),
  }, token);
}

export function deleteWorkspaceTask(token: string, taskId: string): Promise<void> {
  return apiRequest<void>(`/tasks/${taskId}`, { method: "DELETE" }, token);
}

export function changeWorkspaceTaskStatus(
  token: string,
  taskId: string,
  status: TaskStatus,
): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(
    `/tasks/${taskId}/status`,
    { method: "PATCH", body: JSON.stringify({ status }) },
    token,
  );
}

export function submitWorkspaceTaskResult(
  token: string,
  taskId: string,
  resultText: string,
): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(
    `/tasks/${taskId}/submit-result`,
    { method: "POST", body: JSON.stringify({ resultText }) },
    token,
  );
}

export function acceptWorkspaceTaskResult(
  token: string,
  taskId: string,
): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(
    `/tasks/${taskId}/accept-result`,
    { method: "POST" },
    token,
  );
}

export function loadPersonalEfficiency(token: string, period?: string, signal?: AbortSignal): Promise<PersonalEfficiency> {
  const suffix = period ? `?period=${encodeURIComponent(period)}` : "";
  return apiRequest<PersonalEfficiency>(`/profile/me/efficiency${suffix}`, { signal }, token);
}

export function deleteWorkspaceTaskAttachment(token: string, taskId: string, attachmentId: string): Promise<void> {
  return apiRequest<void>(`/tasks/${encodeURIComponent(taskId)}/attachments/${encodeURIComponent(attachmentId)}`,
    { method: "DELETE" }, token);
}

export function loadWorkspaceEfficiency(
  token: string,
  period?: string,
): Promise<EfficiencyOverview> {
  const suffix = period ? `?period=${encodeURIComponent(period)}` : "";
  return apiRequest<EfficiencyOverview>(`/efficiency${suffix}`, {}, token);
}

export function loadMyWorkday(token: string, signal?: AbortSignal): Promise<WorkdayMe> {
  return apiRequest<WorkdayMe>("/workday/me", { signal }, token);
}

export function startMyWorkday(token: string): Promise<WorkdayMe> {
  return apiRequest<WorkdayMe>("/workday/start", { method: "POST" }, token);
}

export function finishMyWorkday(token: string): Promise<WorkdayMe> {
  return apiRequest<WorkdayMe>("/workday/finish", { method: "POST" }, token);
}

export function loadTeamWorkday(token: string): Promise<WorkdayTeam> {
  return apiRequest<WorkdayTeam>("/workday/team", {}, token);
}

export function saveWorkdaySchedule(
  token: string,
  userId: string,
  startsAt: string,
  endsAt: string,
): Promise<WorkdaySchedule> {
  return apiRequest<WorkdaySchedule>(`/workday/schedules/${encodeURIComponent(userId)}`, {
    method: "PUT",
    body: JSON.stringify({ startsAt, endsAt }),
  }, token);
}

export function returnWorkspaceTaskForRevision(
  token: string,
  taskId: string,
  reasonCode: TaskReturnReason,
  reasonText: string,
): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(
    `/tasks/${taskId}/return-for-revision`,
    { method: "POST", body: JSON.stringify({ reasonCode, reasonText }) },
    token,
  );
}

export function reopenWorkspaceTask(token: string, taskId: string, reason: string): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(
    `/tasks/${taskId}/reopen`,
    { method: "POST", body: JSON.stringify({ reason }) },
    token,
  );
}

export function setWorkspaceTaskEfficiencyExclusion(
  token: string,
  taskId: string,
  excluded: boolean,
  reasonCode?: TaskEfficiencyExclusionReason,
  reasonText = "",
): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(
    `/tasks/${taskId}/efficiency-exclusion`,
    { method: "PUT", body: JSON.stringify({ excluded, reasonCode, reasonText }) },
    token,
  );
}

export function setWorkspaceTaskParticipant(
  token: string,
  taskId: string,
  userId: string,
  role: TaskParticipantRole,
): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(
    `/tasks/${taskId}/participants`,
    { method: "PUT", body: JSON.stringify({ userId, role }) },
    token,
  );
}

export function removeWorkspaceTaskParticipant(
  token: string,
  taskId: string,
  userId: string,
): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(
    `/tasks/${taskId}/participants/${userId}`,
    { method: "DELETE" },
    token,
  );
}

export function addWorkspaceTaskChecklistItem(
  token: string,
  taskId: string,
  title: string,
): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(
    `/tasks/${taskId}/checklist`,
    { method: "POST", body: JSON.stringify({ title }) },
    token,
  );
}

export function toggleWorkspaceTaskChecklistItem(
  token: string,
  taskId: string,
  itemId: string,
  isCompleted: boolean,
): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(
    `/tasks/${taskId}/checklist/${itemId}`,
    { method: "PATCH", body: JSON.stringify({ isCompleted }) },
    token,
  );
}

export function deleteWorkspaceTaskChecklistItem(
  token: string,
  taskId: string,
  itemId: string,
): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(
    `/tasks/${taskId}/checklist/${itemId}`,
    { method: "DELETE" },
    token,
  );
}

export function addWorkspaceTaskComment(
  token: string,
  taskId: string,
  body: string,
): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(
    `/tasks/${taskId}/comments`,
    { method: "POST", body: JSON.stringify({ body }) },
    token,
  );
}

export function setWorkspaceTaskCommentReaction(
  token: string,
  taskId: string,
  commentId: string,
  emoji: string,
  reacted: boolean,
): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(
    `/tasks/${taskId}/comments/${commentId}/reactions/${encodeURIComponent(emoji)}`,
    { method: reacted ? "PUT" : "DELETE" },
    token,
  );
}

export function setWorkspaceTaskDependency(
  token: string,
  taskId: string,
  dependsOnTaskId: string,
  dependencyKind: "blocks" | "relates" = "blocks",
): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(
    `/tasks/${taskId}/dependencies`,
    { method: "PUT", body: JSON.stringify({ dependsOnTaskId, dependencyKind }) },
    token,
  );
}

export function removeWorkspaceTaskDependency(
  token: string,
  taskId: string,
  dependsOnTaskId: string,
): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(
    `/tasks/${taskId}/dependencies/${dependsOnTaskId}`,
    { method: "DELETE" },
    token,
  );
}

export function setWorkspaceTaskCycle(
  token: string,
  taskId: string,
  payload: {
    readonly title: string;
    readonly scheduleKind: "daily" | "weekly" | "monthly" | "calendar";
    readonly interval: number;
    readonly calendarRule?: "weekdays" | "month_days" | null;
    readonly weekdays?: readonly number[];
    readonly monthDays?: readonly number[];
    readonly nextRunAt?: string | null;
    readonly isEnabled: boolean;
    readonly timezone?: string;
  },
): Promise<WorkspaceTask> {
  return apiRequest<WorkspaceTask>(
    `/tasks/${taskId}/cycle`,
    { method: "PUT", body: JSON.stringify(payload) },
    token,
  );
}

export function saveWorkspaceWorkflow(
  token: string,
  workflow: WorkflowDefinition,
): Promise<WorkflowDefinition> {
  return apiRequest<WorkflowDefinition>(
    `/approval-templates/${workflow.id}/graph`,
    {
      method: "PUT",
      body: JSON.stringify({ nodes: workflow.nodes, edges: workflow.edges }),
    },
    token,
  );
}

export function publishWorkspaceWorkflow(
  token: string,
  workflowId: string,
): Promise<WorkflowDefinition> {
  return apiRequest<WorkflowDefinition>(
    `/approval-templates/${workflowId}/publish`,
    { method: "POST" },
    token,
  );
}

export interface PaymentRequestInput extends PaymentRequestDetails {
  readonly title: string;
  readonly amount: number;
  readonly currency: string;
  readonly purpose: string;
  readonly sourceTaskId?: string;
  readonly calendarEventId?: string | null;
  readonly changeComment?: string;
}

// Matches CreateApprovalRequest on the server, which counts Unicode code points.
export const maxPaymentTitleLength = 240;
export const paymentTitleLengthMessage = "Название заявки должно быть не длиннее {0} символов. Подробности укажите в комментарии.";

const paymentLinkErrors = new Map([
  ["Direction does not belong to the project", "Выберите актуальное направление проекта."],
  ["Budget article and payment project must match", "Выберите бюджетную статью заново или укажите «Без статьи»."],
  ["Select a project for the budget article", "Чтобы выбрать бюджетную статью, сначала укажите проект."],
]);

const paymentValidationFields = new Map([
  ["title", "Название заявки"],
  ["amount", "Сумма заявки"],
  ["currency", "Валюта"],
  ["purpose", "Назначение платежа"],
  ["paymentPurpose", "Цель оплаты"],
  ["transferType", "Вид перечисления"],
  ["projectId", "Проект"],
  ["workstreamId", "Направление"],
  ["budgetArticleId", "Статья бюджета"],
  ["responsibleUserId", "Ответственный"],
  ["deadline", "Срок оплаты"],
  ["comment", "Комментарий"],
]);

export async function createWorkspaceApproval(
  token: string,
  payload: PaymentRequestInput,
): Promise<ApprovalRequestSummary> {
  try {
    return await apiRequest<ApprovalRequestSummary>(
      "/approval-requests",
      { method: "POST", body: JSON.stringify(payload) },
      token,
    );
  } catch (error) {
    if (!(error instanceof ApiHttpError) || error.status !== 422) throw error;
    const linkError = paymentLinkErrors.get(error.message);
    if (linkError) throw new ApiHttpError(error.status, translateText(linkError));
    for (const issue of error.validationIssues) {
      const field = issue.field.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
      if (field === "title" && issue.type === "string_too_long") {
        throw new ApiHttpError(error.status, formatInterfaceMessage(paymentTitleLengthMessage, [maxPaymentTitleLength]));
      }
      const label = paymentValidationFields.get(field);
      if (label) throw new ApiHttpError(error.status, formatInterfaceMessage("Проверьте поле «{0}».", [translateText(label)]));
    }
    throw error;
  }
}

export function actOnWorkspaceApproval(
  token: string,
  requestId: string,
  action: "approve" | "reject" | "return" | "clarify" | "delegate" | "resubmit" | "cancel" | "move",
  options: {
    readonly comment?: string;
    readonly nodeKey?: string;
    readonly delegateToUserId?: string;
  } = {},
): Promise<ApprovalRequestSummary> {
  return apiRequest<ApprovalRequestSummary>(
    `/approval-requests/${requestId}/actions`,
    { method: "POST", body: JSON.stringify({ action, ...options }) },
    token,
  );
}

export function updateWorkspaceApproval(
  token: string,
  requestId: string,
  payload: PaymentRequestInput,
): Promise<ApprovalRequestSummary> {
  return apiRequest<ApprovalRequestSummary>(
    `/approval-requests/${requestId}`,
    { method: "PATCH", body: JSON.stringify(payload) },
    token,
  );
}

export function deleteWorkspaceApproval(token: string, requestId: string): Promise<void> {
  return apiRequest<void>(`/approval-requests/${requestId}`, { method: "DELETE" }, token);
}

export function deleteWorkspaceApprovalAttachment(token: string, requestId: string, attachmentId: string): Promise<void> {
  return apiRequest<void>(`/approval-requests/${encodeURIComponent(requestId)}/attachments/${encodeURIComponent(attachmentId)}`,
    { method: "DELETE" }, token);
}

export function createWorkspaceProject(
  token: string,
  payload: ProjectInput,
): Promise<WorkspaceProject> {
  return apiRequest<WorkspaceProject>(
    "/projects",
    { method: "POST", body: JSON.stringify(payload) },
    token,
  );
}

export function updateWorkspaceProject(
  token: string,
  projectId: string,
  payload: ProjectInput,
): Promise<WorkspaceProject> {
  return apiRequest<WorkspaceProject>(
    `/projects/${projectId}`,
    { method: "PATCH", body: JSON.stringify(payload) },
    token,
  );
}

export function changeWorkspaceProjectStage(
  token: string,
  projectId: string,
  stage: ProjectStage,
  comment = "",
): Promise<WorkspaceProject> {
  return apiRequest<WorkspaceProject>(
    `/projects/${projectId}/stage`,
    { method: "PATCH", body: JSON.stringify({ stage, comment }) },
    token,
  );
}

export function loadProjectHub(token: string, signal?: AbortSignal, page?: ProjectHubPageOptions): Promise<ProjectHubOverview> {
  const query = page && new URLSearchParams(Object.entries(page)
    .filter(([, value]) => value !== undefined && value !== "")
    .map(([key, value]) => [key, String(value)]));
  return apiRequest<ProjectHubOverview>(query ? `/project-hub/page?${query}` : "/project-hub", { signal }, token);
}

export function loadMailConnection(token: string): Promise<MailConnection> {
  return apiRequest("/mail/connection", {}, token);
}
export function connectMail(token: string): Promise<MailConnect> {
  return apiRequest("/mail/connect", { method: "POST" }, token);
}
export function loadMailConnectStatus(token: string, id: string): Promise<MailConnectStatus> {
  return apiRequest(`/mail/connect/${encodeURIComponent(id)}`, {}, token);
}
export function cancelMailConnect(token: string, id: string): Promise<void> {
  return apiRequest(`/mail/connect/${encodeURIComponent(id)}/cancel`, { method: "POST" }, token);
}
export function disconnectMail(token: string): Promise<{ readonly disconnected: boolean; readonly googleRevoked: boolean }> {
  return apiRequest("/mail/disconnect", { method: "POST" }, token);
}
export function loadMailMessages(token: string, folder: string, query: string, page = "", signal?: AbortSignal): Promise<MailPage> {
  return apiRequest("/mail/messages/search", { signal, method: "POST", body: JSON.stringify({ folder, query, page }) }, token, 120_000);
}
export function loadMailThread(token: string, id: string, signal?: AbortSignal): Promise<MailThread> {
  return apiRequest(`/mail/threads/${encodeURIComponent(id)}`, { signal }, token, 120_000);
}
export function loadMailDrafts(token: string): Promise<readonly MailDraftSummary[]> {
  return apiRequest("/mail/drafts", {}, token);
}
export function loadMailDraft(token: string, id: string): Promise<MailDraft> {
  return apiRequest(`/mail/drafts/${encodeURIComponent(id)}`, {}, token);
}
export function saveMailDraft(token: string, payload: MailDraftWrite): Promise<MailDraft> {
  return apiRequest("/mail/drafts", { method: "POST", body: JSON.stringify(payload) }, token, 90_000);
}
export function sendMailDraft(token: string, id: string, expectedRevision: number, operationId: string): Promise<MailDraft> {
  return apiRequest(`/mail/drafts/${encodeURIComponent(id)}/send`, { method: "POST", body: JSON.stringify({ expectedRevision, operationId }) }, token, 90_000);
}
export function reconcileMailDraft(token: string, id: string): Promise<MailDraft> {
  return apiRequest(`/mail/drafts/${encodeURIComponent(id)}/reconcile`, { method: "POST" }, token, 120_000);
}
export function loadMailSignedFiles(token: string): Promise<readonly MailSignedFile[]> {
  return apiRequest("/mail/signed-files", {}, token);
}
export function attachMailSignedFile(token: string, id: string, fileId: string, expectedRevision: number): Promise<MailDraft> {
  return apiRequest(`/mail/drafts/${encodeURIComponent(id)}/signed-files`, { method: "POST", body: JSON.stringify({ fileId, expectedRevision }) }, token, 120_000);
}
export function attachMailProviderFile(token: string, id: string, messageId: string, attachmentId: string, expectedRevision: number): Promise<MailDraft> {
  return apiRequest(`/mail/drafts/${encodeURIComponent(id)}/provider-files`, { method: "POST", body: JSON.stringify({ messageId, attachmentId, expectedRevision }) }, token, 120_000);
}
export function removeMailFile(token: string, id: string, fileId: string, expectedRevision: number): Promise<MailDraft> {
  return apiRequest(`/mail/drafts/${encodeURIComponent(id)}/files/${encodeURIComponent(fileId)}?expected_revision=${expectedRevision}`, { method: "DELETE" }, token);
}
export function downloadMailFile(token: string, fileId: string, signal?: AbortSignal): Promise<Blob> {
  return apiRequest(`/mail/files/${encodeURIComponent(fileId)}`, { signal }, token, 120_000, response => response.blob());
}
export function downloadMailProviderFile(token: string, messageId: string, fileId: string, signal?: AbortSignal): Promise<Blob> {
  return apiRequest(`/mail/messages/${encodeURIComponent(messageId)}/files/${encodeURIComponent(fileId)}`, { signal }, token, 120_000, response => response.blob());
}
export async function uploadMailFile(token: string, id: string, file: File, expectedRevision: number): Promise<MailDraft> {
  if (file.size > 18 * 1024 * 1024 || !file.size) throw new Error("Размер файла должен быть от 1 байта до 18 МБ");
  const body = new FormData(); body.set("file", file);
  const headers = new Headers({ Authorization: `Bearer ${token}`, Accept: "application/json" });
  if (workspacePlatform.kind === "electron") headers.set("X-Desktop-Version", workspacePlatform.version);
  return boundedRequest(`${getApiBaseUrl()}/api/v1/mail/drafts/${encodeURIComponent(id)}/files?expected_revision=${expectedRevision}`,
    { method: "POST", headers, body }, async response => await response.json() as MailDraft, 120_000);
}
export function createTaskFromMail(token: string, payload: MailTaskExport): Promise<WorkspaceTask> {
  return apiRequest("/mail/tasks", { method: "POST", body: JSON.stringify(payload) }, token, 120_000);
}

export function loadTaskProposalImportContext(token: string): Promise<TaskProposalImportContext> {
  return apiRequest("/task-proposals/import/context", {}, token);
}

export async function previewTaskProposalImport(token: string, file: File): Promise<TaskProposalImportPreview> {
  if (!file.name.toLowerCase().endsWith(".xlsx") || !file.size || file.size > 5 * 1024 * 1024) {
    throw new Error("Выберите XLSX размером до 5 МБ");
  }
  const body = new FormData(); body.set("file", file);
  const headers = new Headers({ Authorization: `Bearer ${token}`, Accept: "application/json" });
  if (workspacePlatform.kind === "electron") headers.set("X-Desktop-Version", workspacePlatform.version);
  return boundedRequest(`${getApiBaseUrl()}/api/v1/task-proposals/import/preview`,
    { method: "POST", headers, body }, async response => await response.json() as TaskProposalImportPreview, 120_000);
}

export function submitTaskProposalImport(token: string, payload: TaskProposalImportWrite): Promise<TaskProposalImportResult> {
  return apiRequest("/task-proposals/import/confirm", { method: "POST", body: JSON.stringify(payload) }, token, 120_000);
}

export function loadTaskProposalImportResult(token: string, batchId: string): Promise<TaskProposalImportResult> {
  return apiRequest(`/task-proposals/import/${encodeURIComponent(batchId)}`, {}, token);
}

export function loadGrants(token: string): Promise<readonly GrantSummary[]> {
  return apiRequest("/grants", {}, token);
}
export function updateGrantRegistry(token: string, id: string, fields: GrantRegistryWrite): Promise<GrantDetail> {
  return apiRequest(`/grants/${id}/registry`, { method: "PUT", body: JSON.stringify(fields) }, token);
}
export function loadGrant(token: string, id: string): Promise<GrantDetail> {
  return apiRequest(`/grants/${id}`, {}, token);
}
export function createGrant(token: string, fields: GrantFields, requestId: string, files: readonly File[] = []): Promise<GrantDetail> {
  if (files.length) {
    validateGrantSourceFiles(files);
    const form = new FormData();
    form.append("payload", JSON.stringify({ ...fields, requestId }));
    for (const file of files) {
      validateWorkspaceAttachmentFile(file);
      form.append("files", file);
    }
    return boundedRequest(`${getApiBaseUrl()}/api/v1/grants/with-files`, {
      method: "POST", headers: { Accept: "application/json", Authorization: `Bearer ${token}` }, body: form,
    }, async (response) => await response.json() as GrantDetail, 120_000);
  }
  return apiRequest("/grants", { method: "POST", body: JSON.stringify({ ...fields, requestId }) }, token);
}
export function editGrant(token: string, id: string, fields: GrantFields, expectedRevision: number): Promise<GrantDetail> {
  return apiRequest(`/grants/${id}`, { method: "PUT", body: JSON.stringify({ ...fields, expectedRevision }) }, token);
}
export function actOnGrant(token: string, id: string, action: GrantAction): Promise<GrantDetail> {
  return apiRequest(`/grants/${id}/actions`, { method: "POST", body: JSON.stringify(action) }, token);
}
export function loadGrantSettings(token: string): Promise<GrantSettings> {
  return apiRequest("/grants/settings", {}, token);
}
export function changeGrantReviewers(token: string, id: string, leaderUserId: string, chairUserId: string, reason: string, expectedRevision: number): Promise<GrantDetail> {
  return apiRequest(`/grants/${id}/reviewers`, { method: "PUT", body: JSON.stringify({ leaderUserId, chairUserId, reason, expectedRevision }) }, token);
}
export function saveGrantSettings(token: string, leaderUserId: string, chairUserId: string, expectedRevision: number): Promise<GrantSettings> {
  return apiRequest("/grants/settings", { method: "PUT", body: JSON.stringify({ leaderUserId, chairUserId, expectedRevision }) }, token);
}

export function loadReferenceDirectory(token: string): Promise<ReferenceDirectory> {
  return apiRequest("/reference", {}, token);
}
export function saveReferenceProfile(token: string, profile: ReferenceProfileFields, expectedRevision: number): Promise<ReferenceProfile> {
  return apiRequest("/reference/profile", { method: "PUT", body: JSON.stringify({ ...profile, expectedRevision }) }, token);
}
export function createReferencePartner(token: string, value: ReferencePartnerFields): Promise<ReferencePartner> {
  return apiRequest("/reference/partners", { method: "POST", body: JSON.stringify(value) }, token);
}
export function saveReferencePartner(token: string, id: string, value: ReferencePartnerFields, expectedRevision: number, archived: boolean): Promise<ReferencePartner> {
  return apiRequest(`/reference/partners/${id}`, { method: "PUT", body: JSON.stringify({ ...value, expectedRevision, archived }) }, token);
}
export function createReferenceExpert(token: string, value: ReferenceExpertFields): Promise<ReferenceExpert> {
  return apiRequest("/reference/experts", { method: "POST", body: JSON.stringify(value) }, token);
}
export function saveReferenceExpert(token: string, id: string, value: ReferenceExpertFields, expectedRevision: number, archived: boolean): Promise<ReferenceExpert> {
  return apiRequest(`/reference/experts/${id}`, { method: "PUT", body: JSON.stringify({ ...value, expectedRevision, archived }) }, token);
}
export function createReferenceTemplate(token: string, value: ReferenceTemplateFields): Promise<ReferenceTemplate> {
  return apiRequest("/reference/templates", { method: "POST", body: JSON.stringify(value) }, token);
}
export function saveReferenceTemplate(token: string, id: string, value: ReferenceTemplateFields, expectedRevision: number, archived: boolean): Promise<ReferenceTemplate> {
  return apiRequest(`/reference/templates/${id}`, { method: "PUT", body: JSON.stringify({ ...value, expectedRevision, archived }) }, token);
}
export function uploadReferenceTemplate(token: string, id: string, expectedRevision: number, file: File): Promise<ReferenceTemplateVersion> {
  checkRemoteUploadSize(file);
  const query = new URLSearchParams({ fileName: file.name, expectedRevision: String(expectedRevision) });
  return boundedRequest(`${getApiBaseUrl()}/api/v1/reference/templates/${id}/file?${query}`, {
    method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": file.type || "application/octet-stream" }, body: file,
  }, async (response) => await response.json() as ReferenceTemplateVersion, 120_000);
}
export function downloadReferenceTemplate(token: string, id: string, versionId?: string): Promise<Blob> {
  const query = versionId ? `?versionId=${encodeURIComponent(versionId)}` : "";
  return boundedRequest(`${getApiBaseUrl()}/api/v1/reference/templates/${id}/file${query}`, {
    headers: { Authorization: `Bearer ${token}` },
  }, async (response) => await response.blob(), 120_000);
}
export function previewReferenceTemplate(token: string, id: string, versionId: string, sheet: number, offset: number, signal?: AbortSignal): Promise<OfficePreviewResult> {
  const query = new URLSearchParams({ versionId, sheet: String(sheet), offset: String(offset) });
  return apiRequest(`/reference/templates/${id}/preview?${query}`, { signal }, token, 120_000, readOfficePreview);
}

export function loadProjectImports(token: string, projectId?: string): Promise<readonly ProjectDocumentImport[]> {
  return apiRequest("/project-imports" + (projectId ? `?projectId=${encodeURIComponent(projectId)}` : ""), {}, token);
}
export function loadProjectBudget(token: string, projectId: string): Promise<ProjectBudgetSummary> {
  return apiRequest(`/project-hub/projects/${projectId}/budget`, {}, token);
}
export function updateProjectBudgetPlan(token: string, projectId: string, plan: ProjectBudgetPlanInput): Promise<ProjectBudgetSummary> {
  return apiRequest(`/project-hub/projects/${projectId}/budget`, { method: "PATCH", body: JSON.stringify(plan) }, token);
}
export function loadOnecReceipts(token: string, search: string): Promise<OnecReceiptPage> {
  return apiRequest(`/project-hub/onec/receipts?${new URLSearchParams({ search })}`, {}, token);
}
export function assignOnecReceipt(token: string, receiptId: string, input: OnecReceiptAssignInput): Promise<OnecReceipt> {
  return apiRequest(`/project-hub/onec/receipts/${receiptId}/project`, { method: "PUT", body: JSON.stringify(input) }, token);
}
export function addProjectBudgetArticle(token: string, projectId: string, article: ProjectBudgetArticleInput): Promise<ProjectBudgetArticle> {
  return apiRequest(`/project-hub/projects/${projectId}/budget/articles`, { method: "POST", body: JSON.stringify(article) }, token);
}
export function createProjectImport(token: string): Promise<ProjectDocumentImport> {
  return apiRequest("/project-imports", { method: "POST" }, token);
}
export function loadProjectImport(token: string, id: string): Promise<ProjectDocumentImport> {
  return apiRequest(`/project-imports/${id}`, {}, token);
}
export function analyzeProjectImport(token: string, draft: ProjectDocumentImport): Promise<ProjectDocumentImport> {
  return apiRequest(`/project-imports/${draft.id}/analyze`, {
    method: "POST", body: JSON.stringify({ expectedRevision: draft.revision, allowExternalProcessing: true }),
  }, token);
}
export function reviewProjectImport(token: string, draft: ProjectDocumentImport, content: ProjectImportContent): Promise<ProjectDocumentImport> {
  return apiRequest(`/project-imports/${draft.id}/review`, {
    method: "PUT", body: JSON.stringify({ expectedRevision: draft.revision, content }),
  }, token);
}
export function publishProjectImport(token: string, id: string, publication: ProjectImportPublication): Promise<ProjectDocumentImport> {
  return apiRequest(`/project-imports/${id}/publish`, { method: "POST", body: JSON.stringify(publication) }, token);
}
export function uploadProjectImportDocument(token: string, draft: ProjectDocumentImport, file: File): Promise<ProjectDocumentImport> {
  checkRemoteUploadSize(file);
  const query = new URLSearchParams({ fileName: file.name, expectedRevision: String(draft.revision) });
  return boundedRequest(`${getApiBaseUrl()}/api/v1/project-imports/${draft.id}/documents?${query}`, {
    method: "PUT", headers: { Accept: "application/json", Authorization: `Bearer ${token}`,
      "Content-Type": file.type || "application/octet-stream" }, body: file,
  }, async (result) => await result.json() as ProjectDocumentImport, 120_000);
}
export function downloadProjectImportDocument(token: string, id: string, documentId: string): Promise<Blob> {
  return boundedRequest(`${getApiBaseUrl()}/api/v1/project-imports/${id}/documents/${documentId}`, {
    headers: { Authorization: `Bearer ${token}` },
  }, (result) => result.blob(), 120_000);
}

export function listSurveyAnalyses(token: string, signal?: AbortSignal): Promise<readonly SurveyAnalysis[]> {
  return apiRequest("/survey-analyses", { signal }, token);
}
export function loadSurveyAnalysis(token: string, id: string): Promise<SurveyAnalysisDetail> {
  return apiRequest(`/survey-analyses/${encodeURIComponent(id)}`, {}, token, 120_000);
}
export function importSurveyAnalysis(token: string, file: File, requestId: string, encoding: string, delimiter: string): Promise<SurveyAnalysisDetail> {
  if (!file.size || file.size > 10 * 1024 * 1024) return Promise.reject(new Error("Файл пуст или превышает 10 МиБ."));
  const query = new URLSearchParams({ requestId, encoding, delimiter });
  return boundedRequest(`${getApiBaseUrl()}/api/v1/survey-analyses?${query}`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/octet-stream", "X-Survey-Filename": encodeURIComponent(file.name) }, body: file,
  }, (result) => result.json() as Promise<SurveyAnalysisDetail>, 120_000);
}
export function saveSurveyAnalysis(token: string, id: string, update: SurveyAnalysisUpdate): Promise<SurveyAnalysis> {
  return apiRequest(`/survey-analyses/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(update) }, token);
}
export function downloadSurveyOriginal(token: string, id: string): Promise<Blob> {
  return boundedRequest(`${getApiBaseUrl()}/api/v1/survey-analyses/${encodeURIComponent(id)}/original`, {
    headers: { Authorization: `Bearer ${token}` },
  }, (result) => result.blob(), 120_000);
}
export function exportSurveyWorkbook(token: string, id: string, payload: SurveyExport): Promise<Blob> {
  return boundedRequest(`${getApiBaseUrl()}/api/v1/survey-analyses/${encodeURIComponent(id)}/export`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(payload),
  }, (result) => result.blob(), 120_000);
}

export function loadPaymentProjectTargets(token: string): Promise<PaymentProjectTargets> {
  return apiRequest<PaymentProjectTargets>("/project-hub/payment-targets", {}, token);
}

export function loadCalendarProjectTargets(token: string): Promise<PaymentProjectTargets> {
  return apiRequest<PaymentProjectTargets>("/project-hub/calendar-targets", {}, token);
}

export function loadProjectHubRequests(token: string, signal?: AbortSignal): Promise<readonly ProjectHubRequest[]> {
  return apiRequest<readonly ProjectHubRequest[]>("/project-hub/requests", { signal }, token);
}

export function loadProjectHubRequestTargets(token: string, signal?: AbortSignal): Promise<ProjectHubOverview> {
  return apiRequest<ProjectHubOverview>("/project-hub/request-targets", { signal }, token);
}

export function saveProjectHubProject(
  token: string, payload: ProjectHubProjectInput | Omit<ProjectHubProjectInput, "budget" | "currency">, projectId?: string,
): Promise<ProjectHubProject> {
  return apiRequest<ProjectHubProject>(
    projectId ? `/project-hub/projects/${projectId}` : "/project-hub/projects",
    { method: projectId ? "PUT" : "POST", body: JSON.stringify(payload) }, token,
  );
}

export function saveProjectHubWorkstream(
  token: string, projectId: string, payload: ProjectHubWorkstreamInput, workstreamId?: string,
): Promise<ProjectHubWorkstream> {
  return apiRequest<ProjectHubWorkstream>(
    workstreamId ? `/project-hub/projects/${projectId}/workstreams/${workstreamId}` : `/project-hub/projects/${projectId}/workstreams`,
    { method: workstreamId ? "PUT" : "POST", body: JSON.stringify(payload) }, token,
  );
}

export function saveProjectHubItem(
  token: string, projectId: string, payload: ProjectHubItemInput, itemId?: string,
): Promise<ProjectHubItem> {
  return apiRequest<ProjectHubItem>(
    itemId ? `/project-hub/projects/${projectId}/items/${itemId}` : `/project-hub/projects/${projectId}/items`,
    { method: itemId ? "PUT" : "POST", body: JSON.stringify(payload) }, token,
  );
}

export function setProjectHubItemStatus(
  token: string, projectId: string, itemId: string, status: ProjectHubItem["status"],
  expectedStatus?: ProjectHubItem["status"], comment = "",
): Promise<ProjectHubItem> {
  return apiRequest<ProjectHubItem>(
    `/project-hub/projects/${projectId}/items/${itemId}/status`,
    { method: "PATCH", body: JSON.stringify({ status, expectedStatus, comment }) }, token,
  );
}

export function commentProjectHubItem(
  token: string, projectId: string, itemId: string, comment: string,
): Promise<ProjectHubItem> {
  return apiRequest<ProjectHubItem>(
    `/project-hub/projects/${projectId}/items/${itemId}/comments`,
    { method: "POST", body: JSON.stringify({ comment }) }, token,
  );
}

export function publishProjectHubEvent(
  token: string, projectId: string, itemId: string,
): Promise<ProjectHubItem> {
  return apiRequest<ProjectHubItem>(
    `/project-hub/projects/${projectId}/items/${itemId}/publish`, { method: "POST" }, token,
  );
}

export function createProjectHubRequest(
  token: string, projectId: string,
  payload: { readonly itemId: string; readonly title: string; readonly purpose: string; readonly amount: number; readonly approvalDueAt: string },
): Promise<ProjectHubRequest> {
  return apiRequest<ProjectHubRequest>(
    `/project-hub/projects/${projectId}/requests`,
    { method: "POST", body: JSON.stringify(payload) }, token,
  );
}

export function createProjectHubRequestDraft(
  token: string, projectId: string,
  payload: { readonly itemId: string; readonly title: string; readonly purpose: string; readonly amount: number; readonly approvalDueAt: string },
): Promise<ProjectHubRequest> {
  return apiRequest<ProjectHubRequest>(
    `/project-hub/projects/${projectId}/requests/drafts`,
    { method: "POST", body: JSON.stringify(payload) }, token,
  );
}

export function submitProjectHubRequestDraft(token: string, requestId: string): Promise<ProjectHubRequest> {
  return apiRequest<ProjectHubRequest>(
    `/project-hub/requests/${requestId}/submit`, { method: "POST" }, token,
  );
}

export function decideProjectHubRequest(
  token: string, requestId: string, action: "approve" | "reject", comment = "",
): Promise<ProjectHubRequest> {
  return apiRequest<ProjectHubRequest>(
    `/project-hub/requests/${requestId}/decision`,
    { method: "POST", body: JSON.stringify({ action, comment }) }, token,
  );
}

export function createWorkspaceTripRequest(
  token: string,
  payload: TripRequestInput,
): Promise<TripRequest> {
  return apiRequest<TripRequest>(
    "/trip-requests",
    { method: "POST", body: JSON.stringify(payload) },
    token,
  );
}

export function updateWorkspaceTripRequest(
  token: string,
  requestId: string,
  payload: TripRequestInput,
): Promise<TripRequest> {
  return apiRequest<TripRequest>(
    `/trip-requests/${requestId}`,
    { method: "PATCH", body: JSON.stringify(payload) },
    token,
  );
}

export function deleteWorkspaceTripRequest(token: string, requestId: string): Promise<void> {
  return apiRequest<void>(`/trip-requests/${encodeURIComponent(requestId)}`, { method: "DELETE" }, token);
}

export function actOnWorkspaceTripRequest(
  token: string,
  requestId: string,
  action: TripAction,
  comment = "",
  targetStage?: TripStage,
  order?: TripOrderInput,
): Promise<TripRequest> {
  return apiRequest<TripRequest>(
    `/trip-requests/${requestId}/actions`,
    { method: "POST", body: JSON.stringify({ action, comment, targetStage, ...order }) },
    token,
  );
}

export function uploadWorkspaceTripBrief(
  token: string, requestId: string, file: File,
): Promise<TripRequest> {
  if (!file.size || file.size > 10 * 1024 * 1024) {
    return Promise.reject(new Error("Билдирги должна быть не больше 10 МиБ."));
  }
  const query = new URLSearchParams({ fileName: file.name });
  return boundedRequest(
    `${getApiBaseUrl()}/api/v1/trip-requests/${encodeURIComponent(requestId)}/brief-attachment?${query}`,
    { method: "PUT", headers: {
      Authorization: `Bearer ${token}`, "Content-Type": file.type || "application/octet-stream",
    }, body: file },
    (response) => response.json() as Promise<TripRequest>, 120_000,
  );
}

export function removeWorkspaceTripBrief(token: string, requestId: string): Promise<TripRequest> {
  return apiRequest<TripRequest>(
    `/trip-requests/${encodeURIComponent(requestId)}/brief-attachment`,
    { method: "DELETE" }, token,
  );
}

export function uploadWorkspaceTripSignature(
  token: string, requestId: string, signature: Blob,
): Promise<TripRequest> {
  if (!signature.size || signature.size > 1024 * 1024) {
    return Promise.reject(new Error("Подпись должна быть не больше 1 МиБ."));
  }
  return boundedRequest(
    `${getApiBaseUrl()}/api/v1/trip-requests/${encodeURIComponent(requestId)}/signature`,
    { method: "PUT", headers: {
      Authorization: `Bearer ${token}`, "Content-Type": "image/png",
    }, body: signature },
    (response) => response.json() as Promise<TripRequest>, 120_000,
  );
}

export function setWorkspaceTripOriginalSignature(
  token: string, requestId: string, confirmed: boolean,
): Promise<TripRequest> {
  return apiRequest<TripRequest>(
    `/trip-requests/${encodeURIComponent(requestId)}/original-signature`,
    { method: "PUT", body: JSON.stringify({ confirmed }) }, token,
  );
}

export function loadWorkspaceTripBriefOfficePreview(
  token: string, requestId: string, sheet = 0, offset = 0, signal?: AbortSignal,
): Promise<OfficePreviewResult> {
  return apiRequest<OfficePreviewResult>(
    `/trip-requests/${encodeURIComponent(requestId)}/brief-attachment/preview?sheet=${sheet}&offset=${offset}&render=true`,
    { signal, headers: { Accept: "application/pdf, application/json" } }, token, 120_000, readOfficePreview,
  );
}

export function loadWorkspaceTripCertificate(
  token: string, requestId: string, signal?: AbortSignal,
): Promise<TripCertificateState> {
  return apiRequest<TripCertificateState>(
    `/trip-requests/${encodeURIComponent(requestId)}/certificate`, { signal }, token,
  );
}

export function saveWorkspaceTripCertificate(
  token: string, requestId: string, payload: TripCertificateState,
): Promise<TripCertificateState> {
  return apiRequest<TripCertificateState>(`/trip-requests/${encodeURIComponent(requestId)}/certificate`,
    { method: "PUT", body: JSON.stringify(payload) }, token);
}

export function downloadWorkspaceTripDocument(
  token: string, requestId: string,
  kind: TripDocumentKind,
  signal?: AbortSignal,
  preview = false,
  revisionId?: string,
): Promise<Blob> {
  const query = new URLSearchParams();
  if (preview) query.set("preview", "true");
  if (revisionId) query.set("revision_id", revisionId);
  return boundedRequest(
    `${getApiBaseUrl()}/api/v1/trip-requests/${encodeURIComponent(requestId)}/documents/${kind}${query.size ? `?${query}` : ""}`,
    { headers: { Authorization: `Bearer ${token}` }, signal },
    (response) => response.blob(), 120_000,
  );
}

export function createWorkspaceAbsence(token: string, payload: AbsenceRequestInput): Promise<AbsenceRequest> {
  return apiRequest<AbsenceRequest>("/absence-requests", { method: "POST", body: JSON.stringify(payload) }, token);
}

export function loadWorkspaceLeaves(token: string, signal?: AbortSignal): Promise<readonly LeaveRequest[]> {
  return apiRequest<readonly LeaveRequest[]>("/leave-requests", { signal }, token);
}

export function loadTeamApprovalInbox(token: string, kind: TeamApprovalInboxKind, signal?: AbortSignal): Promise<TeamApprovalInbox> {
  return apiRequest<TeamApprovalInbox>(`/home/approval-inbox/${kind}`, { signal }, token);
}

export function loadWorkspaceLeaveContext(token: string, signal?: AbortSignal): Promise<LeaveContext> {
  return apiRequest<LeaveContext>("/leave-requests/context", { signal }, token);
}

export function createWorkspaceLeave(token: string, payload: LeaveRequestInput): Promise<LeaveRequest> {
  return apiRequest<LeaveRequest>("/leave-requests", { method: "POST", body: JSON.stringify(payload) }, token);
}

export function reviseWorkspaceLeave(token: string, id: string, payload: LeaveRequestInput): Promise<LeaveRequest> {
  return apiRequest<LeaveRequest>(`/leave-requests/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(payload) }, token);
}

export function reviewWorkspaceLeaveHr(token: string, id: string, payload: LeaveHrDecisionInput): Promise<LeaveRequest> {
  return apiRequest<LeaveRequest>(`/leave-requests/${encodeURIComponent(id)}/hr-review`, { method: "POST", body: JSON.stringify(payload) }, token);
}

export function saveWorkspaceLeaveTenureRules(token: string, rules: readonly LeaveTenureRule[]): Promise<LeaveContext> {
  return apiRequest<LeaveContext>("/leave-requests/tenure-rules", { method: "PUT", body: JSON.stringify({ rules }) }, token);
}

export function previewWorkspaceLeaveHrOrder(token: string, id: string, payload: LeaveHrDecisionInput): Promise<Blob> {
  return boundedRequest(`${getApiBaseUrl()}/api/v1/leave-requests/${encodeURIComponent(id)}/order-preview`,
    { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(payload) },
    (response) => response.blob(), 120_000);
}

export function reviewWorkspaceLeaveDeputy(token: string, id: string, payload: LeaveDeputyDecisionInput): Promise<LeaveRequest> {
  return apiRequest<LeaveRequest>(`/leave-requests/${encodeURIComponent(id)}/deputy-decision`, { method: "POST", body: JSON.stringify(payload) }, token);
}

export function withdrawWorkspaceLeave(token: string, id: string): Promise<LeaveRequest> {
  return apiRequest<LeaveRequest>(`/leave-requests/${encodeURIComponent(id)}/withdraw`, { method: "POST" }, token);
}

export function loadWorkspaceLeaveDocument(token: string, id: string, kind: "application" | "order-preview" | "order", signal?: AbortSignal): Promise<Blob> {
  return boundedRequest(`${getApiBaseUrl()}/api/v1/leave-requests/${encodeURIComponent(id)}/documents/${kind}`,
    { headers: { Authorization: `Bearer ${token}` }, signal }, (response) => response.blob(), 120_000);
}

export function saveWorkspaceLeaveSignature(token: string, signature: Blob): Promise<LeaveContext> {
  return boundedRequest(`${getApiBaseUrl()}/api/v1/leave-requests/signature`,
    { method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "image/png" }, body: signature },
    (response) => response.json() as Promise<LeaveContext>, 120_000);
}

export function updateWorkspaceAbsence(token: string, requestId: string, payload: AbsenceRequestInput): Promise<AbsenceRequest> {
  return apiRequest<AbsenceRequest>(`/absence-requests/${requestId}`, { method: "PATCH", body: JSON.stringify(payload) }, token);
}

export function actOnWorkspaceAbsence(token: string, requestId: string, action: AbsenceAction, comment = ""): Promise<AbsenceRequest> {
  return apiRequest<AbsenceRequest>(`/absence-requests/${requestId}/actions`, { method: "POST", body: JSON.stringify({ action, comment }) }, token);
}

export function validateWorkspaceAttachmentFile(file: File, voice = false): void {
  const isAudioFile = file.type.toLowerCase().startsWith("audio/")
    || /\.(?:mp3|m4a|aac|wav|flac|ogg|oga|opus|webm)$/i.test(file.name);
  const maxBytes = voice ? 4 * 1024 * 1024 : isAudioFile ? 100 * 1024 * 1024 : 25 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error(isAudioFile ? "Аудиофайл должен быть не больше 100 МБ" : "Файл должен быть не больше 25 МБ");
  }
  checkRemoteUploadSize(file);
}

export async function uploadWorkspaceAttachment(
  token: string,
  ownerType: AttachmentOwnerType,
  ownerId: string,
  file: File,
  documentRole: "general" | "primary" | "additional" = "general",
  media?: {
    readonly mediaKind: "voice";
    readonly mediaDurationMs: number;
    readonly mediaCodec: "opus";
  },
  expectedRevision?: number,
): Promise<WorkspaceAttachment> {
  validateWorkspaceAttachmentFile(file, Boolean(media));
  const query = new URLSearchParams({ fileName: file.name, documentRole });
  if (expectedRevision !== undefined) query.set("expectedRevision", String(expectedRevision));
  if (media) {
    query.set("mediaKind", media.mediaKind);
    query.set("mediaDurationMs", String(media.mediaDurationMs));
    query.set("mediaCodec", media.mediaCodec);
  }
  const url = `${getApiBaseUrl()}/api/v1/attachments/${ownerType}/${ownerId}?${query.toString()}`;
  return boundedRequest(url, {
    method: "PUT",
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      "Content-Type": file.type || "application/octet-stream",
    },
    body: file,
  }, async (response) => await response.json() as WorkspaceAttachment, 120_000);
}

export async function downloadWorkspaceAttachment(
  token: string,
  attachmentId: string,
  signal?: AbortSignal,
): Promise<Blob> {
  return boundedRequest(`${getApiBaseUrl()}/api/v1/attachments/${attachmentId}`, {
    headers: { Authorization: `Bearer ${token}` }, signal,
  }, (response) => response.blob(), 120_000);
}

export function loadWorkItemFiles(
  token: string, owner: WorkItemFileOwner, id: string, offset: number,
  fileId?: string, signal?: AbortSignal,
): Promise<WorkItemFilesPage> {
  const query = new URLSearchParams({ offset: String(offset) });
  if (fileId) query.set("fileId", fileId);
  return apiRequest(`/work-item-files/${owner}/${encodeURIComponent(id)}?${query}`, { signal }, token);
}

export function downloadWorkItemFile(
  token: string, owner: WorkItemFileOwner, id: string, fileId: string,
): Promise<Blob> {
  const url = `${getApiBaseUrl()}/api/v1/work-item-files/${owner}/${encodeURIComponent(id)}/${encodeURIComponent(fileId)}`;
  return boundedRequest(url, { headers: { Authorization: `Bearer ${token}` } },
    response => response.blob(), 120_000);
}

export function loadOfficeFilePreview(token: string, id: string, sheet = 0, offset = 0, signal?: AbortSignal): Promise<OfficePreviewResult> {
  return apiRequest<OfficePreviewResult>(`/attachments/${encodeURIComponent(id)}/preview?sheet=${sheet}&offset=${offset}&render=true`, {signal, headers: { Accept: "application/pdf, application/json" }}, token, 120_000, readOfficePreview);
}

export async function uploadProfileAvatar(token: string, file: File): Promise<{ avatarVersion: string }> {
  if (file.size > 15 * 1024 * 1024) throw new Error("Аватар должен быть не больше 15 МБ");
  const extension = file.name.split(".").pop()?.toLowerCase();
  const supportedTypes = ["image/jpeg", "image/png", "image/heic", "image/heif", "image/svg+xml"];
  const supportedExtensions = ["jpg", "jpeg", "png", "heic", "heif", "svg"];
  if (!supportedTypes.includes(file.type.toLowerCase()) && !supportedExtensions.includes(extension ?? "")) {
    throw new Error("Поддерживаются JPG, JPEG, PNG, HEIC и SVG");
  }
  const inferredType = file.type || ({ jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", heic: "image/heic", heif: "image/heif", svg: "image/svg+xml" } as const)[extension as "jpg" | "jpeg" | "png" | "heic" | "heif" | "svg"];
  const headers = new Headers({ "Content-Type": inferredType, Authorization: `Bearer ${token}` });
  if (workspacePlatform.kind === "electron") headers.set("X-Desktop-Version", workspacePlatform.version);
  checkRemoteUploadSize(file);
  return boundedRequest(`${getApiBaseUrl()}/api/v1/profile/avatar`, { method: "PUT", headers, body: file },
    async (response) => await response.json() as { avatarVersion: string }, 120_000);
}

export function loadProfileAvatar(token: string, userId: string, avatarVersion?: string | null): Promise<Blob> {
  const headers = new Headers({ Authorization: `Bearer ${token}` });
  if (workspacePlatform.kind === "electron") headers.set("X-Desktop-Version", workspacePlatform.version);
  const version = avatarVersion ? `?version=${encodeURIComponent(avatarVersion)}` : "";
  return boundedRequest(`${getApiBaseUrl()}/api/v1/profile/avatar/${userId}${version}`, { headers, cache: "no-store" },
    async (response) => await response.blob());
}

export function subscribeToWorkspaceEvents(
  token: string,
  onEvent: () => void,
  onError: (error: unknown) => void = () => undefined,
): () => void {
  const websocketUrl = new URL("/api/v1/events", getApiBaseUrl());
  websocketUrl.protocol = websocketUrl.protocol === "https:" ? "wss:" : "ws:";
  let socket: WebSocket;
  let stopped = false;
  let retry = 1_000;
  let reconnectTimer: number | undefined;
  let eventTimer: number | undefined;
  let heartbeatTimer: number | undefined;
  let responseTimer: number | undefined;
  const clearHeartbeat = () => {
    window.clearInterval(heartbeatTimer);
    window.clearTimeout(responseTimer);
  };
  const scheduleRefresh = () => {
    if (eventTimer !== undefined || stopped) return;
    eventTimer = window.setTimeout(() => {
      eventTimer = undefined;
      try { onEvent(); } catch (error) { onError(error); }
    }, 200);
  };
  const connect = () => {
    if (stopped) return;
    const connection = socket = new WebSocket(websocketUrl.toString());
    // A half-open connection never emits close by itself. Bound both the
    // authentication handshake and subsequent liveness checks.
    responseTimer = window.setTimeout(() => connection.close(), 10_000);
    socket.addEventListener("open", () => {
      if (!stopped && connection === socket) connection.send(JSON.stringify({ type: "authenticate", token }));
    });
    socket.addEventListener("message", (event) => {
      if (stopped || connection !== socket) return;
      try {
        const payload: unknown = JSON.parse(String(event.data));
        if (!payload || typeof payload !== "object" || !("type" in payload)) return;
        if (payload.type === "authenticated") {
          retry = 1_000;
          clearHeartbeat();
          heartbeatTimer = window.setInterval(() => {
            try {
              connection.send(JSON.stringify({ type: "ping" }));
              responseTimer = window.setTimeout(() => connection.close(), 10_000);
            } catch { connection.close(); }
          }, 20_000);
          scheduleRefresh(); // catch changes missed while disconnected
        } else if (payload.type === "pong") window.clearTimeout(responseTimer);
        else scheduleRefresh();
      } catch { onError(new Error("Не удалось прочитать обновление. Данные можно обновить вручную.")); }
    });
    socket.addEventListener("close", (event) => {
      if (stopped || connection !== socket) return;
      clearHeartbeat();
      onError(new Error("Связь с сервером прервана. Переподключаемся; несохранённый ввод остаётся на экране."));
      if ([1008, 4401, 4403].includes(event.code)) return;
      reconnectTimer = window.setTimeout(connect, retry);
      retry = Math.min(retry * 2, 30_000);
    });
  };
  connect();
  return () => {
    stopped = true;
    window.clearTimeout(reconnectTimer);
    window.clearTimeout(eventTimer);
    clearHeartbeat();
    socket?.close();
  };
}

export function attachChairmanMemoOrder(token: string, memo: ChairmanMemo, file: File): Promise<ChairmanMemo> {
  if (!file.name.toLowerCase().endsWith(".pdf") || file.size > 10 * 1024 * 1024) throw new Error("Выберите приказ в PDF до 10 МБ");
  const body = new FormData(); body.set("file", file); body.set("expected_revision", String(memo.revision));
  const headers = new Headers({ Authorization: `Bearer ${token}`, Accept: "application/json" });
  if (workspacePlatform.kind === "electron") headers.set("X-Desktop-Version", workspacePlatform.version);
  return boundedRequest(`${getApiBaseUrl()}/api/v1/chairman-memos/${encodeURIComponent(memo.id)}/order`,
    { method: "POST", headers, body }, response => response.json() as Promise<ChairmanMemo>, 120_000);
}
export const loadMonthlyReports = (token: string, signal?: AbortSignal) =>
  apiRequest<MonthlyOverview>("/monthly-reports", { signal, cache: "no-store" }, token).then(data => {
    if (!data || !Array.isArray(data.cycles) || !Array.isArray(data.reports) || typeof data.today !== "string"
      || typeof data.canReview !== "boolean" || typeof data.dashboardVisible !== "boolean") throw new Error("Сервер вернул неполные данные ежемесячных отчётов. Повторите загрузку.");
    return data;
  });
export const loadMonthlyReportTemplate = (token: string) =>
  apiRequest<Blob>("/monthly-reports/template", {}, token, 30_000, response => response.blob());
export const loadMonthlyReportFile = (token: string, reportId: string, fileId: string) =>
  apiRequest<Blob>(`/monthly-reports/${encodeURIComponent(reportId)}/files/${encodeURIComponent(fileId)}`, {}, token, 60_000, response => response.blob());
export const authorizeMonthlyPayroll = (token: string, month: string, comment: string) =>
  apiRequest<MonthlyCycle>(`/monthly-reports/${encodeURIComponent(month)}/authorize`, { method: "POST", body: JSON.stringify({ comment }) }, token);
export const loadMonthlyCalendar = (token: string, signal?: AbortSignal) =>
  apiRequest<readonly MonthlyCalendarDay[]>("/monthly-reports/calendar/days", { signal }, token);
export const saveMonthlyCalendar = (token: string, payload: MonthlyCalendarDay) =>
  apiRequest<void>("/monthly-reports/calendar/days", { method: "PUT", body: JSON.stringify(payload) }, token);
export const loadAnnualReport = (token: string, signal?: AbortSignal) =>
  apiRequest<AnnualReportOverview>("/monthly-reports/annual", { signal, cache: "no-store" }, token).then(data => {
    if (!data || !Array.isArray(data.members) || typeof data.year !== "number"
      || typeof data.deadline !== "string" || !["upcoming", "open", "closed"].includes(data.status)) {
      throw new Error("Сервер вернул неполные данные годового отчёта. Повторите загрузку.");
    }
    return data;
  });
export const loadAnnualReportTemplate = (token: string) =>
  apiRequest<Blob>("/monthly-reports/annual/template", {}, token, 30_000, response => response.blob());
export const loadAnnualReportFile = (token: string, reportId: string, fileId: string) =>
  apiRequest<Blob>(`/monthly-reports/annual/${encodeURIComponent(reportId)}/files/${encodeURIComponent(fileId)}`, {}, token, 60_000, response => response.blob());

type ReportPayload = { readonly id: string; readonly comment: string };
export const submitMonthlyReport = (token: string, payload: ReportPayload & { readonly month: string }, files: readonly File[]) =>
  submitReport<MonthlyReport>("/monthly-reports/submit", token, payload, files);
export const submitAnnualReport = (token: string, payload: ReportPayload, files: readonly File[]) =>
  submitReport<AnnualReport>("/monthly-reports/annual/submit", token, payload, files);

async function submitReport<T>(path: string, token: string, payload: ReportPayload, files: readonly File[]) {
  const form = new FormData();
  form.append("payload", JSON.stringify(payload));
  for (const file of files) { checkRemoteUploadSize(file); form.append("files", file); }
  const headers = new Headers({ Authorization: `Bearer ${token}` });
  if (workspacePlatform.kind === "electron") headers.set("X-Desktop-Version", workspacePlatform.version);
  return boundedRequest(`${getApiBaseUrl()}/api/v1${path}`, { method: "POST", headers, body: form },
    async response => await response.json() as T, 120_000);
}

export const downloadChairmanMemoOrder = (token: string, id: string, signal?: AbortSignal) =>
  apiRequest<Blob>(`/chairman-memos/${encodeURIComponent(id)}/order`, { signal }, token, 30_000, response => response.blob());
