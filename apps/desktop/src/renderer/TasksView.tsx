import { AnimatePresence } from "framer-motion";
import { formatInterfaceMessage } from "@yuksalish/i18n";
import { useInterfaceMessages } from "./useInterfaceLocale";
import { formatRussianDateTime } from "./date-time-format";
import { TaskPersonAvatar } from "./TaskPersonAvatar";
import { TaskProposalImportLauncher } from "./TaskProposalImport";
import { useBrowserCompactLayout } from "./browser-layout";
import { canChangeTaskDeadline, canManageAnyTask } from "./task-permissions";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { WorkspaceSectionHeader } from "./WorkspaceSectionHeader";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SlidingSegmented } from "./SlidingSegmented";
import { IncomingDocumentsView } from "./IncomingDocumentsView";

import type {
  AssistantActionDraft,
  EfficiencyOverview,
  TaskParticipantRole,
  TaskEfficiencyExclusionReason,
  TaskReturnReason,
  TaskStatus,
  TaskProjectOption,
  TaskPlan,
  WorkspaceAttachment,
  WorkspacePerson,
  WorkspaceDepartment,
  WorkspaceTask,
  WorkspaceTaskCreateInput,
  WorkspaceTaskUpdateInput,
} from "@yuksalish/contracts";
import {
  Badge,
  Tab,
  TabList,
  Button,
  Checkbox,
  ProgressBar,
  PopoverSurface,
  PopoverTrigger,
  DialogSurface,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
  Field,
  Textarea,
  useRestoreFocusTarget,
} from "@fluentui/react-components";
import { Input } from "./WorkspaceInput";
import {
  Add24Regular,
  Calendar24Regular,
  Delete24Regular,
  Dismiss16Regular,
  Dismiss24Regular,
  Edit24Regular,
  Search20Regular,
  Filter20Regular,
  Attach24Regular,
} from "@fluentui/react-icons";

import { AttachmentPanel } from "./AttachmentPanel";
import { ConfirmActionDialog } from "./ConfirmActionDialog";
import { EfficiencyView } from "./EfficiencyView";
import { FeedReactions } from "./FeedView";
import { TaskCalendarView } from "./TaskCalendarView";
import { TaskComposer } from "./TaskComposer";
import { TaskPlanPicker } from "./TaskPlanPicker";
import { TaskProposals } from "./TaskProposals";
import { proposeWorkspaceTask } from "./workspace-api";
import { SpatialBoard, SpatialCard, SpatialLane } from "./SpatialBoard";
import { ProgressiveRecordList } from "./ProgressiveRecordList";
import { TaskRecords } from "./TaskRecords";
import { TaskHistory } from "./TaskHistory";
import { TaskPlansView } from "./TaskPlansView";
import { tasksForPlan } from "./task-plan-filter";
import { WorkspaceDialog as Dialog, focusWorkspaceDialog } from "./WorkspaceDialog";
import { WorkspaceSelect } from "./WorkspaceSelect";
import { EmployeeProfileLink } from "./EmployeeProfileLink";
import { WorkspaceDateTimePicker } from "./WorkspaceDateTimePicker";
import { EmployeeScopeSwitch } from "./EmployeeScopeSwitch";
import { employeeScope, type EmployeeScope } from "./employee-scope";
import { createTaskPlan, loadTaskPlans, loadTaskProjectOptions, setTaskPlanLink, setTaskPlanStatus, updateTaskPlan } from "./workspace-api";
import { isTaskOverdue, taskDeadlineLabel } from "./task-deadline";
import { useTaskDeadlineClock } from "./useTaskDeadlineClock";
import { needsTaskDeadlineDecision, pendingTaskDeadlineRequest } from "./task-deadline-request";
import { TaskDeadlineDecision } from "./TaskDeadlineDecision";
import { TaskReturnDialog } from "./TaskReturnDialog";
import { TaskPriorityIndicator, taskPriorityLabels } from "./TaskPriority";
import { Popover } from "./workspace-motion";
import "./task-detail-workflow.css";

const statusLabels: Readonly<Record<TaskStatus, string>> = {
  new: "Новые",
  in_progress: "В работе",
  awaiting_review: "На проверке",
  completed: "Завершены",
  overdue: "Просрочены",
  cancelled: "Отменены",
};

const returnReasonLabels: Readonly<Record<string, string>> = {
  incomplete_result: "Результат неполный",
  requirements_not_met: "Требования не выполнены",
  corrections_required: "Нужны исправления",
  other: "Другая причина",
};

function reviewStatusLabel(status: TaskStatus): string {
  if (status === "awaiting_review") return "Ожидает решения";
  if (status === "completed") return "Принято";
  if (status === "cancelled") return "Закрыто";
  return "Готовится исполнителем";
}

function cycleLabel(cycle: NonNullable<WorkspaceTask["cycle"]>): string {
  if (cycle.scheduleKind === "calendar") {
    if (cycle.calendarRule === "month_days") {
      return formatInterfaceMessage("По числам месяца: {0}", [cycle.monthDays?.join(", ") ?? "—"]);
    }
    const labels = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"];
    return formatInterfaceMessage("По дням недели: {0}", [cycle.weekdays?.map((day) => labels[day]).join(", ") ?? "—"]);
  }
  const base = cycle.scheduleKind === "daily"
    ? "Каждый день"
    : cycle.scheduleKind === "weekly"
      ? "Каждую неделю"
      : "Каждый месяц";
  return cycle.interval > 1 ? formatInterfaceMessage("{0} · интервал {1}", [base, cycle.interval]) : base;
}

export function TaskHelp({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  const interfaceMessage = useInterfaceMessages();
  const [open, setOpen] = useState(false);
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null);
  const surfaceId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    setPortalContainer(buttonRef.current?.closest<HTMLElement>(".fui-DialogSurface") ?? document.body);
  }, []);
  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", closeOnEscape, true);
    return () => {
      document.removeEventListener("keydown", closeOnEscape, true);
    };
  }, [open]);
  // Fluent positioning converts viewport coordinates to the modal's containing block
  // and tracks scrolling/resizing; keep the portal inside the modal's focus layer.
  return <Popover open={open} onOpenChange={(_, data) => setOpen(data.open)}
    mountNode={portalContainer} unstable_disableAutoFocus
    positioning={{ position: "above", align: "start", offset: 7, overflowBoundaryPadding: 12 }}>
    <PopoverTrigger disableButtonEnhancement>
      <button ref={buttonRef} className="task-section-help" type="button" aria-label={interfaceMessage("Справка: {0}", [title])} aria-expanded={open} aria-controls={open ? surfaceId : undefined} title={interfaceMessage("О разделе «{0}»", [title])}>?</button>
    </PopoverTrigger>
    <PopoverSurface id={surfaceId} className="task-section-help-surface" role="note" aria-label={title}>
      <strong>{title}</strong><span>{children}</span>
    </PopoverSurface>
  </Popover>;
}

function TaskSectionHeading({ title, help, meta }: {
  readonly title: string;
  readonly help: string;
  readonly meta?: ReactNode;
}) {
  return <div className="detail-section-line"><div className="task-section-heading"><h3>{title}</h3><TaskHelp title={title}>{help}</TaskHelp></div>{meta ? <span className="task-section-meta">{meta}</span> : null}</div>;
}

const kanbanStatuses = ["new", "in_progress", "awaiting_review", "overdue", "completed"] as const;
type TaskFilter = "active" | "mine" | "review" | "overdue" | "completed" | "extensions";
type TaskMode = "list" | "kanban" | "calendar" | "efficiency" | "plans";
const taskModes = [["list", "Список"], ["kanban", "Kanban"], ["calendar", "Календарь"], ["plans", "Планы"], ["efficiency", "Эффективность"]] as const;

const taskFilterLabels: Readonly<Record<TaskFilter, string>> = {
  active: "Активные",
  mine: "Мои",
  review: "Ждут проверки",
  extensions: "Перенос срока",
  overdue: "Просроченные",
  completed: "Завершённые",
};

function isMyActiveTask(task: WorkspaceTask, userId: string): boolean {
  if (task.status === "completed" || task.status === "cancelled") return false;
  return task.authorId === userId || task.assigneeId === userId
    || task.participants.some((participant) => participant.userId === userId);
}

function taskJourneyStep(status: TaskStatus): number {
  if (status === "completed") return 3;
  if (status === "awaiting_review") return 2;
  if (["in_progress", "overdue"].includes(status)) return 1;
  return 0;
}

type TaskEditPayload = WorkspaceTaskUpdateInput;

interface CyclePayload {
  readonly title: string;
  readonly scheduleKind: "daily" | "weekly" | "monthly" | "calendar";
  readonly interval: number;
  readonly calendarRule?: "weekdays" | "month_days" | null;
  readonly weekdays?: readonly number[];
  readonly monthDays?: readonly number[];
  readonly nextRunAt?: string | null;
  readonly isEnabled: boolean;
}

interface TasksViewProps {
  readonly canCreate?: boolean;
  readonly canViewIncomingLetters?: boolean;
  readonly separateLetterTasks?: boolean;
  readonly dialogOnly?: boolean;
  readonly onDialogClose?: () => void;
  readonly assistantDraft?: AssistantActionDraft;
  readonly focusTaskId?: string;
  readonly tasks: readonly WorkspaceTask[];
  readonly attachments: readonly WorkspaceAttachment[];
  readonly people: readonly WorkspacePerson[];
  readonly token?: string;
  readonly departments?: readonly WorkspaceDepartment[];
  readonly currentUserId: string;
  readonly efficiency?: EfficiencyOverview;
  readonly efficiencyLoading: boolean;
  readonly efficiencyError?: string;
  readonly onLoadEfficiency: (period?: string) => void | Promise<void>;
  readonly onRefreshTasks?: () => Promise<void>;
  readonly onCreateTask: (payload: WorkspaceTaskCreateInput) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly onCreateSubtask: (parent: WorkspaceTask, payload: { readonly title: string; readonly assigneeId: string; readonly dueAt?: string }) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly onChangeStatus: (taskId: string, status: TaskStatus) => void | Promise<void>;
  readonly onUpdateTask: (task: WorkspaceTask, payload: TaskEditPayload) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly onDeleteTask: (task: WorkspaceTask) => boolean | Promise<boolean>;
  readonly onSetParticipant: (task: WorkspaceTask, userId: string, role: TaskParticipantRole) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly onRemoveParticipant: (task: WorkspaceTask, userId: string) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly onAddChecklistItem: (task: WorkspaceTask, title: string) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly onToggleChecklistItem: (task: WorkspaceTask, itemId: string, completed: boolean) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly onDeleteChecklistItem: (task: WorkspaceTask, itemId: string) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly onAddComment: (task: WorkspaceTask, body: string) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly onReactToComment?: (task: WorkspaceTask, commentId: string, emoji: string, reacted: boolean) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly onSetDependency: (task: WorkspaceTask, dependsOnTaskId: string, dependencyKind: "blocks" | "relates") => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly onRemoveDependency: (task: WorkspaceTask, dependsOnTaskId: string) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly onSetCycle: (task: WorkspaceTask, payload: CyclePayload) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly renderTaskChat: (task: WorkspaceTask) => ReactNode;
  readonly onReturnForRevision: (task: WorkspaceTask, reasonCode: TaskReturnReason, reasonText: string) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly canReopenCompletedTasks?: boolean;
  readonly onReopenTask?: (task: WorkspaceTask, reason: string) => Promise<WorkspaceTask | undefined>;
  readonly onSubmitResult: (task: WorkspaceTask, resultText: string) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly onAcceptResult: (task: WorkspaceTask) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly onSetEfficiencyExclusion: (task: WorkspaceTask, excluded: boolean, reasonCode?: TaskEfficiencyExclusionReason, reasonText?: string) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly onExtendDeadline: (task: WorkspaceTask, proposedDueAt: string) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly onRequestDeadline?: (task: WorkspaceTask, proposedDueAt: string, reason: string) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly onDecideDeadline?: (task: WorkspaceTask, requestId: string, approved: boolean) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
  readonly onUploadAttachments: (task: WorkspaceTask, files: readonly File[]) => void | Promise<void>;
  readonly onDownloadAttachment: (attachment: WorkspaceAttachment) => void | Promise<void>;
  readonly onDeleteAttachment?: (attachment: WorkspaceAttachment) => Promise<void>;
}

function localDateTime(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export function TasksView(props: TasksViewProps) {
  const [section, setSection] = useState<"tasks" | "letters">("tasks");
  const [lettersVisited, setLettersVisited] = useState(false);
  const [openedLetterTask, setOpenedLetterTask] = useState<string>();
  const personalLetters = useMemo(() => props.tasks.filter(task => isPersonalIncomingTask(task, props.currentUserId)), [props.tasks, props.currentUserId]);
  const refreshKey = useMemo(() => personalLetters.map(task => JSON.stringify([task.id, task.status, task.dueAt, task.assigneeId,
    task.participants, task.resultText, task.description, task.latestReturn])).join("|")
    + props.attachments.map(file => file.id).join("|"), [personalLetters, props.attachments]);
  if (props.dialogOnly || !props.token || props.canViewIncomingLetters === false) {
    return <TaskWorkspaceView {...props} />;
  }
  const domainNavigation = <TabList className="incoming-workspace-tabs task-domain-tabs" aria-label="Разделы задач" selectedValue={section}
      onTabSelect={(_, data) => { setSection(data.value === "letters" ? "letters" : "tasks");
        if (data.value === "letters") setLettersVisited(true); }}>
      <Tab value="tasks">Задачи</Tab>
      <Tab value="letters">Мои письма <span className="task-domain-count">{personalLetters.length}</span></Tab>
    </TabList>;
  return <div className="task-domain-workspace">
    {domainNavigation}
    <div className="task-domain-panel" hidden={section !== "tasks"}><TaskWorkspaceView {...props} separateLetterTasks /></div>
    {lettersVisited ? <div className="task-domain-panel" hidden={section !== "letters"}>
      <IncomingDocumentsView token={props.token} people={props.people} departments={props.departments} personal refreshKey={refreshKey}
        onOpenTask={async id => { await props.onRefreshTasks?.(); setOpenedLetterTask(id); }} />
    </div> : null}
    {openedLetterTask ? <TaskWorkspaceView {...props} key={openedLetterTask} dialogOnly focusTaskId={openedLetterTask}
      onDialogClose={() => setOpenedLetterTask(undefined)} /> : null}
  </div>;
}

function isPersonalIncomingTask(task: WorkspaceTask, userId: string): boolean {
  return Boolean(task.incomingDocumentId && (task.authorId === userId || task.assigneeId === userId
    || task.participants.some(person => person.userId === userId)));
}

function TaskWorkspaceView(props: TasksViewProps) {
  const interfaceMessage = useInterfaceMessages();
  const {
    tasks, attachments, people, departments, currentUserId, focusTaskId, onCreateTask, onCreateSubtask, onChangeStatus, onUpdateTask, onDeleteTask,
    onSetParticipant, onRemoveParticipant, onAddChecklistItem, onToggleChecklistItem,
    onDeleteChecklistItem, onAddComment, onReactToComment, onSetDependency, onRemoveDependency, onSetCycle, renderTaskChat,
    onExtendDeadline, onUploadAttachments, onDownloadAttachment, efficiency,
    efficiencyLoading, efficiencyError, onLoadEfficiency, onReturnForRevision,
    onSubmitResult, onAcceptResult,
    onSetEfficiencyExclusion,
  } = props;
  const { assistantDraft, dialogOnly = false, onDialogClose } = props;
  const tasksById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);
  const peopleById = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);
  const decisionSurface = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<TaskMode>("list");
  const phoneLayout = useBrowserCompactLayout(true, "(max-width: 700px)");
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const mobileFiltersId = useId();
  const [settingsTaskId, setSettingsTaskId] = useState("");
  const settingsId = useId();
  const [proposalRevision, setProposalRevision] = useState(0);
  const [filter, setFilter] = useState<TaskFilter>("active");
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [planFilter, setPlanFilter] = useState("");
  const [planChoice, setPlanChoice] = useState("");
  const [planLinkBusy, setPlanLinkBusy] = useState(false);
  const [planLinkError, setPlanLinkError] = useState("");
  const [selectedId, updateSelectedId] = useState(focusTaskId ?? tasks[0]?.id ?? "");
  const selectedIdRef = useRef(selectedId);
  const [detailOpen, setDetailOpen] = useState(Boolean(focusTaskId));
  const [sourceNoticeTaskId, setSourceNoticeTaskId] = useState<string | null>(() => {
    const initialTask = focusTaskId ? tasksById.get(focusTaskId) : undefined;
    return initialTask?.sourceMessageId ? initialTask.id : null;
  });
  const [dateError, setDateError] = useState("");
  const [creating, setCreating] = useState(assistantDraft?.kind === "task");
  const [assistantTaskFields, setAssistantTaskFields] = useState<Readonly<Record<string, string>>>(
    assistantDraft?.kind === "task" ? assistantDraft.fields : {},
  );
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pendingTaskDelete, setPendingTaskDelete] = useState<WorkspaceTask>();
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editProject, setEditProject] = useState("");
  const [editProjectId, setEditProjectId] = useState("");
  const [editPlanIds, setEditPlanIds] = useState<readonly string[] | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const editSaveRef = useRef(false);
  const [editError, setEditError] = useState("");
  const [projectState, setProjectState] = useState<{
    readonly key: string;
    readonly options: readonly TaskProjectOption[];
    readonly error: string;
  }>({ key: "", options: [], error: "" });
  const [projectsRevision, setProjectsRevision] = useState(0);
  const [plansRevision, setPlansRevision] = useState(0);
  const [plansState, setPlansState] = useState<{
    readonly key: string;
    readonly plans: readonly TaskPlan[];
    readonly error: string;
  }>({ key: "", plans: [], error: "" });
  const [editAssigneeId, setEditAssigneeId] = useState("");
  const [editAssigneeScope, setEditAssigneeScope] = useState<EmployeeScope>("central");
  const [editPriority, setEditPriority] = useState<WorkspaceTask["priority"]>("normal");
  const [editDueAt, setEditDueAt] = useState("");
  const [participantId, setParticipantId] = useState("");
  const [participantScope, setParticipantScope] = useState<EmployeeScope>("central");
  const [participantRole, setParticipantRole] = useState<TaskParticipantRole>("co_assignee");
  const [checklistTitle, setChecklistTitle] = useState("");
  const [commentBody, setCommentBody] = useState("");
  const [dependencyId, setDependencyId] = useState("");
  const [dependencyKind, setDependencyKind] = useState<"blocks" | "relates">("blocks");
  const [cycleEditing, setCycleEditing] = useState(false);
  const [cycleKind, setCycleKind] = useState<"daily" | "weekly" | "monthly" | "calendar">("monthly");
  const [cycleInterval, setCycleInterval] = useState("1");
  const [cycleNextRun, setCycleNextRun] = useState("");
  const [cycleCalendarRule, setCycleCalendarRule] = useState<"weekdays" | "month_days">("weekdays");
  const [cycleWeekdays, setCycleWeekdays] = useState<readonly number[]>([0]);
  const [cycleMonthDays, setCycleMonthDays] = useState("1");
  const [efficiencyAction, setEfficiencyAction] = useState<"exclude" | "include" | "">("");
  const [returnDialogOpen, setReturnDialogOpen] = useState(false);
  const [efficiencyReason, setEfficiencyReason] = useState<TaskReturnReason | TaskEfficiencyExclusionReason>("corrections_required");
  const [efficiencyReasonText, setEfficiencyReasonText] = useState("");
  const [extendingDeadline, setExtendingDeadline] = useState(false);
  const [extendedDueAt, setExtendedDueAt] = useState("");
  const [deadlineReason, setDeadlineReason] = useState("");
  const [deadlineBusy, setDeadlineBusy] = useState(false);
  const deadlineSubmissionLock = useRef(false);
  const deadlineReasonInput = useRef<HTMLTextAreaElement>(null);
  const [resultText, setResultText] = useState("");
  const [resultError, setResultError] = useState("");
  const [reviewBusy, setReviewBusy] = useState(false);
  const [resultUploading, setResultUploading] = useState(false);
  const resultFileInput = useRef<HTMLInputElement>(null);
  const lifecycleRef = useRef<HTMLDivElement>(null);
  const previousDetailStatus = useRef<{ id: string; status: WorkspaceTask["status"] } | undefined>(undefined);
  const [creatingSubtask, setCreatingSubtask] = useState(false);
  const [subtaskTitle, setSubtaskTitle] = useState("");
  const [subtaskAssigneeId, setSubtaskAssigneeId] = useState(currentUserId);
  const [subtaskAssigneeScope, setSubtaskAssigneeScope] = useState<EmployeeScope>("central");
  const [subtaskDueAt, setSubtaskDueAt] = useState("");
  const newTaskFocusTarget = useRestoreFocusTarget();
  const returnFocusTarget = useRestoreFocusTarget();
  const inEmployeeScope = (person: WorkspacePerson, scope: EmployeeScope) =>
    !departments || employeeScope(person.departmentId, departments) === scope;

  const setSelectedId = useCallback((id: string) => {
    setSettingsTaskId("");
    if (id !== selectedIdRef.current) {
      selectedIdRef.current = id;
      setEditing(false); setExtendingDeadline(false); setCycleEditing(false); setDateError("");
      setDeadlineReason("");
      setChecklistTitle(""); setCommentBody(""); setParticipantId(""); setDependencyId("");
      setEfficiencyAction(""); setEfficiencyReasonText(""); setReturnDialogOpen(false);
      setResultText(""); setResultError(""); setCreatingSubtask(false); setSubtaskTitle(""); setSubtaskDueAt("");
    }
    updateSelectedId(id);
    setSourceNoticeTaskId(tasksById.get(id)?.sourceMessageId ? id : null);
    setDetailOpen(true);
  }, [tasksById]);

  const projectRequestKey = `${props.token}:${projectsRevision}`;
  const projectsLoading = Boolean(props.token) && projectState.key !== projectRequestKey;
  const projectOptions = projectState.key === projectRequestKey ? projectState.options : [];
  const projectsError = projectState.key === projectRequestKey ? projectState.error : "";
  const needsProjectOptions = (creating || editing) && projectsLoading;
  useEffect(() => {
    if (!props.token || !needsProjectOptions) return;
    let active = true;
    void loadTaskProjectOptions(props.token).then((options) => {
      if (active) setProjectState({ key: projectRequestKey, options, error: "" });
    }).catch(() => {
      if (active) setProjectState({
        key: projectRequestKey, options: [], error: "Не удалось загрузить проекты.",
      });
    });
    return () => { active = false; };
  }, [needsProjectOptions, props.token, projectRequestKey]);

  const plansRequestKey = `${props.token}:${plansRevision}`;
  const plansLoading = Boolean(props.token) && plansState.key !== plansRequestKey;
  const plans = useMemo(() => plansState.key === plansRequestKey ? plansState.plans : [], [plansState, plansRequestKey]);
  const plansError = plansState.key === plansRequestKey ? plansState.error : "";
  useEffect(() => {
    if (!props.token) return;
    let active = true;
    void loadTaskPlans(props.token).then((result) => {
      if (active) setPlansState({ key: plansRequestKey, plans: result, error: "" });
    }).catch(() => {
      if (active) setPlansState({ key: plansRequestKey, plans: [], error: "Не удалось загрузить планы." });
    });
    return () => { active = false; };
  }, [props.token, plansRequestKey]);

  async function createPlan(payload: Parameters<typeof createTaskPlan>[1]) {
    if (!props.token) throw new Error("Необходима авторизация");
    const created = await createTaskPlan(props.token, payload);
    setPlansState((current) => current.key === plansRequestKey
      ? { ...current, plans: [created, ...current.plans] } : current);
  }

  async function updatePlan(planId: string, payload: Parameters<typeof updateTaskPlan>[2]) {
    if (!props.token) throw new Error("Необходима авторизация");
    const revised = await updateTaskPlan(props.token, planId, payload);
    setPlansState((current) => current.key === plansRequestKey ? {
      ...current, plans: current.plans.map((plan) => plan.id === planId
        ? { ...revised, taskIds: plan.taskIds } : plan),
    } : current);
  }

  async function changePlanStatus(planId: string, status: TaskPlan["status"]) {
    if (!props.token) throw new Error("Необходима авторизация");
    const revised = await setTaskPlanStatus(props.token, planId, status);
    setPlansState((current) => current.key === plansRequestKey ? {
      ...current, plans: current.plans.map((plan) => plan.id === planId
        ? { ...revised, taskIds: plan.taskIds } : plan),
    } : current);
  }

  async function changePlanLink(planId: string, taskId: string, linked: boolean) {
    if (!props.token || planLinkBusy) return;
    setPlanLinkBusy(true);
    setPlanLinkError("");
    try {
      await setTaskPlanLink(props.token, planId, taskId, linked);
      setPlansState((current) => current.key === plansRequestKey ? {
        ...current,
        plans: current.plans.map((plan) => plan.id === planId ? {
          ...plan,
          taskIds: linked ? [...new Set([...plan.taskIds, taskId])] : plan.taskIds.filter((id) => id !== taskId),
        } : plan),
      } : current);
      setPlanChoice("");
    } catch {
      setPlanLinkError("Не удалось изменить связь с планом. Повторите попытку.");
    } finally {
      setPlanLinkBusy(false);
    }
  }

  const deadlineNow = useTaskDeadlineClock(tasks);
  const hidePersonalLetterTasks = props.separateLetterTasks && mode !== "calendar" && !planFilter;
  const planTasks = useMemo(() => tasksForPlan(
    hidePersonalLetterTasks ? tasks.filter(task => !isPersonalIncomingTask(task, currentUserId)) : tasks,
    plans, planFilter,
  ), [tasks, plans, planFilter, hidePersonalLetterTasks, currentUserId]);
  const overdueNow = filter === "overdue" ? deadlineNow : undefined;
  const filteredTasks = useMemo(() => planTasks.filter((task) => {
      const matchesFilter = filter === "mine" ? isMyActiveTask(task, currentUserId)
        : filter === "review" ? task.status === "awaiting_review" && task.authorId === currentUserId
        : filter === "extensions" ? needsTaskDeadlineDecision(task, currentUserId)
        : overdueNow !== undefined ? isTaskOverdue(task, overdueNow)
        : filter === "completed" ? task.status === "completed"
        : !["completed", "cancelled"].includes(task.status);
      return matchesFilter && (roleFilter === "all" || roleFilter === "author" && task.authorId === currentUserId
        || roleFilter === "assignee" && task.assigneeId === currentUserId
        || task.participants.some(item => item.userId === currentUserId && item.role === roleFilter));
  }), [currentUserId, filter, planTasks, roleFilter, overdueNow]);
  const search = query.trim().toLocaleLowerCase("ru");
  const searching = search.length > 0;
  const searchText = useMemo(() => {
    if (!searching) return undefined;
    const name = (id: string) => peopleById.get(id)?.name ?? "";
    return filteredTasks.map((task) => {
      const participantNames = task.participants.map((item) => name(item.userId)).join(" ");
      return `${task.title} ${task.project} ${name(task.assigneeId)} ${name(task.authorId)} ${participantNames}`.toLocaleLowerCase("ru");
    });
  }, [searching, filteredTasks, peopleById]);
  const visibleTasks = useMemo(() => searchText
    ? filteredTasks.filter((_task, index) => searchText[index]?.includes(search))
    : filteredTasks, [filteredTasks, search, searchText]);
  const kanbanTasks = useMemo(() => {
    if (mode !== "kanban") return undefined;
    const columns = new Map<TaskStatus, WorkspaceTask[]>();
    for (const task of visibleTasks) {
      const status = isTaskOverdue(task, deadlineNow) ? "overdue" : task.status === "overdue" ? "in_progress" : task.status;
      const column = columns.get(status);
      if (column) column.push(task);
      else columns.set(status, [task]);
    }
    return columns;
  }, [mode, visibleTasks, deadlineNow]);

  const taskCounts = useMemo(() => {
    const counts = { active: 0, mine: 0, extensions: 0, overdue: 0, completed: 0, review: 0 };
    for (const task of planTasks) {
      if (task.status !== "completed" && task.status !== "cancelled") {
        counts.active++;
        if (isMyActiveTask(task, currentUserId)) counts.mine++;
        if (isTaskOverdue(task, deadlineNow)) counts.overdue++;
      }
      if (task.status === "completed") counts.completed++;
      if (task.status === "awaiting_review" && task.authorId === currentUserId) counts.review++;
      if (needsTaskDeadlineDecision(task, currentUserId)) counts.extensions++;
    }
    return counts;
  }, [currentUserId, planTasks, deadlineNow]);

  const selectedTask = tasksById.get(selectedId)
    ?? visibleTasks[0];
  const pendingDeadline = selectedTask ? pendingTaskDeadlineRequest(selectedTask) : undefined;
  useEffect(() => {
    const current = selectedTask ? { id: selectedTask.id, status: selectedTask.status } : undefined;
    if (detailOpen && current && previousDetailStatus.current?.id === current.id
      && previousDetailStatus.current.status !== current.status) {
      lifecycleRef.current?.focus();
    }
    previousDetailStatus.current = current;
  }, [detailOpen, selectedTask]);
  useEffect(() => {
    if (!sourceNoticeTaskId) return undefined;
    const timer = window.setTimeout(() => setSourceNoticeTaskId((current) => (
      current === sourceNoticeTaskId ? null : current
    )), 4000);
    return () => window.clearTimeout(timer);
  }, [sourceNoticeTaskId]);
  const currentUser = peopleById.get(currentUserId);
  const privileged = canManageAnyTask(currentUser);
  const coAssignee = selectedTask?.participants.some((item) => item.userId === currentUserId && item.role === "co_assignee") ?? false;
  const canEdit = selectedTask !== undefined && (privileged || selectedTask.authorId === currentUserId || selectedTask.assigneeId === currentUserId || coAssignee);
  const canDelete = selectedTask !== undefined
    && (selectedTask.authorId === currentUserId || ["admin", "superadmin"].includes(currentUser?.role ?? ""));
  const canManageParticipants = selectedTask !== undefined && (privileged || selectedTask.authorId === currentUserId);
  const canSubmitResult = selectedTask !== undefined
    && (selectedTask.assigneeId === currentUserId || coAssignee)
    && ["new", "in_progress", "overdue"].includes(selectedTask.status);
  const canReviewResult = selectedTask !== undefined && canManageParticipants && selectedTask.status === "awaiting_review";
  const canReopenTask = selectedTask?.status === "completed" && props.canReopenCompletedTasks === true;
  const canAcceptResult = selectedTask !== undefined && selectedTask.authorId === currentUserId
    && selectedTask.status === "awaiting_review";
  const canChangeDeadline = canChangeTaskDeadline(selectedTask, currentUserId);
  const canExtendDeadline = selectedTask !== undefined && canChangeDeadline
    && !!selectedTask.dueAt && !["completed", "cancelled"].includes(selectedTask.status);
  const canRequestDeadline = selectedTask !== undefined && !canChangeDeadline
    && !!props.onRequestDeadline && !!selectedTask.dueAt
    && (selectedTask.assigneeId === currentUserId || coAssignee)
    && !["completed", "cancelled"].includes(selectedTask.status)
    && !pendingTaskDeadlineRequest(selectedTask);
  useEffect(() => {
    if (!detailOpen || !canRequestDeadline || !extendingDeadline) return;
    const frame = requestAnimationFrame(() => deadlineReasonInput.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [detailOpen, canRequestDeadline, extendingDeadline]);
  const openTaskId = detailOpen ? selectedTask?.id : undefined;
  const selectedSubtasks = useMemo(() => openTaskId ? tasks.filter((task) => task.parentTaskId === openTaskId) : [], [openTaskId, tasks]);
  const selectedParent = selectedTask?.parentTaskId ? tasksById.get(selectedTask.parentTaskId) : undefined;
  const personById = (id: string) => peopleById.get(id);
  const canEditTask = (task: WorkspaceTask) => privileged
    || task.authorId === currentUserId
    || task.assigneeId === currentUserId
    || task.participants.some((item) => item.userId === currentUserId && item.role === "co_assignee");

  const createTask = async (payload: WorkspaceTaskCreateInput) => {
    const task = await onCreateTask(payload);
    if (task !== undefined) {
      if (payload.planIds?.length) setPlansRevision(current => current + 1);
      setSelectedId(task.id);
      setCreating(false);
    }
    return task;
  };

  const startEditing = () => {
    if (selectedTask === undefined) return;
    setEditPlanIds(null);
    setEditError("");
    setEditTitle(selectedTask.title);
    setEditDescription(selectedTask.description ?? "");
    setEditProject(selectedTask.project);
    setEditProjectId(selectedTask.projectId || (selectedTask.project !== "Без проекта" ? "__legacy__" : ""));
    setEditAssigneeId(selectedTask.assigneeId);
    setEditAssigneeScope(employeeScope(people.find((person) => person.id === selectedTask.assigneeId)?.departmentId, departments ?? []));
    setEditPriority(selectedTask.priority);
    setEditDueAt(localDateTime(selectedTask.dueAt));
    setEditing(true);
  };

  const saveTask = async () => {
    if (editSaveRef.current || selectedTask === undefined || !editTitle.trim() || !editAssigneeId) return;
    if (editDueAt && !Number.isFinite(new Date(editDueAt).getTime())) { setDateError("Проверьте срок задачи."); return; }
    setDateError("");
    editSaveRef.current = true;
    setEditBusy(true); setEditError("");
    try {
      const updated = await onUpdateTask(selectedTask, {
        title: editTitle.trim(), description: editDescription.trim(), project: editProject.trim() || "Без проекта",
        ...(editProjectId !== "__legacy__" && editProjectId !== (selectedTask.projectId ?? "")
          ? { projectId: editProjectId || null } : {}),
        assigneeId: editAssigneeId, priority: editPriority,
        dueAt: canChangeDeadline
          ? (editDueAt ? new Date(editDueAt).toISOString() : null)
          : selectedTask.dueAt ?? null,
        ...(editPlanIds !== null ? { planIds: editPlanIds } : {}),
      });
      if (updated !== undefined) {
        if (editPlanIds !== null) setPlansRevision(current => current + 1);
        setEditing(false);
      } else setEditError("Не удалось сохранить карточку. Проверьте подключение и повторите.");
    } catch (error) {
      setEditError(error instanceof Error ? error.message : "Не удалось сохранить карточку.");
    } finally { editSaveRef.current = false; setEditBusy(false); }
  };

  const deleteSelectedTask = async () => {
    if (selectedTask === undefined || deleting) return;
    setPendingTaskDelete(selectedTask);
  };

  const confirmTaskDelete = async () => {
    if (pendingTaskDelete === undefined || deleting) return;
    setDeleting(true);
    try {
      if (await onDeleteTask(pendingTaskDelete)) {
        setDetailOpen(false);
        updateSelectedId("");
        setPendingTaskDelete(undefined);
      }
    } finally {
      setDeleting(false);
    }
  };

  const addParticipant = async () => {
    if (selectedTask === undefined || !participantId) return;
    if (await onSetParticipant(selectedTask, participantId, participantRole)) setParticipantId("");
  };

  const addChecklistItem = async () => {
    if (selectedTask === undefined || !checklistTitle.trim()) return;
    if (await onAddChecklistItem(selectedTask, checklistTitle.trim())) setChecklistTitle("");
  };

  const addComment = async () => {
    if (selectedTask === undefined || !commentBody.trim()) return;
    if (await onAddComment(selectedTask, commentBody.trim())) setCommentBody("");
  };

  const addDependency = async () => {
    if (selectedTask === undefined || !dependencyId) return;
    if (await onSetDependency(selectedTask, dependencyId, dependencyKind)) setDependencyId("");
  };

  const startCycleEditing = () => {
    if (selectedTask === undefined) return;
    const defaultNextRun = new Date();
    defaultNextRun.setDate(defaultNextRun.getDate() + 1);
    defaultNextRun.setHours(9, 0, 0, 0);
    setCycleKind(selectedTask.cycle?.scheduleKind ?? "monthly");
    setCycleInterval(String(selectedTask.cycle?.interval ?? 1));
    setCycleCalendarRule(selectedTask.cycle?.calendarRule ?? "weekdays");
    setCycleWeekdays(selectedTask.cycle?.weekdays?.length ? selectedTask.cycle.weekdays : [0]);
    setCycleMonthDays((selectedTask.cycle?.monthDays?.length ? selectedTask.cycle.monthDays : [1]).join(", "));
    setCycleNextRun(
      localDateTime(selectedTask.cycle?.nextRunAt ?? defaultNextRun.toISOString()),
    );
    setCycleEditing(true);
  };

  const saveCycle = async () => {
    if (selectedTask === undefined) return;
    if (cycleNextRun && !Number.isFinite(new Date(cycleNextRun).getTime())) { setDateError("Проверьте дату следующего повторения."); return; }
    setDateError("");
    const interval = Number(cycleInterval);
    if (!Number.isInteger(interval) || interval < 1) return;
    const monthDays = [...new Set(cycleMonthDays.split(/[\s,;]+/).filter(Boolean).map(Number))]
      .filter((day) => Number.isInteger(day) && day >= 1 && day <= 31)
      .sort((left, right) => left - right);
    if (cycleKind === "calendar"
      && (cycleCalendarRule === "weekdays" ? cycleWeekdays.length === 0 : monthDays.length === 0)) {
      setDateError("Выберите хотя бы один день календарного правила.");
      return;
    }
    if (await onSetCycle(selectedTask, {
      title: selectedTask.title, scheduleKind: cycleKind, interval,
      calendarRule: cycleKind === "calendar" ? cycleCalendarRule : null,
      weekdays: cycleKind === "calendar" && cycleCalendarRule === "weekdays" ? cycleWeekdays : [],
      monthDays: cycleKind === "calendar" && cycleCalendarRule === "month_days" ? monthDays : [],
      nextRunAt: cycleNextRun ? new Date(cycleNextRun).toISOString() : null, isEnabled: true,
    })) setCycleEditing(false);
  };

  const toggleCycle = async () => {
    if (selectedTask?.cycle === undefined || selectedTask.cycle === null) return;
    await onSetCycle(selectedTask, {
      title: selectedTask.cycle.title,
      scheduleKind: selectedTask.cycle.scheduleKind,
      interval: selectedTask.cycle.interval,
      calendarRule: selectedTask.cycle.calendarRule,
      weekdays: selectedTask.cycle.weekdays,
      monthDays: selectedTask.cycle.monthDays,
      nextRunAt: selectedTask.cycle.nextRunAt,
      isEnabled: !selectedTask.cycle.isEnabled,
    });
  };

  const extendDeadline = async () => {
    if (!selectedTask?.dueAt || deadlineSubmissionLock.current
      || (!canExtendDeadline && !canRequestDeadline)) return;
    const proposed = new Date(extendedDueAt);
    if (!Number.isFinite(proposed.getTime()) || proposed.getTime() <= Math.max(new Date().getTime(), new Date(selectedTask.dueAt).getTime())) {
      setDateError("Выберите дату и время позже текущего срока и настоящего момента.");
      return;
    }
    const reason = deadlineReason.trim();
    if (canRequestDeadline && !reason) {
      setDateError("Укажите причину переноса срока для постановщика.");
      return;
    }
    deadlineSubmissionLock.current = true;
    setDeadlineBusy(true);
    setDateError("");
    try {
      const updated = canExtendDeadline
        ? await onExtendDeadline(selectedTask, proposed.toISOString())
        : await props.onRequestDeadline?.(selectedTask, proposed.toISOString(), reason);
      if (updated) { setExtendingDeadline(false); setDeadlineReason(""); }
      else setDateError("Изменение не сохранено. Повторите попытку.");
    } catch (cause) {
      setDateError(cause instanceof Error ? cause.message : "Не удалось отправить изменение срока.");
    } finally {
      deadlineSubmissionLock.current = false;
      setDeadlineBusy(false);
    }
  };

  const uploadResultFiles = async (files: readonly File[]) => {
    if (!selectedTask || files.length === 0 || resultUploading) return;
    setResultUploading(true);
    try {
      await onUploadAttachments(selectedTask, files);
    } finally {
      setResultUploading(false);
      if (resultFileInput.current) resultFileInput.current.value = "";
    }
  };

  const submitEfficiencyAction = async () => {
    if (selectedTask === undefined || !efficiencyAction || reviewBusy) return;
    const needsText = efficiencyReason === "other";
    if (needsText && !efficiencyReasonText.trim()) { setDateError("Для другой причины добавьте пояснение."); return; }
    setDateError("");
    setReviewBusy(true);
    try {
      const result = await onSetEfficiencyExclusion(selectedTask, efficiencyAction === "exclude", efficiencyAction === "exclude" ? efficiencyReason as TaskEfficiencyExclusionReason : undefined, efficiencyReasonText.trim());
      if (result) { setEfficiencyAction(""); setEfficiencyReasonText(""); }
    } finally {
      setReviewBusy(false);
    }
  };

  const returnForRevision = async (reason: TaskReturnReason, text: string) => {
    if (!selectedTask || (!canReviewResult && !canReopenTask) || reviewBusy) return false;
    setReviewBusy(true);
    try {
      if (canReopenTask) return Boolean(await props.onReopenTask?.(selectedTask, text));
      return Boolean(await onReturnForRevision(selectedTask, reason, text));
    } finally {
      setReviewBusy(false);
    }
  };

  const createSubtask = async () => {
    if (selectedTask === undefined || !subtaskTitle.trim() || !subtaskAssigneeId) return;
    if (subtaskDueAt && !Number.isFinite(new Date(subtaskDueAt).getTime())) {
      setDateError("Проверьте срок подзадачи.");
      return;
    }
    const created = await onCreateSubtask(selectedTask, {
      title: subtaskTitle.trim(),
      assigneeId: subtaskAssigneeId,
      dueAt: subtaskDueAt ? new Date(subtaskDueAt).toISOString() : undefined,
    });
    if (created) {
      setSubtaskTitle(""); setSubtaskDueAt(""); setCreatingSubtask(false); setDateError("");
    }
  };

  const submitResult = async () => {
    if (selectedTask === undefined || reviewBusy) return;
    if (!resultText.trim()) { setResultError("Опишите выполненную работу перед отправкой на проверку."); return; }
    setResultError("");
    setReviewBusy(true);
    try {
      if (await onSubmitResult(selectedTask, resultText.trim())) setResultText("");
    } finally {
      setReviewBusy(false);
    }
  };

  const acceptResult = async () => {
    if (selectedTask === undefined || !canAcceptResult || reviewBusy) return;
    setReviewBusy(true);
    try {
      await onAcceptResult(selectedTask);
    } finally {
      setReviewBusy(false);
    }
  };

  const changeMode = (next: TaskMode) => {
    setMode(next);
    if (next === "plans") setDetailOpen(false);
    if (next === "efficiency" && efficiency === undefined && !efficiencyLoading) void onLoadEfficiency();
  };
  const taskViewSwitch = <SlidingSegmented className="view-switch" role="group" aria-label="Представление задач">
    {taskModes.map(([key, label]) => <button key={key} className={mode === key ? "active" : ""} aria-pressed={mode === key} onClick={() => changeMode(key)} type="button">{label}</button>)}
  </SlidingSegmented>;
  const newTaskButton = <Button {...newTaskFocusTarget} disabled={props.canCreate === false} className="ws-section-header-primary" appearance="primary" aria-label="Новая задача" title="Новая задача" icon={<Add24Regular />} onClick={() => { setAssistantTaskFields({}); setCreating(true); }}>{phoneLayout ? null : "Новая задача"}</Button>;
  const [calendarToolbarTarget, setCalendarToolbarTarget] = useState<HTMLDivElement | null>(null);
  const [mobileSortTarget, setMobileSortTarget] = useState<HTMLDivElement | null>(null);

  const recordMode = !(["calendar", "efficiency", "plans"] as TaskMode[]).includes(mode);
  const taskSearch = <Input className="task-search" aria-label="Поиск задач" contentBefore={<Search20Regular />} placeholder="Название, проект, исполнитель" value={query} onChange={(_, data) => setQuery(data.value)} />;
  return (
    <section data-dialog-only={dialogOnly || undefined} className={`workspace-view workspace-queue tasks-view bp5-tasks ${mode === "list" ? "list-mode" : ""} ${mode === "calendar" ? "calendar-mode" : ""} ${mode === "efficiency" ? "efficiency-mode" : ""} ${detailOpen && selectedTask && mode !== "efficiency" && mode !== "plans" ? "detail-open" : ""}`} aria-label="Задачи">
{!dialogOnly && <>
      <div className="tasks-main">
        <WorkspaceSectionHeader motif="tasks" className="section-toolbar task-section-header">
          <div className="task-header-copy"><h1>Задачи</h1></div>
          {phoneLayout && <WorkspaceSelect className="mobile-queue-select task-mobile-view" aria-label="Вид задач" value={mode} onChange={event => { const next = taskModes.find(([key]) => key === event.target.value); if (next) changeMode(next[0]); }}>
            {taskModes.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </WorkspaceSelect>}
          <div className="task-toolbar-actions">
            {props.token ? <TaskProposals compact iconOnly={phoneLayout} key={focusTaskId ?? "proposals"} token={props.token}
              currentUserId={currentUserId} people={people} tasks={tasks} revision={proposalRevision}
              focusId={focusTaskId} onRefresh={props.onRefreshTasks}
              onOpenTask={(id) => { setSelectedId(id); setDetailOpen(true); }}
            /> : null}
            {props.token && props.canCreate !== false ? <TaskProposalImportLauncher compact={phoneLayout} token={props.token} people={people} tasks={tasks}
              onSubmitted={() => setProposalRevision(value => value + 1)} /> : null}
            {newTaskButton}
          </div>
          <div className="task-view-navigation">
            {!phoneLayout && taskViewSwitch}
            {!phoneLayout && recordMode && taskSearch}
            <div className="task-calendar-navigation-slot" ref={setCalendarToolbarTarget} />
          </div>
        </WorkspaceSectionHeader>

        {/* The desktop filters below already carry these exact counts. */}
        {phoneLayout && recordMode ? <div className="task-workbench-summary" aria-label="Сводка задач">
          <div className="task-focus-object review"><span>Ждут решения</span><strong>{taskCounts.review}</strong><small>результатов на проверке</small></div>
          <div className="task-focus-object mine"><span>Моя работа</span><strong>{taskCounts.mine}</strong><small>незавершённых задач с вашим участием</small></div>
          <div className="task-focus-object overdue"><span>Риск срока</span><strong>{taskCounts.overdue}</strong><small>{taskCounts.overdue ? "нужно обратить внимание" : "всё идёт по плану"}</small></div>
        </div> : null}

        {recordMode ? <div className="task-filters workspace-queue-toolbar">
          <div className="workspace-queue-controls">
          {phoneLayout && <WorkspaceSelect className="mobile-queue-select" aria-label="Статус задач" value={filter} onChange={event => { const next = (Object.keys(taskFilterLabels) as TaskFilter[]).find(key => key === event.target.value); if (next) setFilter(next); }}>
            {(Object.keys(taskFilterLabels) as TaskFilter[]).map(key => <option key={key} value={key}>{taskFilterLabels[key]} · {taskCounts[key]}</option>)}
          </WorkspaceSelect>}
          {(!phoneLayout || mobileFiltersOpen) && <div className="workspace-queue-options" id={mobileFiltersId}>
          <WorkspaceSelect className="task-role-filter" aria-label="Моя роль в задаче" value={roleFilter} onChange={event => setRoleFilter(event.target.value)}><option value="all">Все роли</option><option value="author">Я постановщик</option><option value="assignee">Я исполнитель</option><option value="co_assignee">Я соисполнитель</option><option value="observer">Я наблюдатель</option></WorkspaceSelect>
          <WorkspaceSelect className="task-role-filter" aria-label="Фильтр по плану" value={planFilter} onChange={(event) => setPlanFilter(event.target.value)} disabled={plansLoading || Boolean(plansError)}><option value="">Все планы</option>{plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.title}</option>)}</WorkspaceSelect>
          </div>}
          {!phoneLayout && <SlidingSegmented className="task-filter-tabs workspace-queue-filters workspace-segmented" role="group" aria-label="Фильтры задач">
          {(Object.keys(taskFilterLabels) as TaskFilter[]).map((key) => (
            <button className={filter === key ? "active" : ""} aria-label={taskFilterLabels[key]} aria-pressed={filter === key} key={key} onClick={() => setFilter(key)} type="button"><span>{taskFilterLabels[key]}</span><b className="workspace-segmented-count" aria-hidden="true">{taskCounts[key]}</b></button>
          ))}
          </SlidingSegmented>}
          {phoneLayout && mode === "list" && <div className="mobile-queue-sort-slot" ref={setMobileSortTarget} />}
          </div>
          {phoneLayout && taskSearch}
          {phoneLayout && <Button className="task-mobile-filter-toggle" icon={<Filter20Regular />} aria-label="Фильтры задач" title="Роль и план" aria-expanded={mobileFiltersOpen} aria-controls={mobileFiltersId} data-active={roleFilter !== "all" || Boolean(planFilter) || undefined} onClick={() => setMobileFiltersOpen(open => !open)} />}
        </div> : null}

        {mode !== "plans" && plansError ? <WorkspaceNotice tone="error" className="task-plan-error" role="alert" actions={<><Button appearance="secondary" onClick={() => setPlansRevision((revision) => revision + 1)}>Повторить</Button></>}>{plansError} </WorkspaceNotice> : null}

        {mode === "efficiency" ? <EfficiencyView token={props.token} overview={efficiency} loading={efficiencyLoading} error={efficiencyError} onPeriodChange={onLoadEfficiency} /> : mode === "plans" ? <TaskPlansView plans={plans} tasks={tasks} people={people} token={props.token} currentUserId={currentUserId} loading={plansLoading} error={plansError} onRetry={() => setPlansRevision((revision) => revision + 1)} onCreate={createPlan} onUpdate={updatePlan} onStatusChange={changePlanStatus} onImported={async () => { setPlansRevision((revision) => revision + 1); await props.onRefreshTasks?.(); }} onSelect={(planId) => { setPlanFilter(planId); setFilter("active"); setMode("list"); }} /> : mode === "list" ? <TaskRecords tasks={visibleTasks} deadlineNow={deadlineNow} plans={plans} plansLoading={plansLoading} plansError={plansError} people={people} token={props.token} currentUserId={currentUserId} selectedId={detailOpen ? selectedTask?.id : undefined} filterKey={`${filter}:${query}:${roleFilter}:${planFilter}`} onSelect={setSelectedId} compact={phoneLayout} compactToolsTarget={mobileSortTarget} /> : mode === "calendar" ? <TaskCalendarView tasks={visibleTasks} onSelect={setSelectedId} toolbarTarget={calendarToolbarTarget} /> : (
          <SpatialBoard canDrop={(id, status) => { const task = visibleTasks.find(item => item.id === id); return !!task && canEditTask(task) && !["awaiting_review", "completed", "cancelled"].includes(task.status) && ["new", "in_progress"].includes(status) && task.status !== status; }} onMove={(id, status) => onChangeStatus(id, status as TaskStatus)}>
          <div className="task-kanban" role="region" tabIndex={0} aria-label="Kanban задач: горизонтальная прокрутка">
            {kanbanStatuses.map((status) => {
              const columnTasks = kanbanTasks?.get(status) ?? [];
              return <SpatialLane id={status} className="kanban-column" data-task-status={status} key={status}>
                <header><strong>{statusLabels[status]}</strong><Badge appearance="filled">{columnTasks.length}</Badge></header>
                <ProgressiveRecordList items={columnTasks} resetKey={JSON.stringify([status, filter, query, roleFilter, planFilter, currentUserId])} focusSelector=".spatial-card-open" boardLane={status} className="kanban-stack" role="region" tabIndex={0} aria-label={interfaceMessage("{0}: задачи", [statusLabels[status]])}>
                  {(task) => <SpatialCard id={task.id} lane={status} label={task.title} disabled={!canEditTask(task) || ["awaiting_review", "completed", "cancelled"].includes(task.status)} className={`kanban-card priority-${task.priority} status-${task.status} ${selectedTask?.id === task.id ? "selected" : ""}`} key={task.id}><button {...newTaskFocusTarget} className="spatial-card-open" type="button" onClick={() => setSelectedId(task.id)}><span className="task-card-topline"><span className="spatial-card-context">{task.project || "Без проекта"}</span><TaskPriorityIndicator className="task-card-priority" priority={task.priority} label={taskPriorityLabels[task.priority]} /></span><strong translate="no">{task.title}</strong>{pendingTaskDeadlineRequest(task) ? <Badge className="task-deadline-request-badge" appearance="tint" color="warning">{task.authorId === currentUserId ? "Перенос срока · ждёт вашего решения" : "Запрошен перенос срока"}</Badge> : null}{task.parentTaskId ? <span className="subtask-marker">Подзадача</span> : null}<span className="task-card-footer"><EmployeeProfileLink userId={task.assigneeId} personName={personById(task.assigneeId)?.name ?? "Сотрудник"} className="spatial-person"><TaskPersonAvatar person={personById(task.assigneeId)} token={props.token} size={28} /><small>{personById(task.assigneeId)?.name ?? "Сотрудник"}</small></EmployeeProfileLink><small className="task-card-due">{task.dueLabel}</small></span>{task.checklistTotal ? <span className="task-card-progress"><span><small>План</small><b>{task.checklistDone}/{task.checklistTotal}</b></span><ProgressBar aria-label={interfaceMessage("Чек-лист: {0}", [task.title])} value={task.checklistDone / task.checklistTotal} /></span> : null}</button></SpatialCard>}
                </ProgressiveRecordList>
              </SpatialLane>;
            })}
          </div>
          </SpatialBoard>
        )}
      </div>

      <AnimatePresence>{creating ? <TaskComposer
        open
        people={people}
        token={props.token}
        departments={departments}
        tasks={tasks}
        projectOptions={projectOptions}
        projectsLoading={projectsLoading}
        projectsError={projectsError}
        onRetryProjects={() => setProjectsRevision((current) => current + 1)}
        plans={plans} plansLoading={plansLoading} plansError={plansError}
        onRetryPlans={() => setPlansRevision(current => current + 1)}
        currentUserId={currentUserId}
        initialTitle={assistantTaskFields.title}
        initialDescription={assistantTaskFields.description}
        initialAssigneeName={assistantTaskFields.assignee}
        initialDueAt={assistantTaskFields.dueAt}
        assistantFields={assistantTaskFields}
        sourceLabel={Object.keys(assistantTaskFields).length ? "Подготовлено ассистентом · проверьте перед созданием" : undefined}
        onClose={() => setCreating(false)}
        onSubmit={createTask}
        onPropose={props.token ? async (payload) => {
          await proposeWorkspaceTask(props.token!, payload);
          setProposalRevision((value) => value + 1);
        } : undefined}
      /> : null}</AnimatePresence>


</>}
      <AnimatePresence>{mode !== "efficiency" && mode !== "plans" && selectedTask !== undefined ? <Dialog open={detailOpen} onAfterOpen={() => focusWorkspaceDialog(decisionSurface.current)} onAfterClose={onDialogClose} onOpenChange={(_, data) => { if (!data.open) setDetailOpen(false); }}>
      <DialogSurface ref={decisionSurface} className="task-record-dialog" aria-label={selectedTask.title}><div className="task-record-workspace"><aside className="task-detail task-card-full">
        <div className="task-detail-sticky-header">
        <Button className="task-detail-close" appearance="subtle" icon={<Dismiss24Regular />} aria-label="Закрыть задачу" onClick={() => setDetailOpen(false)} />
        {dateError && !(canRequestDeadline && extendingDeadline) ? <div className="auth-error" role="alert">{dateError}</div> : null}
        <div className="task-detail-heading"><div><div className="task-detail-context"><span className="detail-kicker">{selectedTask.project || "Без проекта"}</span><span className="task-detail-context-type">Карточка задачи</span></div><h2>{selectedTask.title}</h2></div><div className="task-detail-heading-actions">{canEdit ? <Button appearance="subtle" icon={<Edit24Regular />} onClick={startEditing}>Редактировать карточку</Button> : null}</div></div>
        {selectedTask.sourceMessageId && sourceNoticeTaskId === selectedTask.id ? <WorkspaceNotice tone="info" className="source-link-note" role="status" actions={<><button type="button" aria-label="Закрыть уведомление" onClick={() => setSourceNoticeTaskId(null)}><Dismiss16Regular /></button></>}>
          <span>Создана из сообщения · связь сохранена</span>
        </WorkspaceNotice> : null}
        <div className="detail-meta">
          <TaskMetaPerson userId={selectedTask.authorId} person={personById(selectedTask.authorId)} label="Постановщик" token={props.token} />
          <TaskMetaPerson userId={selectedTask.assigneeId} person={personById(selectedTask.assigneeId)} label="Ответственный" token={props.token} />
          <div className="task-deadline-meta"><Calendar24Regular /><span className="task-meta-copy"><small>Срок</small><strong>{taskDeadlineLabel(selectedTask)}</strong>{(canExtendDeadline || canRequestDeadline) && <Button className="task-deadline-trigger" size="small" appearance="subtle" aria-expanded={extendingDeadline} disabled={deadlineBusy} onClick={() => {
          const base = Math.max(Date.now(), new Date(selectedTask.dueAt!).getTime());
          setExtendedDueAt(localDateTime(new Date(base + 24 * 60 * 60_000).toISOString()));
          setExtendingDeadline(value => !value);
        }}>{canExtendDeadline ? "Продлить срок" : "Запросить продление"}</Button>}</span></div></div>
        {selectedTask.participants.some((participant) => participant.role === "co_assignee") ? <div className="task-detail-co-assignees">
          <span>Соисполнители</span>
          <div className="task-detail-co-assignee-list">{selectedTask.participants.filter((participant) => participant.role === "co_assignee").map((participant) => {
            const person = personById(participant.userId);
            return <EmployeeProfileLink key={participant.userId} userId={participant.userId} personName={person?.name ?? "Сотрудник"}>
              <TaskPersonAvatar person={person} token={props.token} size={24} />
              <span>{person?.name ?? "Сотрудник"}</span>
            </EmployeeProfileLink>;
          })}</div>
        </div> : null}
        </div>
        {pendingDeadline ? <TaskDeadlineDecision key={pendingDeadline.id} task={selectedTask} request={pendingDeadline}
          people={people} canDecide={canChangeDeadline} onDecide={props.onDecideDeadline}
          onResolved={() => lifecycleRef.current?.focus()} /> : null}
        <div className={`detail-section task-review-section status-${selectedTask.status}`}><TaskSectionHeading title="Результат и проверка" help="Исполнитель сдаёт результат постановщику. Постановщик принимает задачу или возвращает её с причиной; оба решения сопровождаются уведомлением." meta={reviewStatusLabel(selectedTask.status)} />
          {selectedTask.status === "awaiting_review" ? <p className="task-review-hint">Результат отправлен. Ожидает решения постановщика.</p> : null}
          {selectedTask.latestReturn && selectedTask.status !== "completed" ? <WorkspaceNotice tone="warning" className="task-return-note"><strong>{returnReasonLabels[selectedTask.latestReturn.reasonCode] ?? "Возвращено на доработку"}</strong>{selectedTask.latestReturn.reasonText ? <p>{selectedTask.latestReturn.reasonText}</p> : null}<small>{formatRussianDateTime(new Date(selectedTask.latestReturn.createdAt))}</small></WorkspaceNotice> : null}
          {selectedTask.resultText ? <div className="task-submitted-result"><small>Переданный результат</small><p>{selectedTask.resultText}</p></div> : null}
          {canSubmitResult ? <div className="task-result-composer">
            <Textarea aria-label="Результат задачи" placeholder="Опишите выполненную работу и добавьте всё, что нужно проверить" value={resultText} onChange={(_, data) => { setResultText(data.value); setResultError(""); }} />
            {resultError ? <span className="task-result-error" role="alert">{resultError}</span> : null}
            <input ref={resultFileInput} hidden type="file" multiple aria-label="Файлы результата" onChange={(event) => void uploadResultFiles(Array.from(event.target.files ?? []))} />
            <Button appearance="secondary" icon={<Attach24Regular />} disabled={resultUploading || reviewBusy} onClick={() => resultFileInput.current?.click()}>{resultUploading ? "Загружаем файлы…" : "Добавить файлы к результату"}</Button>
            <small>Файлы сохраняются в задаче сразу; постановщик увидит их вместе с результатом.</small>
          </div> : null}
        </div>
        <AttachmentPanel attachments={attachments.filter((attachment) => attachment.ownerType === "task" && attachment.ownerId === selectedTask.id)} canUpload={canEdit} dropzone headingAccessory={<TaskHelp title="Вложения">Откройте файл нажатием. Свой файл можно удалить; администратор может удалить любой файл задачи. Количество не ограничено, до 25 МБ на обычный файл.</TaskHelp>} onUpload={(files) => onUploadAttachments(selectedTask, files)} onDownload={onDownloadAttachment}
          canDelete={attachment => attachment.uploadedByUserId === currentUserId || ["admin", "superadmin"].includes(people.find(person => person.id === currentUserId)?.role ?? "")}
          onDelete={props.onDeleteAttachment} />
        <div ref={lifecycleRef} tabIndex={-1} className="task-lifecycle-summary"><span>Статус <TaskHelp title="Статус задачи">Показывает текущий этап. Действия рядом доступны только тем, у кого есть право менять состояние задачи.</TaskHelp></span><Badge appearance="tint" color={selectedTask.status === "completed" ? "success" : selectedTask.status === "overdue" ? "danger" : selectedTask.status === "awaiting_review" ? "warning" : "informative"}>{statusLabels[selectedTask.status]}</Badge>{canEdit && selectedTask.status === "new" ? <Button appearance="subtle" onClick={() => void onChangeStatus(selectedTask.id, "in_progress")}>Начать работу</Button> : canManageParticipants && ["in_progress", "overdue"].includes(selectedTask.status) ? <Button appearance="subtle" onClick={() => void onChangeStatus(selectedTask.id, "cancelled")}>Отменить задачу</Button> : null}</div>
        {canExtendDeadline && extendingDeadline ? <div className="task-deadline-control">
          <div className="task-deadline-editor" role="region" aria-label="Продление срока">
            <label>Новый срок<WorkspaceDateTimePicker ariaLabel="Новый срок задачи" value={extendedDueAt} min={localDateTime(selectedTask.dueAt)} onChange={setExtendedDueAt} disabled={deadlineBusy} /></label>
            <Button appearance="primary" disabled={deadlineBusy} onClick={() => void extendDeadline()}>{deadlineBusy ? "Сохраняем…" : "Сохранить срок"}</Button>
            <Button appearance="subtle" disabled={deadlineBusy} onClick={() => setExtendingDeadline(false)}>Отмена</Button>
          </div>
        </div> : null}
        <ol className="task-journey" aria-label="Маршрут задачи">
          {["Поставлена", "Выполняется", "Проверка", "Принята"].map((label, index) => <li className={index < taskJourneyStep(selectedTask.status) ? "done" : index === taskJourneyStep(selectedTask.status) ? "current" : ""} key={label}><span aria-hidden="true">{index + 1}</span><strong>{label}</strong></li>)}
        </ol>
        {selectedTask.parentTaskId ? <div className="task-parent-link"><span>Подзадача для</span><button type="button" disabled={!selectedParent} onClick={() => { if (selectedParent) setSelectedId(selectedParent.id); }}>{selectedTask.parentTaskTitle ?? selectedParent?.title ?? "родительской задачи"}</button></div> : null}

        {editing ? <fieldset className="task-card-editor" disabled={editBusy} aria-busy={editBusy} aria-label="Редактирование карточки задачи">
          <Input aria-label="Название в карточке" value={editTitle} onChange={(_event, data) => setEditTitle(data.value)} />
          <Textarea aria-label="Описание задачи" value={editDescription} onChange={(_event, data) => setEditDescription(data.value)} />
          <label><span>Проект · необязательно</span><WorkspaceSelect aria-label="Проект задачи" value={editProjectId} disabled={projectsLoading} onChange={(event) => {
            const id = event.target.value;
            setEditProjectId(id);
            setEditProject(projectOptions.find((option) => option.id === id)?.title ?? "Без проекта");
          }}><option value="">Без проекта</option>
            {editProjectId === "__legacy__" ? <option value="__legacy__">{interfaceMessage("Ранее: {0}", [editProject])}</option> : null}
            {editProjectId && editProjectId !== "__legacy__" && !projectOptions.some((option) => option.id === editProjectId)
              ? <option value={editProjectId}>{interfaceMessage("{0} · недоступен для нового выбора", [editProject])}</option> : null}
            {projectOptions.map((option) => <option key={option.id} value={option.id}>{option.code} · {option.title}</option>)}
          </WorkspaceSelect>{projectsError ? <small role="alert">{projectsError}</small> : null}</label>
          <TaskPlanPicker token={props.token} plans={plans} loading={plansLoading} error={plansError}
            onRetry={() => setPlansRevision(current => current + 1)}
            value={editPlanIds ?? plans.filter(plan => plan.taskIds.includes(selectedTask.id)).map(plan => plan.id)}
            onChange={setEditPlanIds} disabled={editBusy} readOnly={!canManageParticipants} />
          <div className="task-people-scope-field"><span>Ответственный</span>{departments ? <EmployeeScopeSwitch value={editAssigneeScope} onChange={(next) => { setEditAssigneeScope(next); setEditAssigneeId(""); }} label="Группа ответственных" /> : null}<WorkspaceSelect aria-label="Ответственный задачи" value={editAssigneeId} onChange={(event) => setEditAssigneeId(event.target.value)}><option value="">Выберите сотрудника</option>{people.filter((person) => inEmployeeScope(person, editAssigneeScope)).map((person) => <option translate="no" key={person.id} value={person.id}>{person.name}</option>)}</WorkspaceSelect></div>
          <label><span>Приоритет</span><WorkspaceSelect aria-label="Приоритет задачи" variant="priority" value={editPriority} onChange={(event) => setEditPriority(event.target.value as WorkspaceTask["priority"])}><option value="low">Низкий</option><option value="normal">Обычный</option><option value="high">Высокий</option><option value="urgent">Срочный</option></WorkspaceSelect></label>
          <label><span>Срок</span><WorkspaceDateTimePicker ariaLabel="Срок задачи" value={editDueAt} onChange={setEditDueAt} disabled={!canChangeDeadline || editBusy} />{!canChangeDeadline ? <small>Срок меняет постановщик. Исполнитель может запросить продление.</small> : null}</label>
          {editError && <WorkspaceNotice tone="error" role="alert">{editError}</WorkspaceNotice>}
          <div className="task-editor-actions"><Button appearance="primary" disabled={editBusy} onClick={() => void saveTask()}>{editBusy ? "Сохраняем…" : "Сохранить карточку"}</Button><Button appearance="subtle" disabled={editBusy} onClick={() => setEditing(false)}>Отмена</Button></div>
        </fieldset> : null}


        {!editing ? <div className="detail-section task-description-section"><TaskSectionHeading title="Описание" help="Здесь указаны цель и условия задачи. Изменить их можно через действие «Редактировать карточку», если у вас есть право редактирования." /><p>{selectedTask.description || "Описание пока не добавлено."}</p></div> : null}

        <div className="detail-section task-comments-section"><TaskSectionHeading title="Комментарии" help="Обсуждение задачи доступно её участникам по действующим правам. Комментарий сохранится в истории задачи и будет виден коллегам с доступом." meta={selectedTask.comments.length} /><div className="task-comment-list">{selectedTask.comments.map((comment) => <div className="task-comment" key={comment.id}><EmployeeProfileLink userId={comment.authorUserId} personName={personById(comment.authorUserId)?.name ?? "Сотрудник"}><TaskPersonAvatar person={personById(comment.authorUserId)} token={props.token} size={28} /></EmployeeProfileLink><span><EmployeeProfileLink userId={comment.authorUserId} personName={personById(comment.authorUserId)?.name ?? "Сотрудник"}><strong>{personById(comment.authorUserId)?.name}</strong></EmployeeProfileLink><small>{formatRussianDateTime(new Date(comment.createdAt))}</small><p translate="no">{comment.body}</p>{onReactToComment ? <FeedReactions reactions={comment.reactions ?? []} disabled={false} currentUserId={currentUserId} onToggle={(emoji, reacted) => void onReactToComment(selectedTask, comment.id, emoji, reacted)} /> : null}</span></div>)}</div><div className="task-comment-composer"><Textarea aria-label="Новый комментарий" placeholder="Написать комментарий" value={commentBody} onChange={(_event, data) => setCommentBody(data.value)} /><Button appearance="primary" onClick={() => void addComment()} disabled={!commentBody.trim()}>Отправить</Button></div></div>
        <TaskHistory key={selectedTask.id} token={props.token} taskId={selectedTask.id} revision={selectedTask} />
        <div className="task-secondary-settings">
          <Button appearance="subtle" aria-expanded={settingsTaskId === selectedTask.id} aria-controls={settingsId}
            onClick={() => setSettingsTaskId(settingsTaskId === selectedTask.id ? "" : selectedTask.id)}>
            Команда и настройки задачи <span aria-hidden="true">{settingsTaskId === selectedTask.id ? "−" : "+"}</span>
          </Button>
          <div id={settingsId} className="task-secondary-settings-content" hidden={settingsTaskId !== selectedTask.id}>
        <div className="detail-section task-participants-section"><TaskSectionHeading title="Участники" help="Ответственный выполняет задачу; соисполнители помогают с результатом, наблюдатели следят за ходом работы. Состав участников меняет постановщик или уполномоченный сотрудник." meta={selectedTask.participants.length + 1} /><div className="participant-list">
          <ParticipantChip person={personById(selectedTask.assigneeId)} label="Ответственный" token={props.token} />
          {selectedTask.participants.map((participant) => <ParticipantChip key={`${participant.userId}-${participant.role}`} person={personById(participant.userId)} label={participant.role === "co_assignee" ? "Соисполнитель" : "Наблюдатель"} token={props.token} onRemove={canManageParticipants ? () => void onRemoveParticipant(selectedTask, participant.userId) : undefined} />)}
        </div>{canManageParticipants ? <div className="inline-task-form">{departments ? <EmployeeScopeSwitch value={participantScope} onChange={(next) => { setParticipantScope(next); setParticipantId(""); }} label="Группа новых участников" /> : null}<WorkspaceSelect aria-label="Новый участник" value={participantId} onChange={(event) => setParticipantId(event.target.value)}><option value="">Выберите сотрудника</option>{people.filter((person) => inEmployeeScope(person, participantScope) && person.id !== selectedTask.assigneeId && !selectedTask.participants.some((item) => item.userId === person.id)).map((person) => <option translate="no" key={person.id} value={person.id}>{person.name}</option>)}</WorkspaceSelect><WorkspaceSelect aria-label="Роль участника" value={participantRole} onChange={(event) => setParticipantRole(event.target.value as TaskParticipantRole)}><option value="co_assignee">Соисполнитель</option><option value="observer">Наблюдатель</option></WorkspaceSelect><Button appearance="secondary" onClick={() => void addParticipant()} disabled={!participantId}>Добавить</Button></div> : null}</div>

        {!editing && <div className="detail-section task-plan-links"><TaskSectionHeading title="Планы" help="Задача может входить в несколько планов. Связи меняет постановщик или уполномоченный сотрудник." meta={plans.filter((plan) => plan.taskIds.includes(selectedTask.id)).length} />
          {plansLoading ? <LoadingSkeleton layout="lines" rows={3} label="Загружаем планы…" /> : plansError ? <WorkspaceNotice tone="error" className="task-plan-error" role="alert">{plansError}</WorkspaceNotice> : <>
            <ul>{plans.filter((plan) => plan.taskIds.includes(selectedTask.id)).map((plan) => <li key={plan.id}><span>{plan.title}</span>{canManageParticipants ? <Button appearance="subtle" size="small" disabled={planLinkBusy} aria-label={interfaceMessage("Убрать задачу из плана {0}", [plan.title])} onClick={() => void changePlanLink(plan.id, selectedTask.id, false)}>Убрать</Button> : null}</li>)}</ul>
            {canManageParticipants && plans.some((plan) => !plan.taskIds.includes(selectedTask.id)) ? <div className="inline-task-form"><WorkspaceSelect aria-label="Добавить задачу в план" value={planChoice} onChange={(event) => setPlanChoice(event.target.value)}><option value="">Выберите план</option>{plans.filter((plan) => !plan.taskIds.includes(selectedTask.id)).map((plan) => <option key={plan.id} value={plan.id}>{plan.title}</option>)}</WorkspaceSelect><Button appearance="secondary" disabled={!planChoice || planLinkBusy} onClick={() => void changePlanLink(planChoice, selectedTask.id, true)}>Привязать</Button></div> : null}
            {!plans.some((plan) => plan.taskIds.includes(selectedTask.id)) ? <p className="task-section-empty">План пока не назначен.</p> : null}
          </>}
          {planLinkError ? <WorkspaceNotice tone="error" className="task-plan-error" role="alert">{planLinkError}</WorkspaceNotice> : null}
        </div>}


        <div className="detail-section task-subtasks-section"><TaskSectionHeading title="Подзадачи" help="Большую задачу можно разбить на отдельные шаги с собственным исполнителем и сроком. Открытая подзадача блокирует окончательное принятие родительской задачи." meta={`${selectedSubtasks.filter((task) => task.status === "completed").length}/${selectedSubtasks.length}`} />
          {!selectedSubtasks.length ? <p className="task-section-empty">Пока нет отдельных шагов. Добавьте подзадачу, если работу нужно разделить.</p> : null}
          <div className="task-subtask-list">{selectedSubtasks.map((task) => <button type="button" className="task-subtask-row" key={task.id} onClick={() => setSelectedId(task.id)}><span><strong translate="no">{task.title}</strong><small><EmployeeProfileLink userId={task.assigneeId} personName={personById(task.assigneeId)?.name ?? "Сотрудник"}>{personById(task.assigneeId)?.name ?? "Сотрудник"}</EmployeeProfileLink> · {task.dueLabel}</small></span><Badge appearance="tint" color={task.status === "completed" ? "success" : task.status === "overdue" ? "danger" : "informative"}>{statusLabels[task.status]}</Badge></button>)}</div>
          {canEdit && selectedTask.status !== "completed" && selectedTask.status !== "cancelled" ? creatingSubtask ? <div className="task-card-editor subtask-create-form" role="region" aria-label="Новая подзадача"><Input autoFocus aria-label="Название подзадачи" placeholder="Что нужно сделать?" value={subtaskTitle} onChange={(_, data) => setSubtaskTitle(data.value)} /><div className="task-people-scope-field"><span>Исполнитель</span>{departments ? <EmployeeScopeSwitch value={subtaskAssigneeScope} onChange={(next) => { setSubtaskAssigneeScope(next); setSubtaskAssigneeId(""); }} label="Группа исполнителей подзадачи" /> : null}<WorkspaceSelect aria-label="Исполнитель подзадачи" value={subtaskAssigneeId} onChange={(event) => setSubtaskAssigneeId(event.target.value)}><option value="">Выберите сотрудника</option>{people.filter((person) => inEmployeeScope(person, subtaskAssigneeScope)).map((person) => <option translate="no" key={person.id} value={person.id}>{person.name}</option>)}</WorkspaceSelect></div><label><span>Срок</span><WorkspaceDateTimePicker ariaLabel="Срок подзадачи" value={subtaskDueAt} onChange={setSubtaskDueAt} /></label><div className="task-editor-actions"><Button appearance="primary" onClick={() => void createSubtask()} disabled={!subtaskTitle.trim() || !subtaskAssigneeId}>Создать подзадачу</Button><Button appearance="subtle" onClick={() => setCreatingSubtask(false)}>Отмена</Button></div></div> : <Button appearance="subtle" icon={<Add24Regular />} onClick={() => { setSubtaskAssigneeId(selectedTask.assigneeId); setSubtaskAssigneeScope(employeeScope(people.find((person) => person.id === selectedTask.assigneeId)?.departmentId, departments ?? [])); setCreatingSubtask(true); }}>Добавить подзадачу</Button> : null}
        </div>

        <div className="detail-section task-checklist-section"><TaskSectionHeading title="Чек-лист" help="Отмечайте выполненные пункты по мере работы. Прогресс показывает число готовых шагов; пункты можно добавлять и удалять, пока задача редактируется." meta={`${selectedTask.checklistDone}/${selectedTask.checklistTotal}`} /><div className="task-checklist-progress"><ProgressBar aria-label="Выполнено пунктов чек-листа" value={selectedTask.checklistTotal ? selectedTask.checklistDone / selectedTask.checklistTotal : 0} /><small>{selectedTask.checklistTotal === 0 ? "Добавьте первый шаг" : selectedTask.checklistDone === selectedTask.checklistTotal ? "Все шаги выполнены" : interfaceMessage("Осталось {0}", [selectedTask.checklistTotal - selectedTask.checklistDone])}</small></div><div className="checklist-items">{selectedTask.checklist.map((item, index) => <div className={`checklist-row${item.isCompleted ? " is-complete" : ""}`} key={item.id}><span className="checklist-step" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span><Checkbox checked={item.isCompleted} disabled={!canEdit} label={item.title} onChange={(_event, data) => void onToggleChecklistItem(selectedTask, item.id, data.checked === true)} />{canEdit ? <button aria-label={interfaceMessage("Удалить пункт {0}", [item.title])} onClick={() => void onDeleteChecklistItem(selectedTask, item.id)} type="button"><Delete24Regular /></button> : null}</div>)}</div>{!selectedTask.checklist.length ? <p className="task-section-empty">Начните с первого небольшого шага.</p> : null}{canEdit ? <div className="inline-task-form"><Input aria-label="Новый пункт чек-листа" placeholder="Добавить пункт" value={checklistTitle} onChange={(_event, data) => setChecklistTitle(data.value)} /><Button appearance="secondary" onClick={() => void addChecklistItem()} disabled={!checklistTitle.trim()}>Добавить</Button></div> : null}</div>

        <div className="detail-section task-dependencies-section"><TaskSectionHeading title="Зависимости" help="Связь «Блокирует» не позволит сдать результат, пока связанная задача не завершена. Информационная связь нужна только для контекста." meta={selectedTask.dependencies.length} />{selectedTask.dependencies.map((dependency) => <div className="dependency-row" key={dependency.dependsOnTaskId}><span><strong>{dependency.title}</strong><small>{dependency.dependencyKind === "blocks" ? "Блокирует выполнение" : "Связанная задача"}</small></span><Badge appearance="tint" color={dependency.status === "completed" ? "success" : "warning"}>{statusLabels[dependency.status]}</Badge>{canEdit ? <button aria-label={interfaceMessage("Убрать зависимость {0}", [dependency.title])} onClick={() => void onRemoveDependency(selectedTask, dependency.dependsOnTaskId)} type="button">×</button> : null}</div>)}{canEdit ? <div className="inline-task-form"><WorkspaceSelect aria-label="Зависимая задача" value={dependencyId} onChange={(event) => setDependencyId(event.target.value)}><option value="">Выберите задачу</option>{tasks.filter((task) => task.id !== selectedTask.id && !selectedTask.dependencies.some((item) => item.dependsOnTaskId === task.id)).map((task) => <option translate="no" key={task.id} value={task.id}>{task.title}</option>)}</WorkspaceSelect><WorkspaceSelect aria-label="Тип зависимости" value={dependencyKind} onChange={(event) => setDependencyKind(event.target.value as "blocks" | "relates")}><option value="blocks">Блокирует</option><option value="relates">Связана</option></WorkspaceSelect><Button appearance="secondary" onClick={() => void addDependency()} disabled={!dependencyId}>Связать</Button></div> : null}</div>

        <div className="detail-section task-cycle-section">
          <div className="detail-section-line">
            <div className="task-section-heading"><h3>Повторение</h3><TaskHelp title="Повторение">Правило автоматически создаёт следующую задачу по расписанию. Готовность и комментарии текущей задачи в новую не копируются.</TaskHelp></div>
            {canEdit ? <span className="cycle-actions"><Button appearance="subtle" onClick={startCycleEditing}>{selectedTask.cycle ? "Настроить" : "Добавить цикл"}</Button>{selectedTask.cycle ? <Button appearance="subtle" onClick={() => void toggleCycle()}>{selectedTask.cycle.isEnabled ? "Отключить" : "Включить"}</Button> : null}</span> : null}
          </div>
          {selectedTask.cycle ? <div className={`cycle-summary ${selectedTask.cycle.isEnabled ? "" : "disabled"}`}><span><strong>{selectedTask.cycle.isEnabled ? "" : "Отключено · "}{cycleLabel(selectedTask.cycle)}</strong><small>{interfaceMessage("Следующая задача: {0}", [selectedTask.cycle.nextRunAt ? formatRussianDateTime(new Date(selectedTask.cycle.nextRunAt)) : "не запланирована"])}</small></span></div> : <p>Задача не повторяется.</p>}
          {cycleEditing ? <div className="cycle-form">
            <div className="cycle-form-main">
              <label><span>Правило</span><WorkspaceSelect aria-label="Период повторения" value={cycleKind} onChange={(event) => setCycleKind(event.target.value as typeof cycleKind)}><option value="daily">Каждые несколько дней</option><option value="weekly">Каждые несколько недель</option><option value="monthly">Каждые несколько месяцев</option><option value="calendar">Выбранные дни календаря</option></WorkspaceSelect></label>
              {cycleKind !== "calendar" ? <label><span>Интервал</span><Input aria-label="Интервал повторения" type="number" min={1} value={cycleInterval} onChange={(_event, data) => setCycleInterval(data.value)} /></label> : null}
              <label><span>Время ближайшего запуска</span><WorkspaceDateTimePicker ariaLabel="Следующее повторение" value={cycleNextRun} onChange={setCycleNextRun} /></label>
            </div>
            {cycleKind === "calendar" ? <fieldset className="cycle-calendar-rule"><legend>Календарное правило</legend><WorkspaceSelect aria-label="Тип календарного правила" value={cycleCalendarRule} onChange={(event) => setCycleCalendarRule(event.target.value as typeof cycleCalendarRule)}><option value="weekdays">Дни недели</option><option value="month_days">Числа месяца</option></WorkspaceSelect>{cycleCalendarRule === "weekdays" ? <div className="cycle-weekday-picker">{["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((label, day) => <label key={label}><input type="checkbox" checked={cycleWeekdays.includes(day)} onChange={() => setCycleWeekdays((current) => current.includes(day) ? current.filter((item) => item !== day) : [...current, day].sort())} /><span>{label}</span></label>)}</div> : <label className="cycle-month-days"><span>Числа через запятую</span><Input aria-label="Числа месяца" placeholder="Например: 1, 10, 25" value={cycleMonthDays} onChange={(_event, data) => setCycleMonthDays(data.value)} /></label>}</fieldset> : null}
            <div className="task-editor-actions"><Button appearance="primary" onClick={() => void saveCycle()}>Сохранить цикл</Button><Button appearance="subtle" onClick={() => setCycleEditing(false)}>Отмена</Button></div>
          </div> : null}
        </div>


        <div className="detail-section task-efficiency-actions">
          <TaskSectionHeading title="Как учитывается срок" help="Это не настройка дедлайна, а объяснение показателя своевременного выполнения. Сдача до срока учитывается каждому исполнителю; возврат на доработку снимает зачёт до новой сдачи. Перенос срока после просрочки не стирает уже зафиксированное опоздание. Исключить задачу из расчёта может постановщик или уполномоченный сотрудник с указанием причины." meta="EFF-2.0" />
          <p><strong>{selectedTask.efficiencyExcluded ? "Исключена из расчёта." : "Учитывается в сроках."}</strong> Показатель проверяет, сдан ли результат вовремя. Зачёт получают основной исполнитель и соисполнители; после возврата результат нужно сдать заново.</p>
          {canManageParticipants ? <div className="task-editor-actions">{selectedTask.efficiencyExcluded
            ? <Button appearance="subtle" onClick={() => setEfficiencyAction("include")}>Снова учитывать задачу</Button>
            : <Button appearance="subtle" onClick={() => { setEfficiencyAction("exclude"); setEfficiencyReason("external_dependency"); }}>Исключить из расчёта</Button>}</div> : null}
        {efficiencyAction ? <div className="task-card-editor efficiency-action-form" role="region" aria-label={efficiencyAction === "exclude" ? "Исключение из расчёта" : "Возврат в расчёт"}>{efficiencyAction !== "include" ? <label><span>Причина</span><WorkspaceSelect aria-label="Причина действия эффективности" value={efficiencyReason} onChange={(event) => setEfficiencyReason(event.target.value as typeof efficiencyReason)}><option value="external_dependency">Внешняя зависимость</option><option value="requirements_changed">Требования изменились</option><option value="cancelled">Задача отменена</option><option value="duplicate">Дубликат</option><option value="other">Другая причина</option></WorkspaceSelect></label> : <p>Задача снова будет учитываться по зафиксированным срокам и событиям.</p>}{efficiencyAction !== "include" ? <Textarea aria-label="Пояснение причины" placeholder={efficiencyReason === "other" ? "Обязательное пояснение" : "Дополнительное пояснение"} value={efficiencyReasonText} onChange={(_, data) => setEfficiencyReasonText(data.value)} /> : null}<div className="task-editor-actions"><Button appearance="primary" onClick={() => void submitEfficiencyAction()}>Подтвердить</Button><Button appearance="subtle" onClick={() => setEfficiencyAction("")}>Отмена</Button></div></div> : null}</div>
        </div></div>
        <div className="detail-footer">
          {canDelete ? <Button className="task-delete-button" appearance="secondary" icon={<Delete24Regular />} disabled={deleting || reviewBusy} onClick={() => void deleteSelectedTask()}>{deleting ? "Удаление…" : "Удалить задачу"}</Button> : null}
          {canReviewResult ? <Button {...returnFocusTarget} appearance="secondary" disabled={reviewBusy} onClick={() => setReturnDialogOpen(true)}>Вернуть на доработку</Button> : null}
          {canReopenTask ? <Button {...returnFocusTarget} appearance="secondary" disabled={reviewBusy} onClick={() => setReturnDialogOpen(true)}>Вернуть в работу</Button> : null}
          {canAcceptResult ? <Button appearance="primary" disabled={reviewBusy} onClick={() => void acceptResult()}>{reviewBusy ? "Сохранение…" : "Утвердить результат"}</Button> : null}
          {canSubmitResult && !canReviewResult ? <Button appearance="primary" disabled={reviewBusy || resultUploading || !resultText.trim()} onClick={() => void submitResult()}>{reviewBusy ? "Отправка…" : "Завершить и отправить на проверку"}</Button> : null}
        </div>
      </aside>{renderTaskChat(selectedTask)}</div>
        <TaskReturnDialog key={`${selectedTask.id}:${selectedTask.status}`} open={detailOpen && returnDialogOpen && (canReviewResult || canReopenTask)}
          reopen={canReopenTask}
          taskTitle={selectedTask.title} onClose={() => setReturnDialogOpen(false)}
          onSubmit={returnForRevision} />
        <Dialog open={detailOpen && canRequestDeadline && extendingDeadline}
          onOpenChange={(_event, data) => { if (!data.open && !deadlineBusy) setExtendingDeadline(false); }}>
          <DialogSurface className="task-deadline-request-dialog" aria-busy={deadlineBusy}>
            <DialogBody>
              <DialogTitle action={{ className: "task-deadline-request-close", children:
                <Button appearance="subtle" shape="circular" icon={<Dismiss24Regular />}
                  aria-label="Закрыть запрос продления" disabled={deadlineBusy}
                  onClick={() => setExtendingDeadline(false)} /> }}>
                Запросить продление срока
              </DialogTitle>
              <DialogContent>
                <section className="task-deadline-request-fields" role="region" aria-label="Запрос продления срока">
                  <strong>{selectedTask.title}</strong>
                  <p>Срок изменится после одобрения постановщика.</p>
                  <Field label="Новый срок" required>
                    <WorkspaceDateTimePicker ariaLabel="Новый срок задачи" value={extendedDueAt}
                      min={localDateTime(selectedTask.dueAt)} onChange={setExtendedDueAt} disabled={deadlineBusy} />
                  </Field>
                  <Field label="Причина переноса" required>
                    <Textarea textarea={{ ref: deadlineReasonInput }} aria-label="Причина переноса срока" value={deadlineReason} rows={4}
                      maxLength={2000} disabled={deadlineBusy}
                      onChange={(_event, data) => setDeadlineReason(data.value)} />
                  </Field>
                  {dateError ? <WorkspaceNotice tone="error" role="alert">{dateError}</WorkspaceNotice> : null}
                </section>
              </DialogContent>
              <DialogActions>
                <Button appearance="subtle" disabled={deadlineBusy} onClick={() => setExtendingDeadline(false)}>Отмена</Button>
                <Button appearance="primary" disabled={deadlineBusy} onClick={() => void extendDeadline()}>
                  {deadlineBusy ? "Сохраняем…" : "Отправить постановщику"}
                </Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      </DialogSurface>
      </Dialog> : null}</AnimatePresence>
      <AnimatePresence>{pendingTaskDelete ? <ConfirmActionDialog
        open
        title="Удалить задачу?"
        message={interfaceMessage("Задача «{0}», связанные подзадачи и чат задачи будут удалены без возможности восстановления.", [pendingTaskDelete?.title ?? ""])}
        busy={deleting}
        onCancel={() => setPendingTaskDelete(undefined)}
        onConfirm={confirmTaskDelete}
      /> : null}</AnimatePresence>
    </section>
  );
}

function TaskMetaPerson({ userId, person, label, token }: {
  readonly userId: string;
  readonly person?: WorkspacePerson;
  readonly label: string;
  readonly token?: string;
}) {
  return <EmployeeProfileLink userId={userId} personName={person?.name ?? "Сотрудник"}>
    <span className="task-person-avatar"><TaskPersonAvatar person={person} token={token} size={48} /></span>
    <span className="task-meta-copy"><small>{label}</small><strong>{person?.name ?? "Сотрудник"}</strong></span>
  </EmployeeProfileLink>;
}

function ParticipantChip({ person, label, token, onRemove }: {
  readonly person?: WorkspacePerson;
  readonly label: string;
  readonly token?: string;
  readonly onRemove?: () => void;
}) {
  const interfaceMessage = useInterfaceMessages();
  return <div className={`participant-chip${person?.status && person.status !== "active" ? " workspace-person-inactive" : ""}`}><EmployeeProfileLink userId={person?.id} personName={person?.name ?? "Сотрудник"}><span className="task-person-avatar"><TaskPersonAvatar person={person} token={token} size={32} /></span><span>{person?.name ?? "Сотрудник"}<small>{label}</small></span></EmployeeProfileLink>{onRemove ? <button aria-label={interfaceMessage("Убрать участника {0}", [person?.name ?? ""])} onClick={onRemove} type="button">×</button> : null}</div>;
}
