import { AnimatePresence } from "framer-motion";
import { useInterfaceMessages } from "./useInterfaceLocale";
import { DecisionStatus } from "./TeamDecisionFrame";
import { formatRussianDate, formatRussianDateTime } from "./date-time-format";
import { WindowedArchiveList } from "./WindowedArchiveList";
import { useApprovalArchiveCounts } from "./useApprovalArchiveCounts";
import { loadTripArchive, loadTripRequestDetail, loadTripMapEntries } from "./workspace-api";
import type { ApprovalArchiveCounts, TripMapEntry } from "@yuksalish/contracts";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { WorkspaceSectionHeader } from "./WorkspaceSectionHeader";
import { lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { SpatialBoard, SpatialCard, SpatialLane } from "./SpatialBoard";
import { ProgressiveRecordList } from "./ProgressiveRecordList";
import { useMiddleMousePan } from "./useMiddleMousePan";
import { ProcessWorkflowDesigner } from "./ProcessWorkflowDesigner";
import { DecisionReason } from "./DecisionReason";
import { RecordComposer, RecordSection, RecordSummary } from "./RecordComposer";
import { ChatIconPicker } from "./ChatAvatar";
import type { ChatAvatarIconKey } from "@yuksalish/contracts";
import { currentTripWorkflow, tripBoardColumns, tripColumns, tripDropAction } from "./trip-board";
import type { AssistantActionDraft, TripAction, TripRequest, TripRequestInput, TripStage, WorkflowDefinition, WorkflowPosition, WorkspaceDepartment, WorkspacePerson } from "@yuksalish/contracts";
import type { OfficePreviewResult } from "./file-viewer-kind";
import { Badge, Button, Checkbox, DialogSurface, DialogTitle, Textarea, useRestoreFocusTarget } from "@fluentui/react-components";
import { TaskPersonAvatar as PersonAvatar } from "./TaskPersonAvatar";
import { Input } from "./WorkspaceInput";
import { WorkspaceDialog as Dialog, focusWorkspaceDialog } from "./WorkspaceDialog";
import { workflowStageColor } from "./workflow-stage-colors";
import { Add24Regular, Chat24Regular, Dismiss20Regular, Edit24Regular, Globe24Regular, Search20Regular } from "@fluentui/react-icons";
import { EmployeeProfileLink } from "./EmployeeProfileLink";
import { WorkspaceDateTimePicker } from "./WorkspaceDateTimePicker";
import { EmployeeScopeSwitch } from "./EmployeeScopeSwitch";
import { SlidingSegmented } from "./SlidingSegmented";
import { employeeScope, type EmployeeScope } from "./employee-scope";
import { assistantPeopleIds } from "./assistant-form-handoff";
import type { FileViewerSource } from "./FileViewer";
import { TripDestinationPicker } from "./TripDestinationPicker";
import { editedTripBriefError, tripBriefError, tripBriefPreview } from "./trip-brief-generator";
import { TripBriefEditor } from "./TripBriefEditor";
import { TripHrOrderForm } from "./TripHrOrderForm";
import { tripCyrillic } from "./trip-cyrillic";
import type { TripDocumentKind, TripOrderInput } from "@yuksalish/contracts";
import { TripCertificateEditor } from "./TripCertificateEditor";
import { dialogPresence } from "./workspace-motion";

const ExternalFileViewer = lazy(() => import("./FileViewer").then(module => ({ default: module.ExternalFileViewer })));
const TripWorldMap = lazy(() => import("./TripWorldMap").then(module => ({ default: module.TripWorldMap })));

const actionLabels: Readonly<Record<TripAction, string>> = {
  submit: "Отправить первому заместителю", resubmit: "Отправить повторно", approve: "Согласовать",
  return: "Вернуть на доработку", reject: "Отклонить", move: "Перемещено администратором",
  withdraw: "Отозвать заявку", annul: "Аннулировать приказ",
  complete: "Оформлено",
  update_order_details: "Изменены кадровые реквизиты приказа",
  revise_order: "Запросить переоформление приказа", approve_revision: "Поставить новую резолюцию и передать кадровику",
  complete_revision: "Приказ переоформлен", cancel_revision: "Отменить переоформление",
};
const moveLabels: Readonly<Record<TripAction, string>> = {
  submit: "Передать →", resubmit: "Повторно →", approve: "Согласовать →",
  return: "На доработку", reject: "Отклонить", move: "Переместить",
  withdraw: "Отозвать", annul: "Аннулировать",
  complete: "Оформить приказ",
  update_order_details: "Номер, серия и дата приказа",
  revise_order: "Переоформить приказ", approve_revision: "Передать кадровику",
  complete_revision: "Оформить новую версию", cancel_revision: "Отменить переоформление",
};
const tripDateFormat = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short" });
const dateLabel = (value: string) => {
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? date.toString() : tripDateFormat.format(date);
};
const tripParticipantAvatarLimit = 4;
const tripNonDecisionActions = new Set<TripAction>(["withdraw", "annul", "revise_order", "cancel_revision", "update_order_details"]);
const tripNeedsDecision = (request: TripRequest) => request.allowedActions.some((action) => !tripNonDecisionActions.has(action)
  && (action !== "approve_revision" || Boolean(request.orderRevisionStage)));
const isFinished = (request: TripRequest) => ["approved", "rejected", "annulled"].includes(request.status) && !request.orderRevisionStage;
const needsBriefForSubmission = (request: TripRequest) => {
  if ((request.workflowVersion ?? 1) < 2) return false;
  if (request.briefText?.trim()) return false;
  return !(request.hasEmployeeSignature || (request.briefAttachmentName && request.originalSignatureConfirmed)) ||
    (!request.briefText && !request.briefAttachmentName);
};

interface TripApprovalsViewProps {
  readonly archiveCounts?: ApprovalArchiveCounts | null;
  readonly dialogOnly?: boolean;
  readonly onDialogClose?: () => void;
  readonly token?: string;
  readonly assistantDraft?: AssistantActionDraft;
  readonly focusRequestId?: string;
  readonly requests: readonly TripRequest[];
  readonly people: readonly WorkspacePerson[];
  readonly departments?: readonly WorkspaceDepartment[];
  readonly currentUser: WorkspacePerson;
  readonly onCreate: (payload: TripRequestInput) => Promise<TripRequest | undefined>;
  readonly onUpdate: (request: TripRequest, payload: TripRequestInput) => Promise<TripRequest | undefined>;
  readonly onDelete?: (request: TripRequest) => Promise<void>;
  readonly onAction: (request: TripRequest, action: TripAction, comment?: string, targetStage?: TripStage, order?: TripOrderInput) => Promise<TripRequest | undefined>;
  readonly onLoadBriefOffice?: (requestId: string, sheet: number, offset: number, signal?: AbortSignal) => Promise<OfficePreviewResult>;
  readonly onDownloadDocument?: (requestId: string, kind: TripDocumentKind, signal?: AbortSignal, preview?: boolean, revisionId?: string) => Promise<Blob | undefined>;
  readonly onOpenChat?: (chatId: string) => void;
  readonly renderTripChat?: (request: TripRequest) => ReactNode;
  readonly workflow?: WorkflowDefinition;
  readonly positions?: readonly WorkflowPosition[];
  readonly canManageWorkflow?: boolean;
  readonly onSaveWorkflow?: (workflow: WorkflowDefinition) => Promise<void> | void;
  readonly onPublishWorkflow?: (workflow: WorkflowDefinition) => Promise<WorkflowDefinition | undefined> | WorkflowDefinition | undefined;
}
interface TripFormState {
  chatIconKey?: ChatAvatarIconKey;
  purpose: string; destination: string; startDate: string; endDate: string;
  employeeIds: readonly string[]; briefText: string; expenseSource: string;
  briefFormat: "manual" | "generated" | "edited";
  briefFontSize: number; briefFontWeight: "regular" | "bold";
}
function emptyForm(currentUserId: string): TripFormState {
  const today = new Date().toISOString().slice(0, 10);
  return { purpose: "", destination: "", startDate: today, endDate: today,
    employeeIds: [currentUserId], briefText: "", expenseSource: "", briefFormat: "generated",
    briefFontSize: 11, briefFontWeight: "regular" };
}

const exampleTripFacts = {
  destination: "Samarqand, Oʻzbekiston",
  startDate: "2030-05-12",
  endDate: "2030-05-12",
  purpose: "Hamkor tashkilot vakillari bilan loyiha natijalarini muhokama qilish va keyingi vazifalarni kelishish",
  expenseSource: "loyiha mablagʻlari",
};

export function TripApprovalsView({ token, focusRequestId, archiveCounts, requests, people, departments, currentUser, onCreate, onUpdate, onDelete, onAction, onLoadBriefOffice, onDownloadDocument, onOpenChat, renderTripChat, workflow, positions = [], canManageWorkflow = false, onSaveWorkflow, onPublishWorkflow, assistantDraft, dialogOnly = false, onDialogClose }: TripApprovalsViewProps) {
  const interfaceMessage = useInterfaceMessages();
  const boardPan = useMiddleMousePan<HTMLDivElement>();
  const participantSummaryPrefix = useId();
  const peopleById = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);
  const requestsById = useMemo(() => new Map(requests.map((request) => [request.id, request])), [requests]);
  const restoreFocusTarget = useRestoreFocusTarget();
  const detailSurfaceRef = useRef<HTMLDivElement>(null);
  const detailCloseRef = useRef<HTMLButtonElement>(null);
  const resolutionBriefRef = useRef<HTMLButtonElement>(null);
  const detailFocusFrame = useRef<number | undefined>(undefined);
  useEffect(() => () => {
    if (detailFocusFrame.current !== undefined) window.cancelAnimationFrame(detailFocusFrame.current);
  }, []);
  const [selectedId, setSelectedId] = useState(focusRequestId ?? "");
  const [detailRetry, setDetailRetry] = useState(0);
  const [detailFailureKey, setDetailFailureKey] = useState<string>();
  const detailKey = JSON.stringify([selectedId, token, detailRetry]);
  const [selectedSnapshot, setSelectedSnapshot] = useState<TripRequest>();
  const [archiveMode, setArchiveMode] = useState<"completed" | "cancelled" | "finished">();
  const [archiveRevision, setArchiveRevision] = useState(0);
  const [detailOpen, setDetailOpen] = useState(Boolean(focusRequestId));
  const [pendingDecision, setPendingDecision] = useState<{ id: string; action: "return" | "reject" | "withdraw" | "annul" | "revise_order" | "cancel_revision" }>();
  const [confirmDeleteId, setConfirmDeleteId] = useState("");
  const [formMode, setFormMode] = useState<"create" | "edit" | null>(
    assistantDraft?.kind === "trip" ? "create" : null,
  );
  const [formOpen, setFormOpen] = useState(assistantDraft?.kind === "trip");
  const [form, setForm] = useState<TripFormState>(() =>
    assistantDraft?.kind === "trip" ? {
      purpose: assistantDraft.fields.purpose ?? "",
      destination: assistantDraft.fields.destination ?? "",
      startDate: (assistantDraft.fields.startDate ?? "").slice(0, 10),
      endDate: (assistantDraft.fields.endDate ?? "").slice(0, 10),
      employeeIds: assistantDraft.fields.employees?.trim()
        ? assistantPeopleIds(assistantDraft.fields, "employees", people, currentUser.id) : [currentUser.id],
      briefText: "", expenseSource: "", briefFormat: "generated",
      briefFontSize: 11, briefFontWeight: "regular",
    } : emptyForm(currentUser.id));
  const [employeeListScope, setEmployeeListScope] = useState<EmployeeScope>("central");
  const [view, setView] = useState<"kanban" | "list">("kanban");
  const [mapOpen, setMapOpen] = useState(false);
  const [mapResult, setMapResult] = useState<{ key: string; entries?: readonly TripMapEntry[]; error?: true }>();
  const [mapRetry, setMapRetry] = useState(0);
  const mapRequest = useRef<AbortController | undefined>(undefined);
  const mapKey = JSON.stringify([token, mapRetry]);
  const mapEntries = token ? mapResult?.key === mapKey ? mapResult.entries : undefined : requests;
  const mapError = Boolean(token && mapResult?.key === mapKey && mapResult.error);
  useEffect(() => {
    if (!mapOpen || !token) return;
    const controller = new AbortController();
    mapRequest.current = controller;
    void loadTripMapEntries(token, controller.signal).then(entries => {
      if (!controller.signal.aborted) setMapResult({ key: mapKey, entries });
    }).catch(() => {
      if (!controller.signal.aborted) setMapResult({ key: mapKey, error: true });
    });
    return () => { controller.abort(); if (mapRequest.current === controller) mapRequest.current = undefined; };
  }, [mapOpen, token, mapKey]);
  const closeMap = () => {
    mapRequest.current?.abort();
    mapRequest.current = undefined;
    setMapResult(undefined);
    restoreMapFocus.current = true;
    setMapOpen(false);
  };
  const mapToggleRef = useRef<HTMLButtonElement>(null);
  const restoreMapFocus = useRef(false);
  useLayoutEffect(() => {
    if (!mapOpen && restoreMapFocus.current) {
      restoreMapFocus.current = false;
      mapToggleRef.current?.focus({ preventScroll: true });
    }
  }, [mapOpen]);
  const [section, setSection] = useState<"requests" | "designer">("requests");
  const [filter, setFilter] = useState<"actionable" | "running" | "revision" | "approved" | "all" | "finished">("running");
  const [query, setQuery] = useState("");
  const [employeeQuery, setEmployeeQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [documentPreview, setDocumentPreview] = useState<FileViewerSource & {
    updatedAt: string; kind: TripDocumentKind;
    isResolution: boolean;
  }>();
  const [briefEditorRequest, setBriefEditorRequest] = useState<TripRequest>();
  const [error, setError] = useState("");
  const selected = selectedSnapshot?.id === selectedId ? selectedSnapshot : requestsById.get(selectedId);
  useEffect(() => {
    if (!selectedId || !detailOpen || selected || !token) return;
    const controller = new AbortController();
    void loadTripRequestDetail(token, selectedId, controller.signal).then(request => { if (!controller.signal.aborted) setSelectedSnapshot(request); }).catch(() => {
      if (!controller.signal.aborted) {
        setDetailFailureKey(detailKey);
        setError("Не удалось загрузить карточку поездки.");
      }
    });
    return () => controller.abort();
  }, [selectedId, detailOpen, selected, token, detailKey]);
  const { counts: archiveCount, loading: archiveCountsLoading } = useApprovalArchiveCounts(token, "trips", query, "all", archiveCounts, archiveRevision);
  const canChooseOthers = ["manager", "admin", "superadmin"].includes(currentUser.role);
  const isAdministrator = ["admin", "superadmin"].includes(currentUser.role);
  const workflowTripNodes = workflow?.nodes
    .filter((node) => tripColumns.some((column) => column.key === node.id))
    .sort((left, right) => left.positionX - right.positionX);
  const allTripColumns = workflowTripNodes?.length === tripColumns.length
    ? workflowTripNodes.map((node) => ({
        ...tripColumns.find((column) => column.key === node.id)!,
        label: node.label,
        color: workflowStageColor(
          node.config.stageColor,
          tripColumns.find((column) => column.key === node.id)!.color,
        ),
      }))
    : tripColumns;
  const displayTripColumns = tripBoardColumns(allTripColumns);
  const personName = (id: string) => peopleById.get(id)?.name ?? "Сотрудник";
  const personLink = (id: string, children: ReactNode, className?: string) => <EmployeeProfileLink userId={peopleById.has(id) ? id : undefined} personName={personName(id)} className={className}>{children}</EmployeeProfileLink>;
  const participantSummaryId = (request: TripRequest) => request.employeeIds.length
    ? `${participantSummaryPrefix}-participants-${request.id}`
    : undefined;
  const participantSummary = (request: TripRequest) => {
    const { employeeIds } = request;
    if (employeeIds.length === 0) return null;
    const names = employeeIds.map(personName);
    const label = interfaceMessage("Участники ({0}): {1}", [employeeIds.length, names.join(", ")]);
    const overflow = employeeIds.length - tripParticipantAvatarLimit;
    return <span className="trip-participant-summary" role="img" aria-label={label} title={names.join(", ")}>
      <span id={participantSummaryId(request)} hidden>{label}</span>
      <span className="trip-participant-label">Участники</span>
      <span className="trip-participant-avatars">
        {employeeIds.slice(0, tripParticipantAvatarLimit).map((id) => <span className="trip-participant-avatar" key={id} title={personName(id)}>
          <PersonAvatar person={peopleById.get(id)} size={24} token={token} />
        </span>)}
        {overflow > 0 ? <span className="trip-participant-overflow" title={names.slice(tripParticipantAvatarLimit).join(", ")}>+{overflow}</span> : null}
      </span>
    </span>;
  };
  const { activeRequests, activeCounts, fallbackCounts } = useMemo(() => {
    const activeRequests: TripRequest[] = [];
    const activeCounts = { all: 0, actionable: 0, running: 0, revision: 0, approved: 0 };
    const fallbackCounts = { completed: 0, cancelled: 0 };
    for (const request of requests) {
      if (isFinished(request)) {
        fallbackCounts[request.status === "approved" ? "completed" : "cancelled"]++;
        continue;
      }
      activeRequests.push(request);
      if (request.status === "needs_revision") activeCounts.revision++;
      if (request.status === "approved") activeCounts.approved++;
      if (tripNeedsDecision(request)) activeCounts.actionable++;
    }
    activeCounts.all = activeRequests.length;
    activeCounts.running = activeRequests.length;
    return { activeRequests, activeCounts, fallbackCounts };
  }, [requests]);
  const completedCount = token ? archiveCountsLoading ? "…" : archiveCount?.completed ?? "—" : fallbackCounts.completed;
  const cancelledCount = token ? archiveCountsLoading ? "…" : archiveCount?.cancelled ?? "—" : fallbackCounts.cancelled;
  const filterCounts = {
    ...activeCounts,
    finished: token ? archiveCountsLoading ? "…" : archiveCount ? archiveCount.completed + archiveCount.cancelled : "—"
      : fallbackCounts.completed + fallbackCounts.cancelled,
  };
  const normalizedQuery = query.trim().toLocaleLowerCase("ru-RU");
  const recordsResetKey = JSON.stringify([filter, normalizedQuery]);
  const visibleRequests = useMemo(() => activeRequests.filter((request) => {
    if (filter === "actionable" && !tripNeedsDecision(request)) return false;
    if (filter === "running" && isFinished(request)) return false;
    if (filter === "revision" && request.status !== "needs_revision") return false;
    if (filter === "approved" && request.status !== "approved") return false;
    if (filter === "finished" && !isFinished(request)) return false;
    return !normalizedQuery || [request.number, request.purpose, request.destination, request.stageLabel,
      ...request.employeeIds.map(id => peopleById.get(id)?.name ?? "Сотрудник")]
      .join(" ").toLocaleLowerCase("ru-RU").includes(normalizedQuery);
  }), [activeRequests, filter, normalizedQuery, peopleById]);
  const boardGroups = useMemo(() => {
    const lanes = new Map<TripStage, TripRequest[]>();
    for (const request of visibleRequests) {
      const items = lanes.get(request.stage);
      if (items) items.push(request);
      else lanes.set(request.stage, [request]);
    }
    return lanes;
  }, [visibleRequests]);

  const loadArchivePage = useCallback(async (offset: number, signal: AbortSignal) => {
    if (!archiveMode) return { items: [], offset, total: 0 };
    if (token) return loadTripArchive(token, { status: archiveMode, q: query || undefined, scope: "all", offset }, signal);
    const normalizedQuery = query.trim().toLocaleLowerCase("ru-RU");
    const items = requests.filter(item => isFinished(item) && (archiveMode === "finished" || (archiveMode === "completed" ? item.status === "approved" : item.status !== "approved")) && [item.number, item.purpose, item.destination, item.stageLabel, ...item.employeeIds.map(id => peopleById.get(id)?.name ?? "Сотрудник")].join(" ").toLocaleLowerCase("ru-RU").includes(normalizedQuery));
    return { items: items.slice(offset, offset + 15), offset, total: items.length };
  }, [archiveMode, token, query, requests, peopleById]);

  const openRequest = (id: string, snapshot?: TripRequest) => { setSelectedSnapshot(snapshot); setDocumentPreview(undefined); setFormOpen(false); setFormMode(null); setSelectedId(id); setDetailOpen(true); setPendingDecision(undefined); setConfirmDeleteId(""); setError(""); };
  const closeDetail = () => { if (!busyRef.current) { setDetailOpen(false); setPendingDecision(undefined); setConfirmDeleteId(""); setError(""); } };
  const closeForm = () => { if (!busyRef.current) { setFormOpen(false); setFormMode(null); setError(""); } };
  const create = () => { setDetailOpen(false); setForm(emptyForm(currentUser.id)); setEmployeeQuery(""); setFormMode("create"); setFormOpen(true); setError(""); };

  const save = async () => {
    if (busyRef.current) return;
    if (!form.destination.trim() || !form.startDate || !form.endDate || !form.employeeIds.length) {
      setError("Укажите место, даты и хотя бы одного участника поездки."); return;
    }
    if (form.endDate < form.startDate) { setError("Дата окончания не может быть раньше даты начала."); return; }
    const briefError = form.briefFormat !== "manual" ? tripBriefError(form) : undefined;
    if (briefError) { setError(briefError); return; }
    const editedError = form.briefFormat === "edited" ? editedTripBriefError(form.briefText) : undefined;
    if (editedError) { setError(editedError); return; }
    busyRef.current = true; setBusy(true); setError("");
    try {
      const payload: TripRequestInput = { ...form, purpose: form.purpose.trim(), destination: form.destination.trim(),
        expenseSource: form.expenseSource.trim(), briefText: form.briefFormat === "generated" ? "" : form.briefText.trim() };
      const existing = formMode === "edit" ? selected : undefined;
      const saved = existing ? await onUpdate(existing, payload) : await onCreate(payload);
      if (!saved) { setError("Не удалось сохранить поездку. Проверьте данные и подключение к серверу."); return; }
      setSelectedSnapshot(saved); setSelectedId(saved.id); setArchiveRevision((revision) => revision + 1);
      setFormOpen(false);
      setDetailOpen(true);
      setFormMode(null);
      if (saved.briefText?.trim() && (saved.workflowVersion ?? 1) >= 2) openDocument(saved, "brief-preview");
    } catch { setError("Не удалось сохранить поездку. Попробуйте ещё раз."); }
    finally { busyRef.current = false; setBusy(false); }
  };

  const [certificateEditorId, setCertificateEditorId] = useState<string>();
  const [savedCertificateId, setSavedCertificateId] = useState<string>();
  const loadDocumentPreview = useCallback(async (file: FileViewerSource, signal?: AbortSignal) => {
    const content = documentPreview?.isResolution
      ? await onDownloadDocument?.(file.id, "brief", signal, true)
      : documentPreview?.kind === "certificate"
        ? await onDownloadDocument?.(file.id, "certificate", signal, true)
        : await onDownloadDocument?.(file.id, documentPreview?.kind ?? "attachment", signal);
    if (!content) throw new Error("Не удалось открыть документ поездки");
    return content;
  }, [onDownloadDocument, documentPreview]);
  const loadBriefOffice = useCallback(async (file: FileViewerSource, sheet: number, offset: number, signal?: AbortSignal) => {
    if (!onLoadBriefOffice) throw new Error("Предпросмотр DOCX недоступен");
    const content = await onLoadBriefOffice(file.id, sheet, offset, signal);
    return content;
  }, [onLoadBriefOffice]);
  const openDocument = (request: TripRequest, kind: TripDocumentKind) => {
    const original = kind === "attachment" || (kind === "brief" && request.originalSignatureConfirmed && !request.hasResolution);
    setDocumentPreview({
      id: request.id, kind, updatedAt: request.updatedAt,
      isResolution: kind === "brief" && request.hasResolution === true,
      fileName: original ? request.briefAttachmentName ?? "bildirgi" : kind === "brief" ? "bildirgi.pdf" : kind === "brief-preview" ? "bildirgi-preview.pdf"
        : kind === "revision-brief" ? "bildirgi-revision.pdf"
        : kind === "certificate" ? "Командировочное удостоверение.pdf"
        : kind === "order" ? `prikaz-${request.orderNumber ?? request.number}.pdf` : "prikaz-preview.pdf",
      contentType: original ? request.briefAttachmentType ?? "" : "application/pdf",
      byteSize: original ? request.briefAttachmentSize ?? 0 : 0,
    });
  };
  const downloadDocument = async (
    request: TripRequest, kind: TripDocumentKind, revisionId?: string,
  ) => {
    if (!onDownloadDocument || busyRef.current) return;
    busyRef.current = true; setBusy(true); setError("");
    try {
      const content = revisionId
        ? await onDownloadDocument(request.id, kind, undefined, undefined, revisionId)
        : await onDownloadDocument(request.id, kind);
      if (!content) { setError("Документ не удалось открыть. Повторите попытку."); return; }
      const url = URL.createObjectURL(content);
      const link = document.createElement("a");
      link.href = url;
      link.download = kind === "attachment" ? request.briefAttachmentName ?? "bildirgi"
        : kind === "brief" ? request.originalSignatureConfirmed && !request.hasResolution ? request.briefAttachmentName ?? "bildirgi" : "bildirgi.pdf"
          : kind === "brief-preview" ? "bildirgi-preview.pdf"
          : kind === "revision-brief" ? "bildirgi-revision.pdf"
          : kind === "certificate" ? "Командировочное удостоверение.docx"
          : kind === "archived" ? `document-${revisionId}.pdf`
          : kind === "order" ? `prikaz-${request.orderNumber ?? request.number}.pdf`
            : "prikaz-preview.pdf";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setError("Не удалось скачать документ. Попробуйте ещё раз."); }
    finally { busyRef.current = false; setBusy(false); }
  };

  const commitAction = async (request: TripRequest, action: TripAction, comment?: string, targetStage?: TripStage, order?: TripOrderInput) => {
    if (busyRef.current || (action === "move" ? !isAdministrator || !targetStage : !request.allowedActions.includes(action))) return false;
    busyRef.current = true; setBusy(true); setError("");
    const documentAction = ["complete", "revise_order", "approve_revision", "complete_revision", "cancel_revision", "update_order_details"].includes(action);
    try {
      const updated = (action === "complete" || action === "complete_revision" || action === "update_order_details") ? await onAction(request, action, comment, targetStage, order) : action === "move"
        ? await onAction(request, action, comment, targetStage)
        : await onAction(request, action, comment);
      if (!updated) { setError(documentAction ? "Не удалось сохранить изменения приказа. Проверьте подключение и права." : "Не удалось изменить стадию. Проверьте подключение и актуальные права на заявку."); return false; }
      setSelectedSnapshot(updated);
      setArchiveRevision((revision) => revision + 1);
      return true;
    } catch (error) {
      setError(error instanceof Error && error.message.trim() ? error.message : documentAction
        ? "Не удалось сохранить изменения приказа. Введённые данные сохранены."
        : "Не удалось изменить стадию. Карточка остаётся на прежнем месте.");
      return false;
    }
    finally { busyRef.current = false; setBusy(false); }
  };
  const act = async (request: TripRequest, action: TripAction) => {
    if (busyRef.current || !request.allowedActions.includes(action)) return;
    if (action === "complete" || action === "complete_revision" || action === "update_order_details") { openRequest(request.id, request); return; }
    if (action === "return" || action === "reject" || action === "withdraw" || action === "annul" || action === "revise_order" || action === "cancel_revision") {
      openRequest(request.id, request); setPendingDecision({ id: request.id, action }); return;
    }
    await commitAction(request, action);
  };
  const addMissingResolution = async (request: TripRequest) => {
    if (await commitAction(request, "approve_revision")) {
      window.requestAnimationFrame(() => resolutionBriefRef.current?.focus());
    }
  };
  const deleteRequest = async (request: TripRequest) => {
    if (busyRef.current || !request.canDelete || !onDelete) return;
    busyRef.current = true; setBusy(true); setError("");
    try {
      await onDelete(request);
      setConfirmDeleteId(""); setSelectedSnapshot(undefined); setSelectedId(""); setDetailOpen(false); setArchiveRevision((revision) => revision + 1);
    } catch { setError("Не удалось удалить заявку. Проверьте подключение и её текущий статус."); }
    finally { busyRef.current = false; setBusy(false); }
  };
  const feedback = error ? <WorkspaceNotice tone="error" className="trip-feedback error" role="alert"><span>{error}</span></WorkspaceNotice> : null;

  return (
    <section data-dialog-only={dialogOnly || undefined} className={`workspace-view workspace-queue bp7-view trips-view trip-view workflow-process-view${mapOpen ? " trip-map-mode" : ""}`} aria-label="Согласование поездок">
{dialogOnly && selectedId && !selected ? <DecisionStatus loading={Boolean(token) && detailFailureKey !== detailKey}
  onClose={() => { setDetailOpen(false); setSelectedId(""); onDialogClose?.(); }}
  onRetry={async () => { setError(""); setDetailRetry(value => value + 1); }} /> : null}
{!dialogOnly && <>
      {!mapOpen && <WorkspaceSectionHeader motif="trips" className="bp7-header workflow-hero-header">
        <div><span className="view-kicker">Согласования · Командировки</span><h1>Согласование поездок</h1><p>Перетащите карточку на доступную стадию или откройте её для решения.</p>{canManageWorkflow && workflow ? <SlidingSegmented className="process-view-tabs" role="group" aria-label="Разделы поездок"><button type="button" className={section === "requests" ? "active" : ""} aria-pressed={section === "requests"} onClick={() => setSection("requests")}>Текущие поездки</button><button type="button" className={section === "designer" ? "active" : ""} aria-pressed={section === "designer"} onClick={() => setSection("designer")}>Конструктор маршрутов</button></SlidingSegmented> : null}</div>
        <div className="trip-header-actions">
          <Button ref={mapToggleRef} appearance="secondary" icon={<Globe24Regular />} aria-pressed={mapOpen}
            onClick={() => { setSection("requests"); setMapOpen(true); }}>Интерактивная карта поездок</Button>
          <Button {...restoreFocusTarget} className="ws-section-header-primary" appearance="primary" icon={<Add24Regular />} onClick={create}>Новая командировка</Button>
        </div>
      </WorkspaceSectionHeader>}

      {mapOpen ? mapError ? <WorkspaceNotice tone="error" role="alert"><span>Не удалось загрузить поездки для карты.</span><Button onClick={() => setMapRetry(value => value + 1)}>Повторить</Button><Button onClick={closeMap}>Закрыть карту</Button></WorkspaceNotice> : !mapEntries ? <LoadingSkeleton layout="map" label="Загружаем карту поездок…" /> : <Suspense fallback={<LoadingSkeleton layout="map" label="Загружаем карту поездок…" />}><TripWorldMap requests={mapEntries} people={people} onOpenRequest={openRequest} onClose={closeMap} /></Suspense>
        : section === "designer" && workflow && onSaveWorkflow && onPublishWorkflow ? <><WorkspaceNotice tone="warning" className="trip-document-reminder">Для этапа «Согласование первого заместителя» выберите должность или конкретного сотрудника, затем сохраните и опубликуйте маршрут. Новые отправки закрепляют выбранного согласующего; уже отправленные заявки сохраняют прежнее назначение. Председатель и подпись приказа по-прежнему определяются настройками HR.</WorkspaceNotice><ProcessWorkflowDesigner workflow={currentTripWorkflow(workflow, positions)} processName="Маршрут поездок" accent="trip" people={people} departments={departments} positions={positions} onSave={onSaveWorkflow} onPublish={onPublishWorkflow} /></> : <>
      <div className="trip-commandbar ws2-process-toolbar workspace-queue-toolbar">
        <div className="workspace-queue-controls">
        <SlidingSegmented className="ws2-segmented" role="group" aria-label="Вид поездок">
          <button type="button" className={!archiveMode && view === "kanban" ? "active" : ""} aria-pressed={!archiveMode && view === "kanban"} onClick={() => { setArchiveMode(undefined); setView("kanban"); }}>Канбан</button>
          <button type="button" className={!archiveMode && view === "list" ? "active" : ""} aria-pressed={!archiveMode && view === "list"} onClick={() => { setArchiveMode(undefined); setView("list"); }}>Список</button>
        </SlidingSegmented>
        <SlidingSegmented className="ws2-segmented workspace-queue-filters" role="group" aria-label="Фильтр поездок">
          {([["all", "Все"], ["actionable", "Нужно моё решение"], ["running", "В работе"], ["revision", "На доработке"], ["approved", "Утверждено"], ["finished", "Завершённые"]] as const).map(([key, label]) => <button type="button" key={key} className={(key === "finished" ? archiveMode === "finished" : !archiveMode && filter === key) ? "active" : ""} aria-pressed={key === "finished" ? archiveMode === "finished" : !archiveMode && filter === key} onClick={() => { if (key === "finished") setArchiveMode("finished"); else { setArchiveMode(undefined); setFilter(key); } }}>{label}<span className="approval-filter-count">{filterCounts[key]}</span></button>)}
        </SlidingSegmented>
        <div className="trip-archive-actions" role="group" aria-label="Архив поездок">
          <Button aria-pressed={archiveMode === "completed"} onClick={() => setArchiveMode(archiveMode === "completed" ? undefined : "completed")}>Выполненные <span className="approval-filter-count">{completedCount}</span></Button>
          <Button aria-pressed={archiveMode === "cancelled"} onClick={() => setArchiveMode(archiveMode === "cancelled" ? undefined : "cancelled")}>Отменённые <span className="approval-filter-count">{cancelledCount}</span></Button>
        </div>
        </div>
        <Input contentBefore={<Search20Regular />} className="trip-search" aria-label="Поиск поездок" placeholder="Цель, город, сотрудник или номер" value={query} onChange={(_, data) => setQuery(data.value)} />
      </div>
      {feedback}
      {!archiveMode && visibleRequests.length === 0 ? <WorkspaceNotice tone="info" className="trip-board-help" role="status"><span>{requests.length ? "По выбранным фильтрам поездок нет. Измените поиск или выберите «Все»." : "Поездок пока нет. Создайте первую командировку — она появится в колонке «Запуск»."}</span></WorkspaceNotice> : null}
      {archiveMode ? <WindowedArchiveList<TripRequest>
        ariaLabel="Архив поездок" resetKey={`${archiveMode}:${query}:${archiveRevision}`}
        loadPage={loadArchivePage} getKey={item => item.id}
        renderItem={request => <button className="trip-list-item" onClick={() => openRequest(request.id, request)} type="button"><span><strong>{request.number}</strong><Badge appearance="tint">{request.stageLabel}</Badge></span><b className="trip-list-title" title={request.destination}>{request.destination}</b><small>{request.startDate} — {request.endDate} · {request.statusLabel}</small>{participantSummary(request)}</button>}
      /> : view === "kanban" ? (
        <SpatialBoard canDrop={(id, target) => { const request = requestsById.get(id); const action = request && tripDropAction(request, target as TripStage, isAdministrator); return !busy && !!action && !(request && (action === "submit" || action === "resubmit") && needsBriefForSubmission(request)); }} onMove={async (id, target) => { const request = requestsById.get(id); const targetStage = target as TripStage; const action = request && tripDropAction(request, targetStage, isAdministrator); if (request && action && !((action === "submit" || action === "resubmit") && needsBriefForSubmission(request))) { if (action === "move") await commitAction(request, action, `Перенос на этап «${displayTripColumns.find((column) => column.key === targetStage)?.label ?? targetStage}»`, targetStage); else await act(request, action); } }}>
        <div className="approval-kanban trip-kanban middle-pan-surface" role="region" tabIndex={0} aria-label="Стадии поездок" aria-busy={busy} {...boardPan}>
          {displayTripColumns.filter(column => column.key !== "rejected" && (column.key !== "approved" || activeRequests.some(request => request.stage === "approved"))).map((column) => {
            const columnLabel = column.key === "approved" ? "Переоформление приказа" : column.label;
            const items = boardGroups.get(column.key) ?? [];
            return <SpatialLane id={column.key} key={column.key} data-stage-key={column.key} className="approval-column trip-column"
              style={{ "--approval-stage-color": column.color, "--approval-stage-ink": "#111111" } as CSSProperties}
              aria-label={interfaceMessage("{0}: {1} поездок", [columnLabel, items.length])}>
              <header><strong title={columnLabel}>{columnLabel}</strong><span className="approval-column-count" aria-label={interfaceMessage("{0} поездок", [items.length])}>{items.length}</span></header>
              <div className="approval-column-total" aria-label={interfaceMessage("{0} поездок на этапе «{1}»", [items.length, columnLabel])}><span>Поездок на этапе</span><strong>{items.length}</strong></div>
              <ProgressiveRecordList items={items} boardLane={column.key} resetKey={recordsResetKey}
                className="approval-column-stack" focusSelector=".approval-card-open" tabIndex={0} aria-label={interfaceMessage("Поездки на этапе «{0}»", [columnLabel])}
                empty={<div className="approval-column-empty">Нет поездок</div>}>
                {(request) => {
                  const forward = request.allowedActions.find((action) => action === "submit" || action === "resubmit" || action === "approve" || action === "complete");
                  const movable = !busy && displayTripColumns.some((target) => { const action = tripDropAction(request, target.key, isAdministrator); return action && !((action === "submit" || action === "resubmit") && needsBriefForSubmission(request)); });
                  return <SpatialCard id={request.id} lane={column.key} label={request.destination} disabled={!movable} key={request.id} data-trip-id={request.id} className={`approval-board-card trip-board-card ${movable ? "movable" : ""}`}>
                    <button type="button" className="approval-card-open" aria-label={interfaceMessage("Открыть поездку {0}: {1}", [request.number, request.destination])} aria-describedby={participantSummaryId(request)} onClick={() => openRequest(request.id)}>
                      <span className="approval-card-topline"><span>{request.number}</span>{request.status === "needs_revision" ? <em>Доработка</em> : null}</span>
                      <strong className="trip-list-title" title={request.destination}>{request.destination}</strong>
                      <span className="approval-card-project">{dateLabel(request.startDate)} — {dateLabel(request.endDate)}</span>
                      {personLink(request.requesterUserId, <><PersonAvatar size={24} person={peopleById.get(request.requesterUserId)} token={token} /><span>{personName(request.requesterUserId)}</span></>, "approval-card-owner")}
                      {participantSummary(request)}
                      <span className="approval-card-meta"><span>{request.stageLabel}</span></span>
                    </button>
                    <footer><span>{movable ? "Можно перенести" : request.statusLabel}</span>{request.chatId && onOpenChat ? <Button size="small" className="context-chat-button" appearance="subtle" icon={<Chat24Regular />} aria-label={interfaceMessage("Открыть чат поездки {0}", [request.number])} onClick={() => onOpenChat(request.chatId!)} /> : null}{forward ? <Button size="small" appearance="subtle" disabled={busy || ((forward === "submit" || forward === "resubmit") && needsBriefForSubmission(request))} aria-label={`${forward === "submit" && request.workflowVersion === 3 ? "Отправить первому заместителю" : actionLabels[forward]}: ${request.number}`} onClick={() => void act(request, forward)}>{moveLabels[forward]}</Button> : null}</footer>
                  </SpatialCard>;
                }}
              </ProgressiveRecordList>
            </SpatialLane>;
          })}
        </div>
        </SpatialBoard>
      ) : (
        <ProgressiveRecordList items={visibleRequests} resetKey={recordsResetKey} focusSelector=".trip-list-item" className="trip-list" aria-label="Список поездок">
          {request => <button className="trip-list-item" key={request.id} onClick={() => openRequest(request.id)} type="button">
          <span><strong>{request.number}</strong><Badge appearance="tint">{request.stageLabel}</Badge></span><b className="trip-list-title" title={request.destination}>{request.destination}</b><small>{request.startDate} — {request.endDate} · {request.statusLabel}</small>
          {participantSummary(request)}
          </button>}
        </ProgressiveRecordList>
      )}
      </>}

</>}
      <Dialog open={(detailOpen && Boolean(selected)) || formOpen} onOpenChange={(_, data) => {
        if (!data.open && !busyRef.current) {
          if (formOpen) closeForm();
          else closeDetail();
        }
      }} surfaceMotion={{ ...dialogPresence, onMotionFinish: (_, { direction }) => {
          if (direction === "exit") { onDialogClose?.(); return; }
          if (direction !== "enter" || formMode !== null || !detailOpen) return;
          // Deferred section loading may focus the surface before Tabster registers
          // its controls. Resolve only that fallback, without stealing an input focus.
          detailFocusFrame.current = window.requestAnimationFrame(() => {
            detailFocusFrame.current = undefined;
            focusWorkspaceDialog(detailSurfaceRef.current);
          });
        } }}>
        <DialogSurface ref={detailSurfaceRef} className={`trip-dialog ${formMode !== null ? "record-composer-dialog" : "context-record-dialog"}`} {...(formMode !== null ? { "aria-labelledby": "trip-composer-title" } : {})}>
          {formMode === null && selected ? <div className="context-record-workspace"><article className="trip-detail">
            <header><div><span>{selected.number}</span><DialogTitle>{selected.destination}</DialogTitle><p>{selected.startDate} — {selected.endDate}</p></div><Button ref={detailCloseRef} appearance="subtle" icon={<Dismiss20Regular />} disabled={busy} onClick={closeDetail} aria-label="Закрыть карточку поездки" /></header>
            <Badge className="trip-detail-status" appearance="tint" color={selected.status === "rejected" ? "danger" : selected.status === "approved" ? "success" : "informative"}>{selected.statusLabel}</Badge>
            <div className="trip-detail-stages" aria-label="Маршрут согласования">{displayTripColumns.filter((column) => selected.workflowVersion === 3 || column.key !== "deputy_approval").filter((column) => selected.hrProcessingRequired || (selected.workflowVersion ?? 1) < 2 || column.key !== "hr").filter((column) => column.key !== (selected.stage === "rejected" ? "approved" : "rejected")).map((column) => <span key={column.key} aria-current={selected.stage === column.key ? "step" : undefined} style={{ "--approval-stage-color": column.color } as CSSProperties}>{column.label}</span>)}</div>
            {feedback}
            {selected.allowedActions.includes("update_order_details") ? <details className="trip-document-panel trip-order-registration" open>
              <summary>Редактировать реквизиты приказа</summary>
              <TripHrOrderForm key={`${selected.id}:registration:${selected.orderNumber}:${selected.orderSeries}:${selected.orderIssuedAt}`} request={selected} busy={busy} registrationOnly
                onComplete={fields => commitAction(selected, "update_order_details", undefined, undefined, fields)} />
            </details> : null}
            {pendingDecision?.id === selected.id ? <DecisionReason key={`${selected.id}:${pendingDecision.action}`} title={pendingDecision.action === "revise_order" ? "Причина переоформления приказа" : pendingDecision.action === "cancel_revision" ? "Причина отмены переоформления" : pendingDecision.action === "return" ? "Что нужно исправить?" : pendingDecision.action === "withdraw" ? "Причина отзыва заявки" : pendingDecision.action === "annul" ? "Причина аннулирования приказа" : "Причина отклонения"} onCancel={() => setPendingDecision(undefined)} onConfirm={(reason) => commitAction(selected, pendingDecision.action, reason)} /> : null}
            {selected.purpose ? <div className="trip-purpose"><span>Цель поездки</span><p>{selected.purpose}</p></div> : null}
            <dl className="bp7-facts"><div><dt>Инициатор</dt><dd>{personLink(selected.requesterUserId, <><PersonAvatar person={people.find((person) => person.id === selected.requesterUserId)} token={token} size={28} /><span>{personName(selected.requesterUserId)}</span></>, "trip-person")}</dd></div><div><dt>Период</dt><dd>{selected.startDate} — {selected.endDate}</dd></div></dl>
            <div className="trip-employees"><h3>Сотрудники</h3>{selected.employeeIds.map((id) => <span key={id}>{personLink(id, <><PersonAvatar person={people.find((person) => person.id === id)} token={token} size={28} /><span>{personName(id)}</span></>, "trip-employee-link trip-person")}</span>)}</div>
            {((selected.workflowVersion ?? 1) >= 2 || selected.hrProcessingRequired || selected.status === "approved") ? <section className="trip-document-panel" aria-label="Документы поездки">
              <div className="trip-document-heading"><div><h3>Билдирги и приказ</h3><p>{selected.status === "approved" ? "Действующие документы поездки. Номер, серию и дату приказа меняет кадровик. Для остальных изменений используйте переоформление ниже." : "Проверьте текст и PDF билдирги до отправки первому заместителю."}</p></div>{selected.orderNumber ? <Badge appearance="tint" color="success">{interfaceMessage("Приказ № {0} {1}", [selected.orderNumber, (selected.orderSeries) ?? ""])}</Badge> : null}</div>
              <dl className="trip-document-facts">{selected.expenseSource ? <div><dt>Источник расходов</dt><dd>{selected.expenseSource}</dd></div> : null}<div><dt>Текст билдирги</dt><dd>{selected.briefText || (selected.briefAttachmentName ? "См. приложенный оригинал" : "Не добавлен")}</dd></div></dl>
              <div className="trip-document-files">
                {selected.briefAttachmentName ? <Button type="button" disabled={busy} onClick={() => openDocument(selected, "attachment")}>{interfaceMessage("Открыть прежний оригинал · {0}", [selected.briefAttachmentName])}</Button> : null}
                {selected.stage === "launch" && selected.briefText?.trim() ? <Button type="button" appearance="primary" disabled={busy} onClick={() => openDocument(selected, "brief-preview")}>Предпросмотр билдирги PDF</Button> : null}
                {(selected.hasResolution || selected.hasSignedBrief || selected.hrProcessingRequired && selected.stage !== "launch") ? <Button ref={resolutionBriefRef} type="button" disabled={busy} onClick={() => openDocument(selected, "brief")}>{selected.hasResolution ? "Билдирги с резолюцией председателя" : selected.hrProcessingRequired ? "Открыть билдирги PDF" : selected.originalSignatureConfirmed ? "Открыть прежний подписанный оригинал" : "Открыть билдирги PDF"}</Button> : null}
                {selected.stage === "manager_approval" && !selected.hrProcessingRequired ? <Button type="button" disabled={busy} onClick={() => openDocument(selected, "order-preview")}>Предпросмотр приказа</Button> : null}
                {selected.hasOrderPdf ? <Button type="button" appearance="primary" disabled={busy} onClick={() => openDocument(selected, "order")}>Открыть утверждённый приказ PDF</Button> : null}
                {selected.hasTravelCertificate ? <Button type="button" disabled={busy}
                  onClick={() => openDocument(selected, "certificate")}>Командировочное удостоверение</Button> : null}
                {selected.canEditTravelCertificate && token ? <Button type="button" disabled={busy}
                  onClick={() => { setSavedCertificateId(undefined); setCertificateEditorId(selected.id); }}>
                  Редактировать оборот
                </Button> : null}
              </div>
              {savedCertificateId === selected.id && selected.hasTravelCertificate ?
                <WorkspaceNotice role="status" tone="success">Отметки на обороте сохранены.</WorkspaceNotice> : null}
              {selected.canEdit && needsBriefForSubmission(selected) ? <WorkspaceNotice tone="warning" className="trip-document-reminder">Перед отправкой напишите текст билдирги, сохраните черновик и проверьте PDF. Для старых заявок с прикреплённым оригиналом действуют прежние требования к подписи.</WorkspaceNotice> : null}
              {selected.status === "approved" ? <WorkspaceNotice tone="success" role="status" className="trip-document-approved">{selected.hrProcessingRequired ? "Кадровое оформление завершено. Приказ зарегистрирован; участникам направлены уведомления." : "Приказ зарегистрирован и подписан председателем. Участникам направлены уведомления."}</WorkspaceNotice> : null}
              {selected.status === "approved" && selected.hasOrderPdf && !selected.hasResolution ? <>
                <WorkspaceNotice tone="warning" className="trip-document-reminder">Резолюция председателя ещё не добавлена. Её может подписать председатель; действующий приказ и номер сохранятся.</WorkspaceNotice>
                {!selected.orderRevisionStage && selected.allowedActions.includes("approve_revision") ? <div className="trip-document-files">
                  <Button type="button" appearance="primary" disabled={busy} onClick={() => void addMissingResolution(selected)}>Добавить резолюцию председателя</Button>
                </div> : null}
              </> : null}
              {selected.status === "annulled" ? <WorkspaceNotice tone="warning" role="status" className="trip-document-reminder">Приказ аннулирован. Исходный подписанный документ и история решений сохранены.</WorkspaceNotice> : null}
            </section> : selected.stage === "hr" ? <WorkspaceNotice tone="warning" className="trip-document-reminder">Эта поездка проходит прежний маршрут через кадровую службу.</WorkspaceNotice> : null}
            {selected.hrProcessingRequired && selected.stage === "hr" && !selected.hasResolution ? <WorkspaceNotice tone="warning">Для оформления этой прежней заявки председателю нужно добавить резолюцию.</WorkspaceNotice> : null}
            {selected.status === "approved" ? <section className="trip-document-panel" aria-label="Переоформление приказа">
              <h3>Переоформление приказа</h3>
              <p>Статус поездки и календарь сохраняются. Новую резолюцию ставит председатель, затем кадровик указывает реквизиты новой версии приказа.</p>
              {selected.orderRevisionStage ? <p role="status">{selected.orderRevisionStage === "chair" ? "Ожидается новая резолюция председателя." : interfaceMessage("Приказ ожидает переоформления у кадровика{0}.", [selected.orderRevisionHrUserId ? ` · ${personName(selected.orderRevisionHrUserId)}` : ""])}</p> : null}
              {selected.orderRevisionStage === "hr" ? <Button type="button" disabled={busy} onClick={() => openDocument(selected, "revision-brief")}>Открыть новую резолюцию председателя</Button> : null}
              {selected.allowedActions.includes("complete_revision") ? <TripHrOrderForm key={`${selected.id}:revision`} request={selected} busy={busy} revision
                onComplete={fields => commitAction(selected, "complete_revision", undefined, undefined, fields)} /> : null}
            </section> : null}
            {selected.documentVersions?.length ? <details className="trip-document-panel"><summary>{interfaceMessage("История документов ({0})", [selected.documentVersions?.length])}</summary>
              <div className="trip-document-files">{selected.documentVersions?.map(version => <Button type="button" key={version.id} disabled={busy}
                onClick={() => void downloadDocument(selected, "archived", version.id)}>
                {interfaceMessage("{0} · сохранено {1}", [version.kind === "order" ? interfaceMessage("Приказ № {0} {1}{2}", [version.number, version.series, version.issued ? interfaceMessage(" от {0}", [formatRussianDate(new Date(`${version.issued}T00:00:00`))]) : ""]) : version.kind === "resolution" ? "Резолюция председателя" : "Билдирги", formatRussianDateTime(new Date(version.createdAt))])}
              </Button>)}</div>
            </details> : null}
            {selected.allowedActions.includes("complete") ? <TripHrOrderForm key={selected.id} request={selected} busy={busy}
              onComplete={fields => commitAction(selected, "complete", undefined, undefined, fields)} /> : null}
            <div className="bp7-actions">
              {selected.canEdit ? <Button disabled={busy || Boolean(pendingDecision)} icon={<Edit24Regular />} onClick={() => { setDocumentPreview(undefined); setForm({ purpose: selected.purpose, destination: selected.destination, startDate: selected.startDate, endDate: selected.endDate, employeeIds: selected.employeeIds, briefText: selected.briefText ?? "", expenseSource: selected.expenseSource ?? "", briefFormat: selected.briefFormat ?? "manual", briefFontSize: selected.briefFontSize ?? 11, briefFontWeight: selected.briefFontWeight ?? "regular" }); setEmployeeQuery(""); setError(""); setFormMode("edit"); }}>Изменить</Button> : null}
              {selected.canDelete && onDelete ? <Button disabled={busy || Boolean(pendingDecision)} onClick={() => setConfirmDeleteId(selected.id)}>Удалить заявку</Button> : null}
              {selected.allowedActions.filter(action => action !== "complete" && action !== "complete_revision" && action !== "update_order_details" && (action !== "approve_revision" || Boolean(selected.orderRevisionStage))).map((action) => <Button className={`trip-decision-action action-${action}`} disabled={busy || Boolean(pendingDecision) || ((action === "submit" || action === "resubmit") && needsBriefForSubmission(selected))} appearance={action === "approve" || action === "approve_revision" || action === "submit" || action === "resubmit" ? "primary" : "secondary"} key={action} onClick={() => void act(selected, action)}>{action === "approve" && selected.hrProcessingRequired && selected.stage !== "deputy_approval" ? "Поставить резолюцию и передать кадровику" : action === "approve" && (selected.workflowVersion ?? 1) >= 2 && selected.stage === "manager_approval" ? "Утвердить и выпустить приказ" : action === "approve" && selected.stage === "deputy_approval" ? "Согласовать и передать председателю" : action === "submit" && selected.workflowVersion === 3 ? "Отправить первому заместителю" : action === "submit" && selected.workflowVersion === 2 ? "Отправить председателю" : actionLabels[action]}</Button>)}
              {isAdministrator && !selected.hrProcessingRequired && (selected.workflowVersion ?? 1) === 1 ? displayTripColumns.filter((column) => column.key !== selected.stage).map((column) => <Button data-stage={column.key} disabled={busy || Boolean(pendingDecision)} key={`move:${column.key}`} onClick={() => void commitAction(selected, "move", `Перенос на этап «${column.label}»`, column.key)}>{column.label}</Button>) : null}
            </div>
            {confirmDeleteId === selected.id ? <div className="trip-delete-confirm" role="group" aria-label="Подтверждение удаления заявки"><p>Удалить заявку из рабочего списка? История и документы останутся в архиве системы.</p><Button appearance="primary" disabled={busy} onClick={() => void deleteRequest(selected)}>Да, удалить</Button><Button disabled={busy} onClick={() => setConfirmDeleteId("")}>Отмена</Button></div> : null}
            <div className="bp7-history"><h3>История решений</h3>{[...selected.actions].reverse().map((entry) => <div key={entry.id}><i /><p><strong>{entry.action === "created" ? "Заявка создана" : entry.action === "deleted" ? "Заявка удалена" : actionLabels[entry.action]}</strong><span>{personLink(entry.actorUserId, personName(entry.actorUserId))} · {formatRussianDateTime(new Date(entry.createdAt))}</span>{entry.comment ? <small>{entry.comment}</small> : null}</p></div>)}</div>
          </article>{renderTripChat ? renderTripChat(selected) : <div className="embedded-chat-unavailable">Чат поездки недоступен.</div>}</div> : formMode !== null ? (
          <form className="bp7-modal trip-form record-composer" noValidate aria-busy={busy} onSubmit={(event) => { event.preventDefault(); void save(); }}>
            <RecordComposer title={formMode === "create" ? "Создать заявку на поездку" : "Изменить заявку на поездку"} titleId="trip-composer-title" eyebrow="Согласование поездок" busy={busy} error={error} submitLabel="Сохранить" onClose={closeForm}
              hint="После сохранения откроется PDF билдирги. Проверьте его, при необходимости измените поля заявки, затем отправьте на согласование."
              stages={<div className="record-stages" tabIndex={0} role="region" aria-label="Маршрут согласования">{displayTripColumns.filter((column) => column.key !== "rejected").map((column) => <span key={column.key} aria-current={column.key === (formMode === "edit" ? selected?.stage : "launch") ? "step" : undefined} style={{ "--record-stage-color": column.color } as CSSProperties}>{column.label}</span>)}</div>}
              aside={<>
                <RecordSummary title="Сводка поездки"><div className="record-summary-title">{form.destination.trim() || "Место поездки не указано"}</div>
                  <dl className="record-summary-facts"><div><dt>Даты</dt><dd>{form.startDate || "Не указано"} — {form.endDate || "Не указано"}</dd></div><div><dt>Инициатор</dt><dd>{formMode === "edit" && selected ? personLink(selected.requesterUserId, personName(selected.requesterUserId)) : personLink(currentUser.id, currentUser.name)}</dd></div><div><dt>Участников</dt><dd>{form.employeeIds.length}</dd></div></dl>
                  <ul className="record-summary-people">{form.employeeIds.map((id) => <EmployeeProfileLink as="li" key={id} userId={people.some((person) => person.id === id) ? id : undefined} personName={personName(id)}>{personName(id)}</EmployeeProfileLink>)}</ul>
                </RecordSummary>
                <section className="record-summary-card record-summary-note"><h3>Что произойдёт дальше</h3><p>После сохранения вы увидите PDF билдирги до отправки. Текст можно изменить. Первый заместитель согласует заявку, затем председатель утвердит её или вернёт на уточнение.</p><p>После утверждения приказ получит отдельный номер серии WS и появится во вкладке «Утверждено».</p></section>
              </>}>
              <RecordSection title="Билдирги" description={form.briefFormat === "manual" ? "Ручной текст прежней заявки сохранён. После правок проверьте PDF до отправки." : "Укажите факты поездки. Билдирги составится автоматически; вы можете поправить текст перед сохранением и проверить PDF до отправки."}>
                <details className="trip-brief-example"><summary>Посмотреть пример билдирги</summary>
                  <div className="trip-brief-example-content" role="region" aria-label="Пример билдирги на поездку">
                    <p>Вымышленный пример для ориентира. Он не подставляется в вашу заявку.</p>
                    <dl><div><dt>Место</dt><dd>{exampleTripFacts.destination}</dd></div>
                      <div><dt>Дата</dt><dd>12.05.2030</dd></div>
                      <div><dt>Основание</dt><dd>{exampleTripFacts.purpose}</dd></div>
                      <div><dt>Источник расходов</dt><dd>{exampleTripFacts.expenseSource}</dd></div></dl>
                    <div className="trip-brief-paper"><span className="trip-brief-paper-kicker">YUKSALISH · БИЛДИРГИ</span><p>{tripCyrillic(tripBriefPreview(exampleTripFacts))}</p></div>
                  </div>
                </details>
                <div className="record-field-grid">
                <TripDestinationPicker value={form.destination} onChange={(destination) => setForm((current) => ({ ...current, destination }))} disabled={busy} />
                {form.briefFormat !== "manual" ? <>
                  <label className="record-field-wide">Основание и мероприятие<Textarea aria-label="Основание и мероприятие" resize="vertical" rows={3} required maxLength={600} placeholder="Например: EI va KAS loyihasi doirasida yuridik klinika ishtirokchilari sayyor qabul o'tkazadi" value={form.purpose} onChange={(_, data) => setForm({ ...form, purpose: data.value })} /><small>Опишите проверенные факты на узбекском языке, не более 600 знаков. Кириллица в PDF преобразуется в латиницу.</small></label>
                  <label className="record-field-wide">Источник покрытия расходов<Input aria-label="Источник покрытия расходов" required maxLength={300} placeholder="Например: loyiha mablagʻlari" value={form.expenseSource} onChange={(_, data) => setForm({ ...form, expenseSource: data.value })} /></label>
                </> : <label className="record-field-wide">Текст билдирги<Textarea aria-label="Текст билдирги" resize="vertical" rows={5} required maxLength={6000} value={form.briefText} onChange={(_, data) => setForm({ ...form, briefText: data.value })} /></label>}
              </div></RecordSection>
              {formMode === "create" && <RecordSection title="Иконка чата поездки" description="По умолчанию — самолёт. После создания иконку можно изменить в чате."><ChatIconPicker value={form.chatIconKey ?? "plane"} onChange={(chatIconKey) => setForm({ ...form, chatIconKey })} disabled={busy} /></RecordSection>}
              <RecordSection title="Даты поездки"><div className="record-field-grid">
                <label>Дата начала<WorkspaceDateTimePicker mode="date" ariaLabel="Дата начала" required value={form.startDate} onChange={(value) => setForm({ ...form, startDate: value })} /></label>
                <label>Дата окончания<WorkspaceDateTimePicker mode="date" ariaLabel="Дата окончания" required value={form.endDate} min={form.startDate} onChange={(value) => setForm({ ...form, endDate: value })} /></label>
              </div></RecordSection>
              {form.briefFormat !== "manual" ? <RecordSection title="Предварительный текст" description="Проверьте содержание будущей билдирги. После сохранения откроется официальный PDF с адресатом, участниками и местом для резолюции председателя.">
                <div className="trip-brief-paper" role="region" aria-label="Предварительный текст билдирги">
                  <span className="trip-brief-paper-kicker">YUKSALISH · БИЛДИРГИ</span>
                  {form.briefFormat === "edited"
                    ? <Textarea className="trip-brief-paper-editor" aria-label="Редактируемый текст билдирги" resize="vertical" rows={8} required maxLength={6000} value={form.briefText} onChange={(_, data) => { setForm((current) => ({ ...current, briefText: data.value })); setError(""); }} disabled={busy} />
                    : <p>{tripCyrillic(tripBriefPreview(form))}</p>}
                  <div className="trip-brief-paper-actions"><span className="trip-brief-paper-foot">{form.briefFormat === "edited" ? "Ваш текст · проверьте даты, место и источник расходов после правок полей выше" : "Автоматический черновик · правки сохранятся в PDF"}</span>
                    {form.briefFormat === "edited"
                      ? <Button type="button" disabled={busy} onClick={() => { setForm((current) => ({ ...current, briefFormat: "generated", briefText: "" })); setError(""); }}>Вернуть автотекст</Button>
                      : <Button type="button" disabled={busy || Boolean(tripBriefError(form))} onClick={() => { setForm((current) => ({ ...current, briefFormat: "edited", briefText: tripCyrillic(tripBriefPreview(current)) })); setError(""); }}>Редактировать текст</Button>}
                  </div>
                </div>
              </RecordSection> : null}
              <RecordSection title="Участники поездки" description={canChooseOthers ? "Отметьте сотрудников, которые отправятся в поездку. Поиск не сбрасывает выбор." : "Вы можете создать поездку для себя."}>
                {canChooseOthers && departments ? <EmployeeScopeSwitch value={employeeListScope} onChange={setEmployeeListScope} label="Группа участников поездки" /> : null}
                {canChooseOthers ? <Input aria-label="Найти участника поездки" placeholder="Имя или должность" value={employeeQuery} onChange={(_, data) => setEmployeeQuery(data.value)} /> : null}
                <fieldset className="employee-picker"><legend className="sr-only">Выбор участников</legend>{people.filter((person) => (canChooseOthers || person.id === currentUser.id) && (!canChooseOthers || !departments || employeeScope(person.departmentId, departments) === employeeListScope) && `${person.name} ${person.jobTitle ?? ""}`.toLocaleLowerCase("ru-RU").includes(employeeQuery.trim().toLocaleLowerCase("ru-RU"))).map((person) => <Checkbox checked={form.employeeIds.includes(person.id)} key={person.id} label={<span className="workspace-person-choice"><PersonAvatar person={person} token={token} size={24} /><span>{person.name}{person.jobTitle ? ` · ${person.jobTitle}` : ""}</span></span>} onChange={(_, data) => setForm({ ...form, employeeIds: data.checked ? [...form.employeeIds, person.id] : form.employeeIds.filter((id) => id !== person.id) })} />)}</fieldset>
                {canChooseOthers && !people.some((person) => (!departments || employeeScope(person.departmentId, departments) === employeeListScope) && `${person.name} ${person.jobTitle ?? ""}`.toLocaleLowerCase("ru-RU").includes(employeeQuery.trim().toLocaleLowerCase("ru-RU"))) ? <p role="status">Сотрудники не найдены. Измените поиск или группу.</p> : null}
              </RecordSection>
            </RecordComposer>
          </form>) : null}
        </DialogSurface>
      </Dialog>
      {documentPreview ? <Suspense fallback={<span role="status">Открываем документ…</span>}><ExternalFileViewer key={`${documentPreview.id}:${documentPreview.kind}:${documentPreview.updatedAt}`} attachment={documentPreview} onClose={() => setDocumentPreview(undefined)} onLoad={loadDocumentPreview} onLoadOffice={loadBriefOffice} onDownload={() => { const request = selected?.id === documentPreview.id ? selected : requests.find(item => item.id === documentPreview.id); if (request) return downloadDocument(request, documentPreview.kind); }} downloadLabel={documentPreview.kind === "certificate" ? "Скачать Word"
          : documentPreview.isResolution ? "Скачать оригинал" : undefined} onEdit={documentPreview.kind === "brief-preview" && selected?.id === documentPreview.id && selected.canEdit ? () => { setDocumentPreview(undefined); setBriefEditorRequest(selected); } : undefined} editLabel="Редактировать билдирги" /></Suspense> : null}
      <AnimatePresence>{certificateEditorId && token ? <TripCertificateEditor key={certificateEditorId} token={token}
        requestId={certificateEditorId} onClose={() => setCertificateEditorId(undefined)}
        onSaved={() => { setSavedCertificateId(certificateEditorId); setCertificateEditorId(undefined); }} /> : null}</AnimatePresence>
      <AnimatePresence>{briefEditorRequest && <TripBriefEditor key={briefEditorRequest.id} request={briefEditorRequest} onClose={() => setBriefEditorRequest(undefined)} onSave={onUpdate} onSaved={saved => { setBriefEditorRequest(undefined); setSelectedSnapshot(saved); setSelectedId(saved.id); setArchiveRevision((revision) => revision + 1); openDocument(saved, "brief-preview"); }} />}</AnimatePresence>
    </section>
  );
}
