import { AnimatePresence } from "framer-motion";
import { useInterfaceMessages } from "./useInterfaceLocale";
import { formatRussianDateTime } from "./date-time-format";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { LoadingSkeleton, SkeletonBlock } from "./LoadingSkeleton";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Button, DialogSurface, Input, Textarea } from "@fluentui/react-components";
import { Add24Regular, ArrowClockwise24Regular, Attach20Regular, Board24Regular, Dismiss20Regular } from "@fluentui/react-icons";
import type {
  ApprovalRequestLink, AssistantActionDraft,
  ProjectHubItem, ProjectHubItemInput, ProjectHubOverview, ProjectHubPageOptions, ProjectHubProject,
  ProjectHubProjectInput, ProjectHubRequest, ProjectHubWorkstream, WorkspaceDepartment, WorkspacePerson,
} from "@yuksalish/contracts";
import {
  createProjectHubRequest, createProjectHubRequestDraft, submitProjectHubRequestDraft,
  decideProjectHubRequest, loadProjectHub,
  loadProjectHubRequests, loadProjectHubRequestTargets, publishProjectHubEvent, saveProjectHubItem,
  saveProjectHubProject, saveProjectHubWorkstream, setProjectHubItemStatus,
  uploadWorkspaceAttachment, downloadWorkspaceAttachment, commentProjectHubItem,
} from "./workspace-api";
import { WorkspaceDialog as Dialog } from "./WorkspaceDialog";
import { WorkspaceSelect } from "./WorkspaceSelect";
import { SpatialBoard, SpatialCard, SpatialLane } from "./SpatialBoard";
import { ProgressiveRecordList } from "./ProgressiveRecordList";
import { WorkspaceDateTimePicker } from "./WorkspaceDateTimePicker";
import { WorkspaceFileDropzone } from "./WorkspaceFileDropzone";
import { PersonPicker } from "./PersonPicker";
import { ChatIconPicker } from "./ChatAvatar";
import { ScopedPeopleCheckboxes } from "./ScopedPeopleCheckboxes";
import { approvalColumnTotals } from "./approval-board";
import { assistantPeopleIds, resolveAssistantPerson } from "./assistant-form-handoff";
import { ProjectImportDialog } from "./ProjectImportDialog";
import { WorkItemFilesDialog } from "./WorkItemFilesDialog";
import { ProjectBudgetDialog } from "./ProjectBudgetDialog";
import { ProjectPaymentRouteFields } from "./ProjectPaymentRouteFields";
import { WorkspaceSectionHeader } from "./WorkspaceSectionHeader";
import { ProjectOverview, type ProjectOverviewTarget } from "./ProjectOverview";
import { initialProjectPortfolioState } from "./project-portfolio";
import { ProjectPageNavigation } from "./ProjectPageNavigation";
import "./project-hub-refinement.css";
import "./project-hub-board-layout.css";

type ViewMode = "projects" | "funding";
type FormMode = "project" | "workstream" | "item" | "request" | "status" | null;

interface Props {
  readonly assistantDraft?: AssistantActionDraft;
  readonly mode: ViewMode;
  readonly token: string;
  readonly people: readonly WorkspacePerson[];
  readonly departments?: readonly WorkspaceDepartment[];
  readonly currentUserId: string;
  readonly canCreateProject: boolean;
  readonly canCreateRequest: boolean;
  readonly canViewFunding: boolean;
  readonly paymentRequests?: readonly ApprovalRequestLink[];
  readonly canCreatePaymentRequest?: boolean;
  readonly onOpenPaymentRequest?: (requestId: string) => void;
  readonly onCreatePaymentRequest?: (projectId: string, workstreamId: string) => void;
  readonly focusId?: string;
  readonly onOpenCalendar?: (eventId: string) => void;
  readonly onOpenChat?: (chatId: string) => void;
}

const emptyHub: ProjectHubOverview = { projects: [], workstreams: [], items: [], requests: [] };
const noPaymentRequests: readonly ApprovalRequestLink[] = [];
const itemStatus: Record<ProjectHubItem["status"], string> = {
  planned: "Запланировано", active: "В работе", completed: "Завершено",
  rejected: "Отклонено", cancelled: "Отменено",
};
const requestStatus: Record<ProjectHubRequest["status"], string> = {
  draft: "Черновик", pending: "На согласовании", approved: "Согласовано", rejected: "Отклонено",
};
const moneyFormatter = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
function formatMoney(value: number | bigint, currency: string): string {
  return `${moneyFormatter.format(value)} ${currency}`;
}

function formatDate(value?: string | null): string {
  if (!value) return "Срок не указан";
  return formatRussianDateTime(new Date(value), { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function localDateTime(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Не удалось выполнить действие. Повторите попытку.";
}

function emptyProject(currentUserId: string): ProjectHubProjectInput {
  return { code: "", title: "", description: "", managerUserId: currentUserId, chatIconKey: "project",
    responsibleUserIds: [], approverUserIds: [], startDate: null, endDate: null,
    budget: 0, currency: "UZS", accessStatus: "open", lifecycleStatus: "active" };
}

function emptyItem(workstreamId = ""): ProjectHubItemInput {
  return { workstreamId, kind: "task", title: "", description: "", startsAt: null, dueAt: null,
    budget: 0, assigneeUserIds: [] };
}

export function ProjectHubView({ mode, token, people, departments, currentUserId, canCreateProject,
  canCreateRequest, paymentRequests = noPaymentRequests, canCreatePaymentRequest = false,
  onOpenPaymentRequest, onCreatePaymentRequest, focusId, onOpenCalendar, onOpenChat,
  assistantDraft }: Props) {
  const interfaceMessage = useInterfaceMessages();
  const [hub, setHub] = useState<ProjectHubOverview>(emptyHub);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [overviewState, setOverviewState] = useState(initialProjectPortfolioState);
  const [overviewNow, setOverviewNow] = useState(() => Date.now());
  const overviewButton = useRef<HTMLButtonElement>(null);
  const projectCanvas = useRef<HTMLElement>(null);
  const itemDetail = useRef<HTMLElement>(null);
  const overviewTarget = useRef<ProjectOverviewTarget | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [budgetProject, setBudgetProject] = useState<ProjectHubProject | null>(null);
  const [importArchiveProjectId, setImportArchiveProjectId] = useState<string>();
  const [fileProjectId, setFileProjectId] = useState<string>();
  const [requests, setRequests] = useState<readonly ProjectHubRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadedToken, setLoadedToken] = useState<string>();
  const [asOf, setAsOf] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState(focusId ?? "");
  const [selectedRequestId, setSelectedRequestId] = useState(focusId ?? "");
  const [selectedWorkstreamId, setSelectedWorkstreamId] = useState("");
  const [selectedItemId, setSelectedItemId] = useState("");
  const [fundingProjectId, setFundingProjectId] = useState("");
  const [fundingWorkstreamId, setFundingWorkstreamId] = useState("");
  const [statusTarget, setStatusTarget] = useState<"rejected" | "cancelled">("cancelled");
  const [statusComment, setStatusComment] = useState("");
  const [itemComment, setItemComment] = useState("");
  const [formMode, setFormMode] = useState<FormMode>(
    mode === "projects" && canCreateProject && assistantDraft?.kind === "project" ? "project" : null,
  );
  const [editingProjectId, setEditingProjectId] = useState<string>();
  const [editingItemId, setEditingItemId] = useState<string>();
  const [editingWorkstreamId, setEditingWorkstreamId] = useState<string>();
  const [workstreamForm, setWorkstreamForm] = useState({ title: "", description: "", startDate: "", endDate: "" });
  const [projectForm, setProjectForm] = useState<ProjectHubProjectInput>(() =>
    assistantDraft?.kind === "project" ? {
      ...emptyProject(currentUserId),
      title: assistantDraft.fields.title ?? "",
      code: assistantDraft.fields.code ?? "",
      description: assistantDraft.fields.description ?? "",
      startDate: assistantDraft.fields.startDate || null,
      endDate: assistantDraft.fields.endDate || null,
      managerUserId: assistantDraft.fields.manager?.trim()
        ? resolveAssistantPerson(assistantDraft.fields.manager, people, currentUserId) : currentUserId,
      budget: assistantDraft.fields.budget ? Number(assistantDraft.fields.budget) : 0,
      currency: ["UZS", "USD", "EUR"].includes(assistantDraft.fields.currency ?? "")
        ? assistantDraft.fields.currency as ProjectHubProjectInput["currency"] : "UZS",
      accessStatus: assistantDraft.fields.accessStatus === "closed" ? "closed" : "open",
      responsibleUserIds: assistantPeopleIds(assistantDraft.fields, "responsibles", people, currentUserId),
      approverUserIds: assistantPeopleIds(assistantDraft.fields, "approvers", people, currentUserId),
    } : emptyProject(currentUserId));
  const [itemForm, setItemForm] = useState<ProjectHubItemInput>(emptyItem);
  const [requestForm, setRequestForm] = useState({ itemId: "", title: "", purpose: "", amount: "", approvalDueAt: "" });
  const [requestFiles, setRequestFiles] = useState<readonly File[]>([]);
  const [requestDraftId, setRequestDraftId] = useState("");
  const [uploadedFileCount, setUploadedFileCount] = useState(0);
  const [decisionComment, setDecisionComment] = useState("");
  const [filter, setFilter] = useState("all");
  const [projectOffset, setProjectOffset] = useState(0);
  const [portfolioOffset, setPortfolioOffset] = useState(0);
  const [deadlineOffset, setDeadlineOffset] = useState(0);
  const [projectAnchor, setProjectAnchor] = useState(focusId ?? "");
  const selection = useRef(focusId ?? "");
  const [projectToolsOpen, setProjectToolsOpen] = useState(false);
  const [projectIndexOpen, setProjectIndexOpen] = useState(false);
  const projectIndexId = useId(), projectToolsId = useId();
  const request = useRef<AbortController | null>(null);

  const pageOptions = useMemo<ProjectHubPageOptions>(() => ({
    offset: overviewOpen ? portfolioOffset : projectOffset,
    slice: overviewOpen ? overviewState.slice : filter as "all" | "active" | "completed",
    sort: "updated",
    ...(overviewOpen ? {...overviewState, currency: overviewState.currency as ProjectHubPageOptions["currency"]} : {}),
    deadlineOffset, timezoneOffset: new Date().getTimezoneOffset(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    focusId: overviewOpen ? undefined : projectAnchor || undefined,
    includeDetail: !overviewOpen,
  }), [overviewOpen, portfolioOffset, projectOffset, overviewState, filter, deadlineOffset, projectAnchor]);
  const reload = useCallback(async (propagateError = false, detailId = selection.current) => {
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    setLoading(true); setLoadError("");
    try {
      const [freshHub, freshRequests] = await Promise.all([
        mode === "projects" ? loadProjectHub(token, controller.signal, {...pageOptions, detailId}) : canCreateRequest ? loadProjectHubRequestTargets(token, controller.signal) : Promise.resolve(emptyHub),
        mode === "funding" ? loadProjectHubRequests(token, controller.signal) : Promise.resolve([]),
      ]);
      if (controller.signal.aborted) return;
      setHub(freshHub); setRequests(freshRequests);
      setLoadedToken(`${token}:${mode}`);
      const refreshedAt = freshHub.portfolio ? Date.parse(freshHub.portfolio.asOf) : Date.now();
      setAsOf(refreshedAt); setOverviewNow(refreshedAt);
      if (!overviewOpen) {
        const nextId = freshHub.detailProjectId ?? (freshHub.projects.some(project => project.id === detailId) ? detailId : freshHub.projects[0]?.id || "");
        selection.current = nextId; setSelectedProjectId(nextId);
      }
      setSelectedRequestId((current) => current || freshRequests[0]?.id || "");
      setFundingProjectId((current) => current || freshHub.projects[0]?.id || "");
    } catch (error) { if (!controller.signal.aborted) { setLoadError(errorText(error)); if (propagateError) throw error; } }
    finally { if (!controller.signal.aborted) setLoading(false); }
  }, [token, mode, canCreateRequest, pageOptions, overviewOpen]);

  useEffect(() => {
    const timer = window.setTimeout(() => void reload(), 0);
    return () => { window.clearTimeout(timer); request.current?.abort(); };
  }, [reload]);
  useEffect(() => {
    if (!overviewOpen || mode !== "projects") return;
    const timer = window.setInterval(() => void reload(), 60_000);
    return () => window.clearInterval(timer);
  }, [overviewOpen, mode, reload]);
  useEffect(() => {
    if (overviewOpen || !overviewTarget.current) return;
    const target = overviewTarget.current.itemId ? itemDetail.current : projectCanvas.current;
    if (target) { target.focus(); overviewTarget.current = null; }
  }, [overviewOpen, selectedProjectId, selectedItemId, hub.detailProjectId]);
  useEffect(() => {
    if (!selectedItemId || overviewOpen) return;
    itemDetail.current?.focus({preventScroll: true});
    itemDetail.current?.scrollIntoView?.({block: "nearest"});
  }, [selectedItemId, overviewOpen, hub.detailProjectId]);
  const openFromOverview = (target: ProjectOverviewTarget) => {
    setFilter("all"); setProjectAnchor(target.projectId); selection.current = target.projectId; setSelectedProjectId(target.projectId);
    setSelectedWorkstreamId(target.workstreamId ?? ""); setSelectedItemId(target.itemId ?? "");
    setProjectToolsOpen(false); setProjectIndexOpen(false); setOverviewOpen(false);
    overviewTarget.current = target;
  };
  const { selectedProject, selectedRequest, projectWorkstreams, selectedWorkstream, workstreamItems,
    selectedItem, fundingWorkstreams, fundingItems, requestProject, linkedPaymentRequests,
    workstreamPaymentRequests, workstreamItemsByStatus, workstreamPaymentCounts, visibleProjects, itemsByWorkstream, overview } = useMemo(() => {
    const visibleProjects = hub.projects.filter(project => filter === "all" || project.lifecycleStatus === filter);
    const selectedProject = visibleProjects.find(project => project.id === selectedProjectId) ?? visibleProjects[0];
    const selectedRequest = requests.find(item => item.id === selectedRequestId);
    const projectItems = hub.items.filter(item => item.projectId === selectedProject?.id);
    const projectWorkstreams = hub.workstreams.filter(item => item.projectId === selectedProject?.id);
    const itemsByWorkstream = new Map<string, ProjectHubItem[]>();
    const overview = { overdue: 0, upcoming: 0, planned: 0, plannedBudget: 0n, completed: 0, rejected: 0 };
    for (const item of projectItems) {
      const group = itemsByWorkstream.get(item.workstreamId);
      if (group) group.push(item); else itemsByWorkstream.set(item.workstreamId, [item]);
      if (item.status === "completed") overview.completed++;
      if (item.status === "rejected") overview.rejected++;
      if (item.status !== "active" && item.status !== "planned") continue;
      overview.planned++; overview.plannedBudget += BigInt(item.budget);
      const due = item.dueAt ? Date.parse(item.dueAt) : NaN;
      if (due < asOf) overview.overdue++;
      if (due >= asOf && due <= asOf + 20 * 86_400_000) overview.upcoming++;
    }
    const workstreamItems = itemsByWorkstream.get(selectedWorkstreamId) ?? [];
    const linkedPaymentRequests = paymentRequests.filter(item => item.details.projectId === selectedProject?.id);
    const workstreamPaymentRequests = linkedPaymentRequests.filter(item => item.details.workstreamId === selectedWorkstreamId);
    const workstreamItemsByStatus = new Map<ProjectHubItem["status"], ProjectHubItem[]>();
    for (const item of workstreamItems) {
      const group = workstreamItemsByStatus.get(item.status);
      if (group) group.push(item); else workstreamItemsByStatus.set(item.status, [item]);
    }
    const workstreamPaymentCounts = new Map<string, number>();
    for (const request of workstreamPaymentRequests) {
      const itemId = request.details.projectItemId;
      if (typeof itemId === "string") workstreamPaymentCounts.set(itemId, (workstreamPaymentCounts.get(itemId) ?? 0) + 1);
    }
    return { selectedProject, selectedRequest, projectWorkstreams, itemsByWorkstream, overview, workstreamItems, workstreamItemsByStatus, workstreamPaymentCounts,
      selectedWorkstream: projectWorkstreams.find(item => item.id === selectedWorkstreamId),
      selectedItem: workstreamItems.find(item => item.id === selectedItemId),
      fundingWorkstreams: hub.workstreams.filter(item => item.projectId === fundingProjectId),
      fundingItems: hub.items.filter(item => item.workstreamId === fundingWorkstreamId),
      requestProject: mode === "funding" ? hub.projects.find(item => item.id === fundingProjectId) : selectedProject,
      linkedPaymentRequests, workstreamPaymentRequests, visibleProjects };
  }, [hub, requests, selectedProjectId, selectedRequestId, selectedWorkstreamId, selectedItemId, fundingProjectId, fundingWorkstreamId, paymentRequests, filter, asOf, mode]);
  const namesById = useMemo(() => new Map(people.map(person => [person.id, person.name])), [people]);
  const personName = (id: string) => namesById.get(id) ?? "Сотрудник";

  const mutate = async (operation: () => Promise<unknown>, closeForm = false) => {
    if (busy) return;
    setBusy(true); setActionError("");
    try { await operation(); if (closeForm) setFormMode(null); await reload(); }
    catch (error) { setActionError(errorText(error)); }
    finally { setBusy(false); }
  };

  const saveProject = async () => {
    if (!editingProjectId) {
      const created = await saveProjectHubProject(token, projectForm, editingProjectId);
      selection.current = created.id; setProjectAnchor(created.id);
      return created;
    }
    const details = { ...projectForm, budget: undefined, currency: undefined };
    return saveProjectHubProject(token, details, editingProjectId);
  };

  const startProject = (project?: ProjectHubProject) => {
    setEditingProjectId(project?.id);
    setProjectForm(project ? { code: project.code, title: project.title, description: project.description,
      managerUserId: project.managerUserId, responsibleUserIds: project.responsibleUserIds,
      approverUserIds: project.approverUserIds, startDate: project.startDate ?? null,
      paymentApproverUserIds: project.paymentApproverUserIds,
      endDate: project.endDate ?? null, budget: project.budget, currency: project.currency,
      accessStatus: project.accessStatus, lifecycleStatus: project.lifecycleStatus } : emptyProject(currentUserId));
    setActionError(""); setFormMode("project");
  };
  const startWorkstream = (workstream?: ProjectHubWorkstream) => {
    setEditingWorkstreamId(workstream?.id);
    setWorkstreamForm({ title: workstream?.title ?? "", description: workstream?.description ?? "",
      startDate: workstream?.startDate ?? "", endDate: workstream?.endDate ?? "" });
    setActionError(""); setFormMode("workstream");
  };
  const startItem = (item?: ProjectHubItem, workstreamId?: string) => {
    setEditingItemId(item?.id);
    setItemForm(item ? { workstreamId: item.workstreamId, kind: item.kind, title: item.title, description: item.description,
      startsAt: item.startsAt ?? null, dueAt: item.dueAt ?? null, budget: item.budget,
      assigneeUserIds: item.assigneeUserIds } : emptyItem(workstreamId));
    setActionError(""); setFormMode("item");
  };
  const sendRequest = async () => {
    const amount = Number(requestForm.amount);
    if (!requestProject || !requestForm.itemId) {
      setActionError("Выберите проект, направление и работу."); return;
    }
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      setActionError("Введите положительную целую сумму."); return;
    }
    const payload = { itemId: requestForm.itemId, title: requestForm.title,
      purpose: requestForm.purpose, amount,
      approvalDueAt: new Date(requestForm.approvalDueAt).toISOString() };
    await mutate(async () => {
      if (!requestFiles.length && !requestDraftId) {
        const created = await createProjectHubRequest(token, requestProject.id, payload);
        setSelectedRequestId(created.id);
        return;
      }
      let draftId = requestDraftId;
      if (!draftId) {
        const draft = await createProjectHubRequestDraft(token, requestProject.id, payload);
        draftId = draft.id;
        setRequestDraftId(draftId);
      }
      for (let index = uploadedFileCount; index < requestFiles.length; index += 1) {
        await uploadWorkspaceAttachment(token, "project_funding_request", draftId, requestFiles[index]!);
        setUploadedFileCount(index + 1);
      }
      const submitted = await submitProjectHubRequestDraft(token, draftId);
      setSelectedRequestId(submitted.id);
    }, true);
  };
  const startStatus = (item: ProjectHubItem, status: "rejected" | "cancelled") => {
    setSelectedItemId(item.id); setStatusTarget(status); setStatusComment("");
    setActionError(""); setFormMode("status");
  };
  const moveItem = async (itemId: string, status: string) => {
    const item = workstreamItems.find((candidate) => candidate.id === itemId);
    if (!item || !selectedProject) throw new Error("Работа не найдена. Обновите проект.");
    setActionError("");
    try {
      await setProjectHubItemStatus(token, selectedProject.id, item.id,
        status as ProjectHubItem["status"], item.status);
      await reload(true);
    } catch (error) { setActionError(errorText(error)); throw error; }
  };
  const addApprover = (userId: string) => {
    if (!userId || projectForm.approverUserIds.includes(userId)) return;
    setProjectForm({ ...projectForm, approverUserIds: [...projectForm.approverUserIds, userId] });
  };
  const moveApprover = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= projectForm.approverUserIds.length) return;
    const next = [...projectForm.approverUserIds];
    [next[index], next[target]] = [next[target]!, next[index]!];
    setProjectForm({ ...projectForm, approverUserIds: next });
  };
  const downloadFile = async (attachmentId: string, fileName: string) => {
    setActionError("");
    try {
      const blob = await downloadWorkspaceAttachment(token, attachmentId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = fileName; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) { setActionError(errorText(error)); }
  };

  const initialLoading = loading && loadedToken !== `${token}:${mode}`;
  const projectPage = hub.pagination ?? {offset: projectOffset, limit: 15, total: visibleProjects.length, hasMore: projectOffset + 15 < visibleProjects.length};
  const pageProjects = hub.pagination ? visibleProjects : visibleProjects.slice(projectOffset, projectOffset + 15);
  const projectCount = hub.portfolio?.counts.all ?? hub.projects.length;
  if (loadError && !hub.projects.length && !requests.length) return <section className="workspace-view workspace-queue project-hub-view"><h1>{mode === "projects" ? "Проекты" : "Проектные заявки"}</h1><WorkspaceNotice tone="error" role="alert">{loadError}</WorkspaceNotice><Button className="project-hub-retry" onClick={() => void reload()}>Повторить</Button></section>;

  return <section className={`project-hub-view project-hub-refined workspace-view workspace-queue is-${mode}`} aria-label={mode === "projects" ? "Проекты" : "Проектные заявки"}>
    <WorkspaceSectionHeader motif="tasks" className="project-hub-header">
      <div><h1>{mode === "projects" ? "Проекты" : "Проектные заявки"}</h1>
        <p>{mode === "projects" ? "Планируйте работу, бюджет и решения в одной карточке проекта." : "Отдельный маршрут денежных решений по проектам."}</p></div>
      <div className="project-hub-header-side"><div className="project-hub-hero-summary" aria-label={initialLoading ? "Загрузка количества" : mode === "projects" ? interfaceMessage("Всего проектов: {0}", [projectCount]) : interfaceMessage("Всего проектных заявок: {0}", [requests.length])}><strong>{initialLoading ? <SkeletonBlock width="48px" height="30px" /> : mode === "projects" ? projectCount : requests.length}</strong><span>{mode === "projects" ? "проектов" : "заявок"}</span></div><div className="project-hub-header-actions"><Button className="project-hub-refresh-action" aria-label="Обновить" icon={<ArrowClockwise24Regular />} onClick={() => void reload()} disabled={loading}><span className="project-hub-refresh-label">Обновить</span></Button>
        {mode === "projects" && <Button ref={overviewButton} icon={<Board24Regular />} aria-label="Обзор проектов" aria-pressed={overviewOpen} disabled={initialLoading} onClick={() => { if (overviewOpen) setProjectAnchor(selection.current); setOverviewNow(Date.now()); setOverviewOpen(open => !open); }}><span className="project-hub-action-full">Обзор проектов</span><span className="project-hub-action-short">Обзор</span></Button>}
        {mode === "projects" && canCreateProject && !initialLoading && hub.canCreate !== false ? <Button className="project-hub-primary-action" aria-label="Новый проект" appearance="primary" icon={<Add24Regular />} onClick={() => startProject()}><span className="project-hub-action-full">Новый проект</span><span className="project-hub-action-short">Новый</span></Button> : null}
        {mode === "funding" && canCreateRequest ? <Button className="project-hub-primary-action" appearance="primary" icon={<Add24Regular />} onClick={() => { setFundingProjectId((id) => id || hub.projects[0]?.id || ""); setFundingWorkstreamId(""); setRequestForm({ itemId: "", title: "", purpose: "", amount: "", approvalDueAt: "" }); setRequestFiles([]); setRequestDraftId(""); setUploadedFileCount(0); setActionError(""); setFormMode("request"); }}>Новая проектная заявка</Button> : null}</div></div>
    </WorkspaceSectionHeader>
    {loadError ? <WorkspaceNotice tone="error" className="project-hub-error" role="alert">{loadError}</WorkspaceNotice> : null}
    {mode === "projects" && overviewOpen ? (initialLoading ? <LoadingSkeleton layout="custom" label="Загружаем обзор проектов…"><SkeletonBlock height="180px" /></LoadingSkeleton> : <ProjectOverview hub={hub} people={people} token={token} now={overviewNow} asOf={asOf} refreshing={loading}
      state={overviewState} onChange={state => { setOverviewState(state); setPortfolioOffset(0); setDeadlineOffset(0); }} onOpen={openFromOverview}
      onPage={setPortfolioOffset} onDeadlinePage={setDeadlineOffset}
      onBack={() => { setProjectAnchor(selection.current); setOverviewOpen(false); window.requestAnimationFrame(() => overviewButton.current?.focus()); }}
      onBudget={projectId => { setFilter("all"); selection.current = projectId; setSelectedProjectId(projectId); setSelectedWorkstreamId(""); setSelectedItemId(""); setBudgetProject(hub.projects.find(project => project.id === projectId) ?? null); }} />)
    : mode === "projects" ? <div className="project-hub-layout">
      <aside className="project-hub-index" aria-label="Список новых проектов">
        <Button className="project-hub-index-toggle" aria-expanded={projectIndexOpen} aria-controls={projectIndexId} onClick={() => setProjectIndexOpen(open => !open)}>{interfaceMessage("Список проектов · {0}", [projectPage.total])}</Button>
        <div id={projectIndexId} className="project-hub-index-body" data-open={projectIndexOpen}>
        <div className="project-hub-index-top"><div><strong>Ваши проекты</strong><small>{initialLoading ? <SkeletonBlock width="120px" height="12px" /> : interfaceMessage("{0} в выбранном срезе", [projectPage.total])}</small></div><WorkspaceSelect aria-label="Фильтр проектов" value={filter} onChange={(event) => { setFilter(event.target.value); setProjectOffset(0); setProjectAnchor(""); setSelectedWorkstreamId(""); setSelectedItemId(""); setProjectToolsOpen(false); }}><option value="active">Активные</option><option value="completed">Завершённые</option><option value="all">Все</option></WorkspaceSelect></div>
        {canCreateProject && hub.canCreate !== false && !initialLoading && hub.canImportDocuments !== false ? <Button className="project-hub-import-action" onClick={() => { setImportArchiveProjectId(undefined); setImportOpen(true); }}>Из документов с ИИ</Button> : null}
        <ProgressiveRecordList items={pageProjects} resetKey={JSON.stringify([filter, mode, projectPage.offset])} focusSelector=".project-hub-project" className="project-hub-index-list" aria-label="Доступные проекты" empty={initialLoading ? <LoadingSkeleton layout="custom" label="Загружаем проекты…">{Array.from({ length: 4 }, (_, index) => <div className="project-hub-project ws-skeleton-copy" key={index}><SkeletonBlock width="50%" height="12px" /><SkeletonBlock width="85%" height="20px" /><SkeletonBlock width="65%" height="12px" /><SkeletonBlock width="90%" /></div>)}</LoadingSkeleton> : <p className="project-hub-empty">Пока нет проектов с таким статусом.</p>}>{(project) => <button type="button" key={project.id} className={`project-hub-project ${project.id === selectedProject?.id ? "selected" : ""}`} aria-current={project.id === selectedProject?.id ? "true" : undefined} onClick={() => { selection.current = project.id; setSelectedProjectId(project.id); setSelectedWorkstreamId(""); setSelectedItemId(""); setProjectToolsOpen(false); setProjectIndexOpen(false); void reload(false, project.id); }}>
          <span>{project.code} · {project.accessStatus === "closed" ? "Закрытый" : "Открытый"}</span><strong title={project.title}>{project.title}</strong><small>{personName(project.managerUserId)}</small>
          <span className="project-hub-mini-budget">{interfaceMessage("{0} согласовано из {1}", [formatMoney(project.approvedAmount, project.currency), formatMoney(project.budget, project.currency)])}</span>
        </button>}
        </ProgressiveRecordList>
        <ProjectPageNavigation page={projectPage} busy={loading} label="Список проектов" onChange={offset => { setProjectOffset(offset); setProjectAnchor(""); setSelectedWorkstreamId(""); setSelectedItemId(""); }} />
        </div>
      </aside>
      <main ref={projectCanvas} tabIndex={-1} className={`project-hub-canvas${selectedProject || initialLoading ? "" : " is-empty"}`}>
        {initialLoading ? <LoadingSkeleton layout="custom" label="Загружаем проектное пространство…">
          <div className="project-hub-title"><div className="ws-skeleton-copy"><SkeletonBlock width="120px" height="12px" /><SkeletonBlock width="70%" height="30px" /><SkeletonBlock width="85%" /></div></div>
          <div className="project-hub-metrics">{Array.from({ length: 4 }, (_, index) => <div className="ws-skeleton-copy" key={index}><SkeletonBlock width="65%" /><SkeletonBlock width="55%" height="24px" /><SkeletonBlock width="80%" height="12px" /></div>)}</div>
          <div className="project-hub-context"><SkeletonBlock width="75%" height="20px" /></div>
          <section className="project-hub-work"><div className="project-hub-section-head"><SkeletonBlock width="40%" height="26px" /></div><div className="project-hub-workstream-grid">{Array.from({ length: 3 }, (_, index) => <div className="project-hub-workstream-card ws-skeleton-copy" key={index}><SkeletonBlock width="60%" /><SkeletonBlock width="85%" height="20px" /><SkeletonBlock width="90%" /><SkeletonBlock width="70%" /></div>)}</div></section>
        </LoadingSkeleton> : selectedProject ? <>
          <div className="project-hub-title"><div><span className="view-kicker">{selectedProject.code} · {selectedProject.lifecycleStatus === "active" ? "В работе" : "Завершён"}</span><h2>{selectedProject.title}</h2>
            <p className="project-hub-identity"><strong>{formatMoney(selectedProject.budget, selectedProject.currency)}</strong><span>{selectedProject.startDate || "Начало не указано"} — {selectedProject.endDate || "Без срока"}</span><span>{personName(selectedProject.managerUserId)}</span></p>
            <details className="project-hub-description" key={selectedProject.id}><summary>Описание проекта</summary><p>{selectedProject.description || "Описание проекта ещё не добавлено."}</p></details></div>
            </div>
          <Button className="project-hub-tools-toggle" aria-expanded={projectToolsOpen} aria-controls={projectToolsId} onClick={() => setProjectToolsOpen(open => !open)}>Действия проекта</Button>
          <div id={projectToolsId} className="project-hub-title-actions" data-open={projectToolsOpen}>
            <Button onClick={() => setBudgetProject(selectedProject)}>Бюджет и расходы</Button>
            <Button icon={<Attach20Regular />} onClick={() => setFileProjectId(selectedProject.id)}>Файлы</Button>
            {hub.canImportDocuments !== false && <Button onClick={() => { setImportArchiveProjectId(selectedProject.id); setImportOpen(true); }}>Документы проекта</Button>}
            {selectedProject.chatId && onOpenChat ? <Button onClick={() => onOpenChat(selectedProject.chatId!)}>Открыть чат проекта</Button> : null}
            {selectedProject.canEdit ? <Button onClick={() => startProject(selectedProject)}>Настроить проект</Button> : null}
          </div>
          <div className="project-hub-metrics" aria-label="Обзор проекта">
            <div><span>Выполнено работ</span><strong>{overview.completed} / {hub.items.filter(item => item.projectId === selectedProject.id && item.status !== "cancelled").length}</strong><small>Кроме отменённых</small></div>
            <div><span>Заявки на оплату</span><strong>{linkedPaymentRequests.length}</strong><small>Доступные вам заявки проекта</small></div>
            <div className={overview.plannedBudget > BigInt(selectedProject.budget) ? "attention" : ""}><span>План работ</span><strong>{formatMoney(overview.plannedBudget, selectedProject.currency)}</strong><small>{overview.plannedBudget > BigInt(selectedProject.budget) ? "План превышает бюджет" : "По активным задачам и мероприятиям"}</small></div>
            <div className={overview.overdue || overview.rejected ? "attention" : ""}><span>Требует внимания</span><strong>{overview.overdue + overview.rejected}</strong><small>{interfaceMessage("{0} просрочено · {1} отклонено", [overview.overdue, overview.rejected])}</small></div>
          </div>
          <div className="project-hub-context"><span>В ближайшие 20 дней: <strong>{overview.upcoming}</strong></span><span>Завершено: <strong>{overview.completed}</strong></span></div>
          <section className="project-hub-work" aria-label="Направления и работы проекта"><div className="project-hub-section-head"><div><span className="view-kicker">ПЛАН И ИСПОЛНЕНИЕ</span><h3>{selectedWorkstream ? selectedWorkstream.title : "Направления проекта"}</h3><p>{selectedWorkstream ? "Задачи, мероприятия и решения внутри направления" : interfaceMessage("{0} направлений · {1} активных работ · {2} завершено", [projectWorkstreams.length, overview.planned, overview.completed])}</p></div>{selectedWorkstream ? <Button onClick={() => { setSelectedWorkstreamId(""); setSelectedItemId(""); }}>← К проекту</Button> : selectedProject.canEdit && selectedProject.lifecycleStatus === "active" ? <Button icon={<Add24Regular />} onClick={() => startWorkstream()}>Добавить направление</Button> : null}</div>
            {!selectedWorkstream ? <ProgressiveRecordList items={projectWorkstreams} resetKey={JSON.stringify([selectedProject.id, filter])} focusSelector=".project-hub-workstream-card" className="project-hub-workstream-grid" aria-label="Направления проекта" empty={<div className="project-hub-empty">Сначала добавьте направление, например «Проведение форума».</div>}>{(workstream) => {
              const items = itemsByWorkstream.get(workstream.id) ?? [];
              const live = items.filter((item) => item.status === "planned" || item.status === "active");
              const late = live.filter((item) => item.dueAt && new Date(item.dueAt).getTime() < asOf).length;
              return <button type="button" className="project-hub-workstream-card" key={workstream.id} onClick={() => { setSelectedWorkstreamId(workstream.id); setSelectedItemId(""); }}>
                <span className="view-kicker">{interfaceMessage("НАПРАВЛЕНИЕ · {0}", [workstream.endDate ? interfaceMessage("ДО {0}", [workstream.endDate]) : "БЕЗ СРОКА"])}</span><strong>{workstream.title}</strong><span>{workstream.description || "Описание ещё не добавлено"}</span>
                <span className="project-hub-workstream-numbers"><b>{items.filter((item) => item.kind === "task").length}</b> задач · <b>{items.filter((item) => item.kind === "event").length}</b> мероприятий · <b>{items.filter((item) => item.status === "completed").length}</b>{interfaceMessage(" завершено{0}", [late ? interfaceMessage(" · {0} просрочено", [late]) : ""])}</span>
                <span className="project-hub-workstream-open">Открыть направление →</span>
              </button>;
            }}</ProgressiveRecordList> : <>
              <div className="project-hub-subproject-summary"><p>{selectedWorkstream.description || "Описание направления ещё не добавлено."}</p><span>Начало: <strong>{selectedWorkstream.startDate || "Не указано"}</strong></span><span>Срок: <strong>{selectedWorkstream.endDate || "Не указан"}</strong></span><span>Задач: <strong>{workstreamItems.filter((item) => item.kind === "task").length}</strong></span><span>Мероприятий: <strong>{workstreamItems.filter((item) => item.kind === "event").length}</strong></span><span>В работе: <strong>{workstreamItems.filter((item) => item.status === "active").length}</strong></span><span>Завершено: <strong>{workstreamItems.filter((item) => item.status === "completed").length}</strong></span><span>Отклонено: <strong>{workstreamItems.filter((item) => item.status === "rejected").length}</strong></span><span>Просрочено: <strong>{workstreamItems.filter((item) => item.dueAt && new Date(item.dueAt).getTime() < asOf && ["planned", "active"].includes(item.status)).length}</strong></span><span>Заявок на оплату: <strong>{workstreamPaymentRequests.length}</strong></span><span>Плановый бюджет: <strong>{formatMoney(workstreamItems.reduce((total, item) => total + BigInt(item.budget), 0n), selectedProject.currency)}</strong></span></div>
              <div className="project-hub-subproject-actions">{selectedProject.canEdit && selectedProject.lifecycleStatus === "active" ? <><Button onClick={() => startWorkstream(selectedWorkstream)}>Настроить направление</Button><Button icon={<Add24Regular />} onClick={() => startItem(undefined, selectedWorkstream.id)}>Задача или мероприятие</Button></> : null}</div>
              <section className="project-hub-payment-links" aria-label="Заявки на оплату направления">
                <div className="project-hub-section-head"><div><span className="view-kicker">ДЕНЕЖНЫЕ ПРОЦЕССЫ</span><h4>{interfaceMessage("Заявки на оплату · {0}", [workstreamPaymentRequests.length])}</h4><p>Показаны только заявки, к которым у вас есть доступ.</p></div>
                  {canCreatePaymentRequest && onCreatePaymentRequest ? <Button icon={<Add24Regular />} onClick={() => onCreatePaymentRequest(selectedProject.id, selectedWorkstream.id)}>Создать заявку</Button> : null}</div>
                <div className="project-hub-linked">{workstreamPaymentRequests.map((request) => <Button key={request.id} appearance="subtle" disabled={!onOpenPaymentRequest} onClick={() => onOpenPaymentRequest?.(request.id)}>{request.title} · №{request.number} · {request.statusLabel}</Button>)}
                  {!workstreamPaymentRequests.length ? <span>Связанных заявок пока нет.</span> : null}</div>
              </section>
              {workstreamItems.length ? <div className={`project-hub-workspace${selectedItem ? " has-selection" : ""}`}><SpatialBoard canDrop={(id, lane) => { const item = workstreamItems.find((candidate) => candidate.id === id); return !!item && item.kind === "task" && selectedProject.canEdit && selectedProject.lifecycleStatus === "active" && !["cancelled", "rejected"].includes(lane) && item.status !== "cancelled" && lane !== item.status; }} onMove={moveItem} onPick={setSelectedItemId}>
                <div className="project-hub-task-board" role="region" tabIndex={0} aria-label={interfaceMessage("Работы направления {0}", [selectedWorkstream.title])}>
                  {(["planned", "active", "completed", "rejected", "cancelled"] as const).map((status) => {
                    const stageItems = workstreamItemsByStatus.get(status) ?? [];
                    return <SpatialLane id={status} key={status} className={`project-hub-task-lane ${status}`} aria-label={itemStatus[status]}>
                      <div className="project-hub-lane-head"><h4>{itemStatus[status]}</h4><span>{stageItems.length}</span></div>
                      <ProgressiveRecordList items={stageItems} resetKey={JSON.stringify([selectedProject.id, selectedWorkstream.id, status])} focusSelector=".project-hub-task-open" boardLane={status} className="project-hub-task-stack" aria-label={interfaceMessage("{0}: работы направления", [itemStatus[status]])}>
                        {(item) => <SpatialCard id={item.id} lane={status} label={item.title} key={item.id} disabled={!selectedProject.canEdit || item.kind !== "task" || item.status === "cancelled" || selectedProject.lifecycleStatus !== "active"} className={`project-hub-task-card ${selectedItemId === item.id ? "selected" : ""}`}><button className="project-hub-task-open" type="button" onClick={() => setSelectedItemId(item.id)}><small>{item.kind === "task" ? "Задача" : "Мероприятие"} · {formatDate(item.dueAt)}</small><strong title={item.title}>{item.title}</strong><span>{item.assigneeUserIds.map(personName).join(", ") || "Исполнитель не назначен"}</span>{(workstreamPaymentCounts.get(item.id) ?? 0) > 0 ? <small>{interfaceMessage("{0} заявок на оплату", [(workstreamPaymentCounts.get(item.id)) ?? ""])}</small> : null}</button></SpatialCard>}
                      </ProgressiveRecordList>
                    </SpatialLane>;
                  })}
                </div>
              </SpatialBoard><aside ref={itemDetail} tabIndex={-1} className="project-hub-item-detail" aria-label="Карточка проектной работы">{selectedItem ? <><div className="project-hub-detail-head"><span className="view-kicker">{selectedItem.kind === "task" ? "Проектная задача" : "Мероприятие"}</span><Button appearance="subtle" icon={<Dismiss20Regular />} aria-label="Закрыть карточку работы" onClick={() => setSelectedItemId("")} /></div><h4>{selectedItem.title}</h4><details className="project-hub-description"><summary>Описание работы<span className="project-hub-description-preview">{selectedItem.description || "Без описания"}</span></summary><p>{selectedItem.description || "Без описания"}</p></details><div className="project-hub-item-facts"><span>Состояние: <strong>{itemStatus[selectedItem.status]}</strong></span><span>Срок: <strong>{formatDate(selectedItem.dueAt)}</strong></span><span>Плановый бюджет: <strong>{formatMoney(selectedItem.budget, selectedProject.currency)}</strong></span><span>Исполнители: <strong>{selectedItem.assigneeUserIds.map(personName).join(", ") || "Не назначены"}</strong></span></div>
                {selectedProject.canEdit && selectedProject.lifecycleStatus === "active" ? <div className="project-hub-item-actions"><Button onClick={() => startItem(selectedItem)}>Изменить</Button>{selectedItem.status !== "cancelled" ? <><label>Состояние<WorkspaceSelect aria-label={interfaceMessage("Состояние: {0}", [selectedItem.title])} value={selectedItem.status} onChange={(event) => { const next = event.target.value as ProjectHubItem["status"]; if (next === "cancelled" || next === "rejected") startStatus(selectedItem, next); else void mutate(() => setProjectHubItemStatus(token, selectedProject.id, selectedItem.id, next, selectedItem.status)); }}><option value="planned">Запланировано</option><option value="active">В работе</option><option value="completed">Завершено</option>{selectedItem.kind === "task" ? <option value="rejected">Отклонить с причиной…</option> : null}<option value="cancelled">Отменить с причиной…</option></WorkspaceSelect></label>{selectedItem.kind === "task" ? <Button onClick={() => startStatus(selectedItem, "rejected")}>Отклонить с причиной</Button> : null}<Button onClick={() => startStatus(selectedItem, "cancelled")}>Отменить с причиной</Button></> : null}{selectedItem.kind === "event" && !selectedItem.calendarEventId ? <Button onClick={() => void mutate(() => publishProjectHubEvent(token, selectedProject.id, selectedItem.id))}>Опубликовать в календаре</Button> : null}</div> : null}
                {selectedItem.calendarEventId && onOpenCalendar ? <Button appearance="subtle" onClick={() => onOpenCalendar(selectedItem.calendarEventId!)}>Открыть в календаре ↗</Button> : null}
                <h5>Заявки на оплату</h5><div className="project-hub-linked">{workstreamPaymentRequests.filter((request) => request.details.projectItemId === selectedItem.id).map((request) => <Button key={request.id} appearance="subtle" disabled={!onOpenPaymentRequest} onClick={() => onOpenPaymentRequest?.(request.id)}>{request.title} · №{request.number} · {request.statusLabel}</Button>)}{!workstreamPaymentRequests.some((request) => request.details.projectItemId === selectedItem.id) ? "Связанных заявок пока нет" : null}</div>
                <h5>Обсуждение и история</h5><div className="project-hub-action-history">{selectedItem.actions.map((action, index) => <p key={`${action.createdAt}:${index}`}><strong>{personName(action.actorUserId)}</strong> · {action.action === "comment" ? "комментарий" : `${itemStatus[action.fromStatus as ProjectHubItem["status"]] || "Статус"} → ${itemStatus[action.toStatus as ProjectHubItem["status"]] || "Статус"}`} · {formatDate(action.createdAt)}{action.comment ? <small>{action.comment}</small> : null}</p>)}{!selectedItem.actions.length ? <p>История пока пуста.</p> : null}</div>
                {hub.canWrite !== false && (selectedProject.canEdit || selectedProject.responsibleUserIds.includes(currentUserId) || selectedItem.assigneeUserIds.includes(currentUserId)) ? <form className="project-hub-comment-form" onSubmit={(event) => { event.preventDefault(); if (!itemComment.trim()) return; void mutate(async () => { await commentProjectHubItem(token, selectedProject.id, selectedItem.id, itemComment); setItemComment(""); }); }}><label>Новый комментарий<Textarea value={itemComment} onChange={(_, data) => setItemComment(data.value)} maxLength={4000} /></label><Button type="submit" disabled={busy || !itemComment.trim()}>Отправить</Button></form> : null}</> : <p className="project-hub-empty">Выберите задачу или мероприятие, чтобы увидеть детали, заявки и обсуждение.</p>}</aside></div> : <div className="project-hub-empty">В направлении пока нет задач и мероприятий.</div>}
            </>}
          </section>
        </> : <div className="project-hub-empty-state">
          <h2>{hub.projects.length ? "Выберите проект" : "Начните с проекта"}</h2>
          <p>{hub.projects.length ? "Откройте проект из списка слева, чтобы увидеть работы, бюджет и согласования." : "Здесь будут направления, задачи, бюджет и решения вашей команды."}</p>
          {canCreateProject && hub.canCreate !== false ? <Button appearance="primary" icon={<Add24Regular />} onClick={() => startProject()}>Создать проект</Button> : null}
        </div>}
      </main>
    </div> : <div className={`project-hub-funding-layout ${selectedRequest ? "has-selection" : ""}`}>
      <div className="project-hub-funding-overview" aria-label="Сводка проектных заявок">{(["draft", "pending", "approved", "rejected"] as const).map((status) => <div className={`project-hub-funding-stat ${status}`} key={status}><span>{requestStatus[status]}</span><strong>{initialLoading ? <SkeletonBlock width="40px" height="24px" /> : requests.filter((request) => request.status === status).length}</strong><small>{status === "draft" ? "Личные черновики" : status === "pending" ? "Ожидают решения" : status === "approved" ? "Маршрут завершён" : "Сохранены в истории"}</small></div>)}</div>
      <div className="project-hub-funding-board project-request-kanban" role="region" aria-label="Канбан проектных заявок" tabIndex={0}>
        {(["draft", "pending", "approved", "rejected"] as const).map((status) => {
          const columnRequests = requests.filter((request) => request.status === status);
          return <section className={`project-hub-funding-lane approval-column ${status}`} key={status} aria-label={requestStatus[status]}>
            <header><strong>{requestStatus[status]}</strong><span className="approval-column-count">{initialLoading ? <SkeletonBlock width="20px" /> : columnRequests.length}</span></header>
            <div className="approval-column-total"><span>Сумма в колонке</span>{approvalColumnTotals(columnRequests).map((total) => <strong key={total.currency}>{total.formatted}</strong>)}</div>
            <div className="approval-column-stack">
              {columnRequests.map((request) => <button type="button" key={request.id} aria-current={selectedRequestId === request.id ? "true" : undefined} className={`project-hub-funding-card ${selectedRequestId === request.id ? "selected" : ""}`} onClick={() => { setSelectedRequestId(request.id); setDecisionComment(""); }}><span>{request.projectTitle} · {request.itemTitle}</span><strong translate="no">{request.title}</strong><b>{formatMoney(request.amount, request.currency)}</b><small>{status === "pending" && request.approverUserIds[request.currentStep] ? interfaceMessage("Сейчас: {0}", [personName(request.approverUserIds[request.currentStep]!)]) : requestStatus[status]}</small>{request.approvalDueAt ? <small className={status === "pending" && new Date(request.approvalDueAt).getTime() < asOf ? "overdue" : ""}>{interfaceMessage("Срок: {0}", [formatDate(request.approvalDueAt)])}</small> : null}</button>)}
              {initialLoading ? <LoadingSkeleton layout="custom" label="Загружаем проектные заявки…">{Array.from({ length: 2 }, (_, index) => <div className="project-hub-funding-card ws-skeleton-copy" key={index}><SkeletonBlock width="75%" height="12px" /><SkeletonBlock width="90%" height="20px" /><SkeletonBlock width="50%" height="20px" /><SkeletonBlock width="65%" height="12px" /></div>)}</LoadingSkeleton> : !columnRequests.length ? <p className="approval-column-empty">Пока пусто</p> : null}
            </div>
          </section>;
        })}
      </div>
      <aside className={`project-hub-funding-detail ${selectedRequest ? "" : "is-empty"}`} aria-label="Карточка проектной заявки">{actionError ? <WorkspaceNotice tone="error" className="project-hub-error" role="alert">{actionError}</WorkspaceNotice> : null}{selectedRequest ? <><span className="view-kicker">{selectedRequest.projectTitle} · {selectedRequest.itemTitle}</span><h2>{selectedRequest.title}</h2><p>{selectedRequest.purpose || "Назначение не указано"}</p><div className="project-hub-funding-amount">{formatMoney(selectedRequest.amount, selectedRequest.currency)}</div><div className={`project-hub-state ${selectedRequest.status}`}>{requestStatus[selectedRequest.status]}</div><p className={selectedRequest.status === "pending" && selectedRequest.approvalDueAt && new Date(selectedRequest.approvalDueAt).getTime() < asOf ? "project-hub-deadline-overdue" : ""}>{interfaceMessage("Срок согласования: {0}", [formatDate(selectedRequest.approvalDueAt)])}</p>
        <h3>Файлы</h3><div className="project-hub-files">{selectedRequest.attachments.map((file) => <Button appearance="subtle" key={file.id} onClick={() => void downloadFile(file.id, file.fileName)}>{file.fileName}</Button>)}{!selectedRequest.attachments.length ? <p>Файлов пока нет.</p> : null}</div>
        {(selectedRequest.status === "draft" || selectedRequest.status === "pending") && selectedRequest.requesterUserId === currentUserId ? <WorkspaceFileDropzone label="Прикрепить файл" hint="До 25 МБ. Файл станет доступен участникам заявки." actionLabel="Выбрать файл" disabled={busy} icon={<Attach20Regular aria-hidden="true" />} onFiles={(files) => { const file = files[0]; if (file) void mutate(() => uploadWorkspaceAttachment(token, "project_funding_request", selectedRequest.id, file)); }} /> : null}
        {selectedRequest.status === "draft" && selectedRequest.requesterUserId === currentUserId ? <Button appearance="primary" disabled={busy} onClick={() => void mutate(() => submitProjectHubRequestDraft(token, selectedRequest.id))}>Отправить на согласование</Button> : null}
        <h3>Порядок решений</h3><ol className="project-hub-steps">{selectedRequest.approverUserIds.map((id, index) => <li key={id} className={index < selectedRequest.currentStep ? "done" : index === selectedRequest.currentStep && selectedRequest.status === "pending" ? "current" : ""}><span>{personName(id)}</span><small>{index < selectedRequest.currentStep ? "Согласовано" : index === selectedRequest.currentStep && selectedRequest.status === "pending" ? "Ожидает решения" : "Следующий"}</small></li>)}</ol>
        {selectedRequest.canDecide ? <div className="project-hub-decide"><label>Комментарий к решению<Textarea value={decisionComment} onChange={(_, data) => setDecisionComment(data.value)} /></label><div><Button appearance="primary" disabled={busy} onClick={() => void mutate(() => decideProjectHubRequest(token, selectedRequest.id, "approve", decisionComment))}>Согласовать</Button><Button disabled={busy || !decisionComment.trim()} onClick={() => void mutate(() => decideProjectHubRequest(token, selectedRequest.id, "reject", decisionComment))}>Отклонить</Button></div></div> : null}
        <h3>История</h3><div className="project-hub-action-history">{selectedRequest.actions.map((action, index) => <p key={`${action.createdAt}:${index}`}><strong>{personName(action.actorUserId)}</strong> · {action.action === "submit" ? "отправил" : action.action === "approve" ? "согласовал" : "отклонил"} · {formatDate(action.createdAt)}{action.comment ? <small>{action.comment}</small> : null}</p>)}</div>
      </> : <div className="project-hub-empty">Выберите заявку, чтобы увидеть маршрут и решение.</div>}</aside>
    </div>}
    {actionError && formMode === null && mode === "projects" ? <WorkspaceNotice tone="error" role="alert" className="project-hub-error">{actionError}</WorkspaceNotice> : null}

    <Dialog open={formMode !== null} onOpenChange={(_, data) => { if (!data.open && !busy) setFormMode(null); }}><DialogSurface className="project-hub-dialog" aria-labelledby="project-hub-dialog-title">
       <div className="project-hub-dialog-head"><div><span className="view-kicker">ПРОЕКТНОЕ ПРОСТРАНСТВО</span><h2 id="project-hub-dialog-title">{formMode === "project" ? editingProjectId ? "Настроить проект" : "Новый проект" : formMode === "workstream" ? editingWorkstreamId ? "Изменить направление" : "Новое направление" : formMode === "item" ? editingItemId ? "Изменить работу" : "Новая работа" : formMode === "status" ? statusTarget === "rejected" ? "Отклонить задачу" : "Отменить работу" : "Новая проектная заявка"}</h2></div><Button appearance="subtle" icon={<Dismiss20Regular />} aria-label="Закрыть" disabled={busy} onClick={() => setFormMode(null)} /></div>
      {formMode === "project" ? <form onSubmit={(event) => { event.preventDefault(); void mutate(saveProject, true); }}><div className="project-hub-form-scroll"><div className="project-hub-fields"><label>Название проекта<Input required value={projectForm.title} onChange={(_, data) => setProjectForm({ ...projectForm, title: data.value })} /></label><label>Код проекта<Input required value={projectForm.code} onChange={(_, data) => setProjectForm({ ...projectForm, code: data.value })} /></label><label className="wide">Описание<Textarea value={projectForm.description} onChange={(_, data) => setProjectForm({ ...projectForm, description: data.value })} /></label><div className="scoped-person-field"><span>Руководитель</span><PersonPicker label="Руководитель проекта" people={people} departments={departments} value={projectForm.managerUserId} onChange={(managerUserId) => setProjectForm({ ...projectForm, managerUserId })} /></div>{!editingProjectId ? <><label>Бюджет<Input required type="number" min="0" max={Number.MAX_SAFE_INTEGER} value={String(projectForm.budget)} onChange={(_, data) => setProjectForm({ ...projectForm, budget: Number(data.value) })} /></label><label>Валюта<WorkspaceSelect value={projectForm.currency} onChange={(event) => setProjectForm({ ...projectForm, currency: event.target.value as ProjectHubProjectInput["currency"] })}><option>UZS</option><option>USD</option><option>EUR</option></WorkspaceSelect></label></> : null}<label>Начало<WorkspaceDateTimePicker mode="date" ariaLabel="Начало проекта" value={projectForm.startDate ?? ""} onChange={(value) => setProjectForm({ ...projectForm, startDate: value || null })} /></label><label>Срок проекта<WorkspaceDateTimePicker mode="date" ariaLabel="Срок проекта" value={projectForm.endDate ?? ""} min={projectForm.startDate ?? undefined} onChange={(value) => setProjectForm({ ...projectForm, endDate: value || null })} /></label><label>Доступ<WorkspaceSelect value={projectForm.accessStatus} onChange={(event) => setProjectForm({ ...projectForm, accessStatus: event.target.value as ProjectHubProjectInput["accessStatus"] })}><option value="open">Открытый</option><option value="closed">Закрытый</option></WorkspaceSelect></label><label>Состояние<WorkspaceSelect value={projectForm.lifecycleStatus} onChange={(event) => setProjectForm({ ...projectForm, lifecycleStatus: event.target.value as ProjectHubProjectInput["lifecycleStatus"] })}><option value="active">Активный</option><option value="completed">Завершённый</option></WorkspaceSelect></label></div>
        {!editingProjectId ? <div><p>Иконка чата проекта</p><ChatIconPicker value={projectForm.chatIconKey ?? "project"} onChange={(chatIconKey) => setProjectForm({ ...projectForm, chatIconKey })} disabled={busy} /></div> : null}
        <ScopedPeopleCheckboxes label="Менеджеры проекта" people={people} departments={departments} selectedIds={projectForm.responsibleUserIds} onChange={(responsibleUserIds) => setProjectForm({ ...projectForm, responsibleUserIds })} disabled={busy} />
        <ProjectPaymentRouteFields people={people} value={projectForm.paymentApproverUserIds} disabled={busy} onChange={(paymentApproverUserIds) => setProjectForm({ ...projectForm, paymentApproverUserIds })} />
        <fieldset className="project-hub-approvers"><legend>Порядок согласующих</legend><p>Этот маршрут относится только к прежним проектным заявкам. Маршрут обычных заявок на оплату настраивается отдельно выше.</p><PersonPicker label="Добавить согласующего" people={people.filter((person) => !projectForm.approverUserIds.includes(person.id))} departments={departments} value="" onChange={addApprover} />{projectForm.approverUserIds.map((id, index) => <div key={id}><b>{index + 1}</b><span>{personName(id)}</span><Button type="button" appearance="subtle" disabled={index === 0} onClick={() => moveApprover(index, -1)}>↑</Button><Button type="button" appearance="subtle" disabled={index === projectForm.approverUserIds.length - 1} onClick={() => moveApprover(index, 1)}>↓</Button><Button type="button" appearance="subtle" onClick={() => setProjectForm({ ...projectForm, approverUserIds: projectForm.approverUserIds.filter((value) => value !== id) })}>Убрать</Button></div>)}</fieldset></div><div className="project-hub-dialog-footer">{actionError ? <span role="alert">{actionError}</span> : null}<Button type="button" disabled={busy} onClick={() => setFormMode(null)}>Отмена</Button><Button type="submit" appearance="primary" disabled={busy}>{busy ? "Сохраняем…" : "Сохранить проект"}</Button></div></form> : null}
      {formMode === "workstream" && selectedProject ? <form onSubmit={(event) => { event.preventDefault(); void mutate(() => saveProjectHubWorkstream(token, selectedProject.id, { ...workstreamForm, startDate: workstreamForm.startDate || null, endDate: workstreamForm.endDate || null }, editingWorkstreamId), true); }}><div className="project-hub-form-scroll"><p>Направление объединяет задачи и мероприятия в рамках проекта.</p><div className="project-hub-fields"><label className="wide">Название направления<Input required maxLength={240} value={workstreamForm.title} onChange={(_, data) => setWorkstreamForm({ ...workstreamForm, title: data.value })} placeholder="Например, Проведение форума" /></label><label className="wide">Описание<Textarea value={workstreamForm.description} onChange={(_, data) => setWorkstreamForm({ ...workstreamForm, description: data.value })} /></label><label>Начало<WorkspaceDateTimePicker mode="date" ariaLabel="Начало направления" value={workstreamForm.startDate} onChange={(value) => setWorkstreamForm({ ...workstreamForm, startDate: value })} /></label><label>Срок направления<WorkspaceDateTimePicker mode="date" ariaLabel="Срок направления" min={workstreamForm.startDate || undefined} value={workstreamForm.endDate} onChange={(value) => setWorkstreamForm({ ...workstreamForm, endDate: value })} /></label></div></div><div className="project-hub-dialog-footer">{actionError ? <span role="alert">{actionError}</span> : null}<Button type="button" disabled={busy} onClick={() => setFormMode(null)}>Отмена</Button><Button type="submit" appearance="primary" disabled={busy}>Сохранить направление</Button></div></form> : null}
      {formMode === "item" && selectedProject ? <form onSubmit={(event) => { event.preventDefault(); void mutate(() => saveProjectHubItem(token, selectedProject.id, itemForm, editingItemId), true); }}><div className="project-hub-form-scroll"><div className="project-hub-fields"><label>Направление<WorkspaceSelect required value={itemForm.workstreamId} onChange={(event) => setItemForm({ ...itemForm, workstreamId: event.target.value })}>{projectWorkstreams.map((workstream) => <option key={workstream.id} value={workstream.id}>{workstream.title}</option>)}</WorkspaceSelect></label><label>Тип<WorkspaceSelect value={itemForm.kind} onChange={(event) => setItemForm({ ...itemForm, kind: event.target.value as ProjectHubItem["kind"] })}><option value="task">Задача</option><option value="event">Мероприятие</option></WorkspaceSelect></label><label>Название<Input required value={itemForm.title} onChange={(_, data) => setItemForm({ ...itemForm, title: data.value })} /></label><label className="wide">Описание<Textarea value={itemForm.description} onChange={(_, data) => setItemForm({ ...itemForm, description: data.value })} /></label><label>Начало<WorkspaceDateTimePicker required={itemForm.kind === "event"} ariaLabel="Начало работы" value={localDateTime(itemForm.startsAt)} onChange={(value) => setItemForm({ ...itemForm, startsAt: value ? new Date(value).toISOString() : null })} /></label><label>Срок / окончание<WorkspaceDateTimePicker required={itemForm.kind === "event"} ariaLabel="Срок работы" value={localDateTime(itemForm.dueAt)} onChange={(value) => setItemForm({ ...itemForm, dueAt: value ? new Date(value).toISOString() : null })} /></label><label>Плановый бюджет<Input type="number" min="0" required value={String(itemForm.budget)} onChange={(_, data) => setItemForm({ ...itemForm, budget: Number(data.value) })} /></label></div><ScopedPeopleCheckboxes label="Исполнители" people={people} departments={departments} selectedIds={itemForm.assigneeUserIds} onChange={(assigneeUserIds) => setItemForm({ ...itemForm, assigneeUserIds })} disabled={busy} /></div><div className="project-hub-dialog-footer">{actionError ? <span role="alert">{actionError}</span> : null}<Button type="button" disabled={busy} onClick={() => setFormMode(null)}>Отмена</Button><Button type="submit" appearance="primary" disabled={busy}>Сохранить работу</Button></div></form> : null}
      {formMode === "request" ? <form onSubmit={(event) => { event.preventDefault(); void sendRequest(); }}><div className="project-hub-form-scroll"><p>Заявка пройдёт по маршруту выбранного проекта. Файлы можно добавить сейчас или позже. Заявка уйдёт на согласование после загрузки выбранных файлов.</p><fieldset className="project-hub-fields" disabled={!!requestDraftId}>{mode === "funding" ? <><label>Проект<WorkspaceSelect required value={fundingProjectId} onChange={(event) => { setFundingProjectId(event.target.value); setFundingWorkstreamId(""); setRequestForm({ ...requestForm, itemId: "" }); }}><option value="">Выберите проект</option>{hub.projects.filter((project) => project.lifecycleStatus === "active").map((project) => <option value={project.id} key={project.id}>{project.code} · {project.title}</option>)}</WorkspaceSelect></label><label>Направление<WorkspaceSelect required value={fundingWorkstreamId} onChange={(event) => { setFundingWorkstreamId(event.target.value); setRequestForm({ ...requestForm, itemId: "" }); }}><option value="">Выберите направление</option>{fundingWorkstreams.map((workstream) => <option value={workstream.id} key={workstream.id}>{workstream.title}</option>)}</WorkspaceSelect></label><label className="wide">Задача или мероприятие<WorkspaceSelect required value={requestForm.itemId} onChange={(event) => setRequestForm({ ...requestForm, itemId: event.target.value })}><option value="">Выберите работу</option>{fundingItems.filter((item) => item.status !== "cancelled").map((item) => <option value={item.id} key={item.id}>{item.kind === "task" ? "Задача" : "Мероприятие"} · {item.title}</option>)}</WorkspaceSelect></label></> : null}<label className="wide">Название<Input required value={requestForm.title} onChange={(_, data) => setRequestForm({ ...requestForm, title: data.value })} /></label><label>{interfaceMessage("Сумма · {0}", [requestProject?.currency || "UZS"])}<Input required type="number" min="1" value={requestForm.amount} onChange={(_, data) => setRequestForm({ ...requestForm, amount: data.value })} /></label><label>Крайний срок согласования<WorkspaceDateTimePicker required ariaLabel="Крайний срок согласования" value={requestForm.approvalDueAt} onChange={(value) => setRequestForm({ ...requestForm, approvalDueAt: value })} /></label><label className="wide">Назначение<Textarea value={requestForm.purpose} onChange={(_, data) => setRequestForm({ ...requestForm, purpose: data.value })} /></label></fieldset><div className="project-hub-request-files"><WorkspaceFileDropzone label="Файлы · необязательно" hint="Перетащите сюда или выберите. До 25 МБ на файл." actionLabel={requestFiles.length ? "Добавить ещё" : "Выбрать файлы"} files={requestFiles} showSelectedFiles={false} multiple disabled={busy || !!requestDraftId} ariaLabel="Файлы заявки" onFiles={(added) => { if (added.some((file) => file.size > 25 * 1024 * 1024)) { setActionError("Каждый файл должен быть не больше 25 МБ."); } else { setRequestFiles((current) => [...current, ...added]); setActionError(""); } }} />{requestFiles.map((file, index) => <div className="project-hub-file-row" key={`${file.name}:${index}`}><Attach20Regular aria-hidden="true" /><span className="project-hub-file-copy"><strong title={file.name}>{file.name}</strong><small>{interfaceMessage("{0} КБ {1}", [Math.max(1, Math.ceil(file.size / 1024)), index < uploadedFileCount ? "· Загружен" : "· Ожидает загрузки"])}</small></span>{!requestDraftId ? <Button type="button" appearance="subtle" aria-label={interfaceMessage("Убрать {0}", [file.name])} onClick={() => setRequestFiles((current) => current.filter((_, candidate) => candidate !== index))}>Убрать</Button> : null}</div>)}{requestDraftId ? <p>Черновик сохранён: реквизиты уже зафиксированы. При ошибке можно повторить отправку без повторной загрузки принятых файлов.</p> : null}</div><div className="project-hub-route-preview">{requestProject?.approverUserIds.length ? requestProject.approverUserIds.map((id, index) => <span key={id}>{index + 1}. {personName(id)}</span>) : "Маршрут не настроен: руководитель должен добавить согласующих."}</div></div><div className="project-hub-dialog-footer">{actionError ? <span role="alert">{actionError}</span> : null}<Button type="button" disabled={busy} onClick={() => setFormMode(null)}>Отмена</Button><Button type="submit" appearance="primary" disabled={busy || !requestProject?.approverUserIds.length || !requestForm.itemId}>Отправить на согласование</Button></div></form> : null}
      {formMode === "status" && selectedProject && selectedItem ? <form onSubmit={(event) => { event.preventDefault(); void mutate(() => setProjectHubItemStatus(token, selectedProject.id, selectedItem.id, statusTarget, selectedItem.status, statusComment), true); }}><div className="project-hub-form-scroll"><p>{statusTarget === "rejected" ? "Отклонение вернёт задачу в список требующих внимания. Укажите, что нужно исправить." : "Отмена работы сохранится в истории проекта. Укажите понятную причину для участников."}</p><label className="project-hub-status-comment">{statusTarget === "rejected" ? "Причина отклонения" : "Причина отмены"}<Textarea required value={statusComment} onChange={(_, data) => setStatusComment(data.value)} maxLength={4000} /></label></div><div className="project-hub-dialog-footer">{actionError ? <span role="alert">{actionError}</span> : null}<Button type="button" disabled={busy} onClick={() => setFormMode(null)}>Назад</Button><Button type="submit" appearance="primary" disabled={busy || !statusComment.trim()}>{statusTarget === "rejected" ? "Подтвердить отклонение" : "Подтвердить отмену"}</Button></div></form> : null}
    </DialogSurface></Dialog>
    <AnimatePresence>{fileProjectId ? <WorkItemFilesDialog key={fileProjectId} token={token}
      target={{ owner: "project", id: fileProjectId }} onClose={() => setFileProjectId(undefined)} /> : null}</AnimatePresence>
    <AnimatePresence>{importOpen ? <ProjectImportDialog token={token} people={people} currentUserId={currentUserId}
      projectId={importArchiveProjectId} onClose={() => setImportOpen(false)} onCreated={(id) => {
        selection.current = id; setProjectAnchor(id); setSelectedProjectId(id); setSelectedWorkstreamId(""); setSelectedItemId("");
        setImportOpen(false); void reload();
      }} /> : null}</AnimatePresence>
    <AnimatePresence>{budgetProject ? <ProjectBudgetDialog key={budgetProject.id} token={token} project={budgetProject}
      onClose={() => setBudgetProject(null)} onPlanSaved={(plan) => { setBudgetProject(current => current ? {...current, ...plan} : null); setHub((current) => ({
        ...current, projects: current.projects.map((project) => project.id === budgetProject.id ? { ...project, ...plan } : project),
      })); void reload(); }} /> : null}</AnimatePresence>
  </section>;
}
