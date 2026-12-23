import { useInterfaceMessages } from "./useInterfaceLocale";
import { formatRussianDateTime } from "./date-time-format";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import type {
  TaskCycleInput,
  TaskParticipantRole,
  WorkspacePerson,
  WorkspaceDepartment,
  WorkspaceTask,
  WorkspaceTaskCreateInput,
  TaskProjectOption,
  TaskProposalWrite,
  TaskPlan,
} from "@yuksalish/contracts";
import {
  Button,
  Checkbox,
  DialogSurface,
  Textarea,
} from "@fluentui/react-components";
import { Input } from "./WorkspaceInput";
import {
  Add20Regular,
  Calendar20Regular,
  CheckmarkCircle20Regular,
  Delete20Regular,
  People20Regular,
  Search20Regular,
} from "@fluentui/react-icons";
import { WorkspaceDateTimePicker } from "./WorkspaceDateTimePicker";
import { TaskPersonAvatar } from "./TaskPersonAvatar";
import { SlidingSegmented } from "./SlidingSegmented";

import { RecordComposer, RecordSection, RecordSummary } from "./RecordComposer";
import { PersonPicker } from "./PersonPicker";
import { WorkspaceDialog as Dialog } from "./WorkspaceDialog";
import { WorkspaceSelect } from "./WorkspaceSelect";
import { TaskPriorityIcon, taskPriorityLabels } from "./TaskPriority";
import { workspacePlatform } from "./platform-adapter";
import { EmployeeProfileLink } from "./EmployeeProfileLink";
import { DepartmentIcon } from "./DepartmentIcon";
import { employeeScope, type EmployeeScope } from "./employee-scope";
import { assistantLines, assistantResolvedIds } from "./assistant-form-handoff";
import { TaskPlanPicker } from "./TaskPlanPicker";
import { loadTaskProposalContext } from "./workspace-api";

type DraftParticipant = NonNullable<WorkspaceTaskCreateInput["participants"]>[number];
type DraftDependency = NonNullable<WorkspaceTaskCreateInput["dependencies"]>[number];

interface TaskComposerProps {
  readonly open: boolean;
  readonly people: readonly WorkspacePerson[];
  readonly token?: string;
  readonly departments?: readonly WorkspaceDepartment[];
  readonly tasks: readonly WorkspaceTask[];
  readonly projectOptions?: readonly TaskProjectOption[];
  readonly projectsLoading?: boolean;
  readonly projectsError?: string;
  readonly onRetryProjects?: () => void;
  readonly plans?: readonly TaskPlan[];
  readonly plansLoading?: boolean;
  readonly plansError?: string;
  readonly onRetryPlans?: () => void;
  readonly currentUserId: string;
  readonly initialTitle?: string;
  readonly initialDescription?: string;
  readonly initialAssigneeName?: string;
  readonly initialDueAt?: string;
  readonly assistantFields?: Readonly<Record<string, string>>;
  readonly sourceLabel?: string;
  readonly calendarEventId?: string;
  readonly onClose: () => void;
  readonly onPropose?: (payload: TaskProposalWrite) => Promise<void>;
  readonly onSubmit: (
    payload: WorkspaceTaskCreateInput,
  ) => WorkspaceTask | undefined | Promise<WorkspaceTask | undefined>;
}

const cycleLabels: Readonly<Record<TaskCycleInput["scheduleKind"], string>> = {
  daily: "Каждые несколько дней",
  weekly: "Каждые несколько недель",
  monthly: "Каждые несколько месяцев",
  calendar: "По выбранным дням",
};

function dateTimeLabel(value: string): string {
  if (!value) return "Без срока";
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? formatRussianDateTime(date, { dateStyle: "medium", timeStyle: "short" })
    : "Проверьте дату";
}

export function TaskComposer({
  open,
  people,
  token,
  departments = [],
  tasks,
  projectOptions = [],
  projectsLoading = false,
  projectsError = "",
  onRetryProjects,
  plans,
  plansLoading,
  plansError,
  onRetryPlans,
  currentUserId,
  initialTitle = "",
  initialDescription = "",
  initialAssigneeName,
  initialDueAt = "",
  assistantFields = {},
  sourceLabel,
  calendarEventId,
  onClose,
  onSubmit,
  onPropose,
}: TaskComposerProps) {
  const interfaceMessage = useInterfaceMessages();
  const [authorId, setAuthorId] = useState(currentUserId);
  const canPropose = Boolean(onPropose);
  const proposalRequestId = useRef(crypto.randomUUID());
  const needsConsent = canPropose && authorId !== currentUserId;
  const [proposalContext, setProposalContext] = useState<{
    token: string; chairmanAuthorId?: string | null; error?: boolean;
  }>();
  const [contextRevision, setContextRevision] = useState(0);
  const activeProposalContext = proposalContext?.token === token ? proposalContext : undefined;
  const chairmanAuthorId = activeProposalContext?.chairmanAuthorId;
  const assigneeLocked = needsConsent && authorId !== chairmanAuthorId;
  const proposalContextLoading = Boolean(token && canPropose && !activeProposalContext);
  useEffect(() => {
    if (!open || !canPropose || !token) return;
    const request = new AbortController();
    void loadTaskProposalContext(token, request.signal).then(({ chairmanAuthorId }) => {
      if (!request.signal.aborted) setProposalContext({ token, chairmanAuthorId });
    }).catch(() => {
      if (!request.signal.aborted) setProposalContext({ token, error: true });
    });
    return () => request.abort();
  }, [open, canPropose, token, contextRevision]);
  const [title, setTitle] = useState(initialTitle);
  const [description, setDescription] = useState(initialDescription);
  const [projectId, setProjectId] = useState(assistantFields.projectId ?? "");
  const [planIds, setPlanIds] = useState<readonly string[]>([]);
  const [suggestedProject, setSuggestedProject] = useState(assistantFields.project ?? "");
  const [projectTouched, setProjectTouched] = useState(false);
  const [assigneeId, setAssigneeId] = useState(() => {
    if (assistantFields.assigneeId && people.some((person) => person.id === assistantFields.assigneeId
      && (!person.status || person.status === "active"))) return assistantFields.assigneeId;
    if (!initialAssigneeName?.trim()) return currentUserId;
    const tokens = initialAssigneeName.toLocaleLowerCase("ru-RU").split(/[^\p{L}]+/u)
      .filter((word) => word && !["ака", "опа", "aka"].includes(word));
    const matches = people.filter((person) => {
      if (person.status && person.status !== "active") return false;
      const parts = person.name.toLocaleLowerCase("ru-RU").split(/[^\p{L}]+/u);
      return tokens.length > 0 && tokens.every((word) => parts.includes(word));
    });
    // Never silently assign a request for an unknown/ambiguous colleague to the current user.
    return matches.length === 1 ? matches[0]!.id : "";
  });
  const [priority, setPriority] = useState<WorkspaceTask["priority"]>(() =>
    ["low", "normal", "high", "urgent"].includes(assistantFields.priority ?? "")
      ? assistantFields.priority as WorkspaceTask["priority"] : "normal");
  const [dueAt, setDueAt] = useState(initialDueAt);
  const [participants, setParticipants] = useState<readonly DraftParticipant[]>(() => {
    const co = assistantResolvedIds(assistantFields.coAssigneeIds, people).filter((id) => id !== assigneeId);
    const observers = assistantResolvedIds(assistantFields.observerIds, people).filter((id) => id !== assigneeId && !co.includes(id));
    return [...co.map((userId): DraftParticipant => ({ userId, role: "co_assignee" })),
      ...observers.map((userId): DraftParticipant => ({ userId, role: "observer" }))];
  });
  const [participantId, setParticipantId] = useState("");
  const [participantRole, setParticipantRole] = useState<TaskParticipantRole>("co_assignee");
  const [departmentId, setDepartmentId] = useState("");
  const [teamMode, setTeamMode] = useState<"people" | "departments">("people");
  const [teamScope, setTeamScope] = useState<EmployeeScope>("central");
  const [teamSearch, setTeamSearch] = useState("");
  const [checklist, setChecklist] = useState<readonly string[]>(assistantLines(assistantFields.checklist));
  const [checklistTitle, setChecklistTitle] = useState("");
  const [dependencies, setDependencies] = useState<readonly DraftDependency[]>([]);
  const [dependencyId, setDependencyId] = useState("");
  const [dependencyKind, setDependencyKind] = useState<"blocks" | "relates">("blocks");
  const [repeatEnabled, setRepeatEnabled] = useState(false);
  const [cycleKind, setCycleKind] = useState<TaskCycleInput["scheduleKind"]>("weekly");
  const [cycleInterval, setCycleInterval] = useState("1");
  const [cycleNextRun, setCycleNextRun] = useState("");
  const [cycleCalendarRule, setCycleCalendarRule] = useState<"weekdays" | "month_days">("weekdays");
  const [cycleWeekdays, setCycleWeekdays] = useState<readonly number[]>([0]);
  const [cycleMonthDays, setCycleMonthDays] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const draftKey = `task:${currentUserId}`;
  const persistDraft = !initialTitle && !initialDescription && !sourceLabel && !Object.keys(assistantFields).length;
  const draftReady = useRef(false);
  const draftEdited = useRef(false);

  useEffect(() => {
    const bridge = workspacePlatform;
    if (!persistDraft) return;
    let active = true;
    void bridge.loadDraft(draftKey).then((saved) => {
      if (!active || draftEdited.current || !saved) return;
      try {
        const value = JSON.parse(saved) as Record<string, unknown>;
        if (typeof value.title === "string") setTitle(value.title);
        if (typeof value.description === "string") setDescription(value.description);
        if (typeof value.projectId === "string") setProjectId(value.projectId);
        if (Array.isArray(value.planIds)) setPlanIds(value.planIds.filter((id): id is string => typeof id === "string"));
        if (typeof value.project === "string") setSuggestedProject(value.project);
        if (typeof value.projectTouched === "boolean") setProjectTouched(value.projectTouched);
        if (typeof value.assigneeId === "string") setAssigneeId(value.assigneeId);
        if (canPropose && typeof value.authorId === "string") setAuthorId(value.authorId);
        if (["low", "normal", "high", "urgent"].includes(String(value.priority))) setPriority(value.priority as WorkspaceTask["priority"]);
        if (typeof value.dueAt === "string") setDueAt(value.dueAt);
        if (Array.isArray(value.participants)) setParticipants(value.participants as DraftParticipant[]);
        if (Array.isArray(value.checklist)) setChecklist(value.checklist as string[]);
        if (Array.isArray(value.dependencies)) setDependencies(value.dependencies as DraftDependency[]);
        if (typeof value.repeatEnabled === "boolean") setRepeatEnabled(value.repeatEnabled);
        if (["daily", "weekly", "monthly", "calendar"].includes(String(value.cycleKind))) setCycleKind(value.cycleKind as TaskCycleInput["scheduleKind"]);
        if (typeof value.cycleInterval === "string") setCycleInterval(value.cycleInterval);
        if (typeof value.cycleNextRun === "string") setCycleNextRun(value.cycleNextRun);
        if (value.cycleCalendarRule === "weekdays" || value.cycleCalendarRule === "month_days") setCycleCalendarRule(value.cycleCalendarRule);
        if (Array.isArray(value.cycleWeekdays)) setCycleWeekdays(value.cycleWeekdays as number[]);
        if (typeof value.cycleMonthDays === "string") setCycleMonthDays(value.cycleMonthDays);
        void bridge.clearDraft(draftKey).catch(() => undefined);
      } catch { /* A damaged local draft must not block task creation. */ }
    }).catch(() => undefined).finally(() => { draftReady.current = true; });
    return () => { active = false; };
  }, [draftKey, persistDraft, canPropose]);

  useEffect(() => {
    if (!persistDraft || !draftReady.current || !draftEdited.current) return;
    const snapshot = JSON.stringify({
      title, description, projectId, planIds, project: suggestedProject, projectTouched,
      assigneeId, authorId, priority, dueAt, participants,
      checklist, dependencies, repeatEnabled, cycleKind, cycleInterval,
      cycleNextRun, cycleCalendarRule, cycleWeekdays, cycleMonthDays,
    });
    const save = () => { void workspacePlatform.saveDraft(draftKey, snapshot).catch(() => undefined); };
    const timer = window.setTimeout(() => {
      save();
    }, 350);
    window.addEventListener("yuksalish:prepare-web-update", save);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("yuksalish:prepare-web-update", save);
    };
  }, [draftKey, persistDraft, title, description, projectId, planIds, suggestedProject, projectTouched,
    assigneeId, authorId, priority, dueAt, participants,
    checklist, dependencies, repeatEnabled, cycleKind, cycleInterval, cycleNextRun,
    cycleCalendarRule, cycleWeekdays, cycleMonthDays]);

  const peopleById = useMemo(
    () => new Map(people.map((person) => [person.id, person])),
    [people],
  );
  const tasksById = useMemo(
    () => new Map(tasks.map((task) => [task.id, task])),
    [tasks],
  );
  const effectiveAssigneeId = assigneeLocked ? currentUserId : assigneeId;
  const assignee = peopleById.get(effectiveAssigneeId);
  const suggestedMatches = suggestedProject && !projectTouched && !projectId
    ? projectOptions.filter((option) => [option.title, option.code].some((value) =>
      value.toLocaleLowerCase("ru") === suggestedProject.trim().toLocaleLowerCase("ru")))
    : [];
  const selectedProject = projectOptions.find((option) => option.id === projectId)
    ?? (suggestedMatches.length === 1 ? suggestedMatches[0] : undefined);
  const visibleProjectId = projectId || selectedProject?.id || "";
  const activePeople = people.filter((person) => !person.status || person.status === "active");
  const availableParticipants = activePeople.filter(
    (person) =>
      person.id !== effectiveAssigneeId
      && !participants.some((participant) => participant.userId === person.id),
  );
  const teamQuery = teamSearch.trim().toLocaleLowerCase("ru");
  const filteredTeamPeople = availableParticipants.filter((person) =>
    employeeScope(person.departmentId, departments) === teamScope
    && `${person.name} ${person.jobTitle ?? ""}`.toLocaleLowerCase("ru").includes(teamQuery),
  );
  const filteredTeamDepartments = departments.filter((department) =>
    employeeScope(department.id, departments) === teamScope
    && department.assignedUsersCount > 0
    && `${department.name} ${department.code}`.toLocaleLowerCase("ru").includes(teamQuery),
  );
  const selectedDepartment = departments.find((department) => department.id === departmentId);
  const availableDependencies = tasks.filter(
    (task) => !dependencies.some((dependency) => dependency.dependsOnTaskId === task.id),
  );

  const addParticipant = () => {
    if (!participantId || participantId === effectiveAssigneeId) return;
    setParticipants((current) => [
      ...current.filter((participant) => participant.userId !== participantId),
      { userId: participantId, role: participantRole },
    ]);
    setParticipantId("");
  };

  const addDepartment = (asResponsible = false) => {
    if (asResponsible && assigneeLocked) return;
    const department = departments.find((item) => item.id === departmentId);
    if (!department) return;
    const activeIds = (department.memberIds ?? []).filter((id) => activePeople.some((person) => person.id === id));
    if (!activeIds.length) { setError("В этом отделе пока нет активных сотрудников."); return; }
    const coordinatorId = asResponsible
      ? (department.leadUserId && activeIds.includes(department.leadUserId) ? department.leadUserId : activeIds[0]!)
      : effectiveAssigneeId;
    if (asResponsible) setAssigneeId(coordinatorId);
    setParticipants((current) => {
      const next = new Map(current.map((item) => [item.userId, item]));
      for (const userId of activeIds) if (userId !== coordinatorId) next.set(userId, { userId, role: asResponsible ? "co_assignee" : participantRole });
      next.delete(coordinatorId);
      return [...next.values()];
    });
    setDepartmentId(""); setError("");
  };

  const addChecklistItem = () => {
    const value = checklistTitle.trim();
    if (!value) return;
    setChecklist((current) => [...current, value]);
    setChecklistTitle("");
  };

  const addDependency = () => {
    if (!dependencyId) return;
    setDependencies((current) => [
      ...current.filter((dependency) => dependency.dependsOnTaskId !== dependencyId),
      { dependsOnTaskId: dependencyId, dependencyKind },
    ]);
    setDependencyId("");
  };

  const buildCycle = (): TaskCycleInput | undefined => {
    if (!repeatEnabled) return undefined;
    const interval = Number(cycleInterval);
    const monthDays = [...new Set(
      cycleMonthDays.split(/[\s,;]+/).filter(Boolean).map(Number),
    )].filter((day) => Number.isInteger(day) && day >= 1 && day <= 31)
      .sort((left, right) => left - right);
    return {
      title: title.trim(),
      scheduleKind: cycleKind,
      interval,
      calendarRule: cycleKind === "calendar" ? cycleCalendarRule : null,
      weekdays: cycleKind === "calendar" && cycleCalendarRule === "weekdays"
        ? cycleWeekdays
        : [],
      monthDays: cycleKind === "calendar" && cycleCalendarRule === "month_days"
        ? monthDays
        : [],
      timezone: "Asia/Tashkent",
      nextRunAt: cycleNextRun ? new Date(cycleNextRun).toISOString() : null,
      isEnabled: true,
    };
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || (needsConsent && proposalContextLoading)) return;
    if (!title.trim()) {
      setError("Укажите название задачи.");
      return;
    }
    if (!effectiveAssigneeId) {
      setError("Выберите ответственного сотрудника.");
      return;
    }
    if (dueAt) {
      const dueTime = new Date(dueAt).getTime();
      if (!Number.isFinite(dueTime)) {
        setError("Проверьте срок задачи.");
        return;
      }
      if (dueTime <= Date.now()) {
        setError("Для новой задачи укажите будущий срок.");
        return;
      }
    }
    if (repeatEnabled) {
      const interval = Number(cycleInterval);
      if (!Number.isInteger(interval) || interval < 1 || interval > 365) {
        setError("Интервал повторения должен быть от 1 до 365.");
        return;
      }
      if (cycleNextRun && new Date(cycleNextRun).getTime() <= Date.now()) {
        setError("Ближайшее повторение должно быть в будущем.");
        return;
      }
      if (
        cycleKind === "calendar"
        && cycleCalendarRule === "weekdays"
        && cycleWeekdays.length === 0
      ) {
        setError("Выберите хотя бы один день недели.");
        return;
      }
      if (
        cycleKind === "calendar"
        && cycleCalendarRule === "month_days"
        && !cycleMonthDays.split(/[\s,;]+/).some((value) => {
          const day = Number(value);
          return Number.isInteger(day) && day >= 1 && day <= 31;
        })
      ) {
        setError("Укажите хотя бы одно число месяца от 1 до 31.");
        return;
      }
    }
    setBusy(true);
    setError("");
    try {
      if (projectId && !selectedProject) {
        setError("Выбранный проект больше недоступен. Обновите список или выберите «Без проекта».");
        return;
      }
      const payload: WorkspaceTaskCreateInput = {
        title: title.trim(),
        description: description.trim(),
        project: selectedProject?.title ?? "Без проекта",
        projectId: selectedProject?.id ?? null,
        ...(planIds.length ? { planIds } : {}),
        assigneeId: effectiveAssigneeId,
        calendarEventId,
        priority,
        dueAt: dueAt ? new Date(dueAt).toISOString() : undefined,
        participants: participants.filter((item) => item.userId !== effectiveAssigneeId),
        checklist: checklist.map((item) => ({ title: item })),
        dependencies,
        cycle: buildCycle(),
      };
      if (needsConsent && onPropose) {
        await onPropose({ requestId: proposalRequestId.current, authorUserId: authorId, task: payload });
        if (persistDraft) void workspacePlatform.clearDraft(draftKey).catch(() => undefined);
        onClose();
        return;
      }
      const created = await onSubmit(payload);
      if (created === undefined) {
        setError("Не удалось добавить задачу. Проверьте подключение и повторите.");
      } else if (persistDraft) {
        void workspacePlatform.clearDraft(draftKey).catch(() => undefined);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось добавить задачу. Проверьте подключение и повторите.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(_, data) => { if (!data.open && !busy) onClose(); }}>
      <DialogSurface className="record-composer-dialog task-composer-dialog" aria-labelledby="task-composer-title">
        <form
          className="record-composer task-composer"
          noValidate
          aria-busy={busy}
          onChangeCapture={() => { draftEdited.current = true; }}
          onSubmit={(event) => void submit(event)}
        >
          <RecordComposer
            title="Новая задача"
            titleId="task-composer-title"
            eyebrow="Задачи / Создание"
            busy={busy}
            error={error}
            submitLabel={needsConsent ? "Отправить на подтверждение" : "Добавить задачу"}
            submitDisabled={!title.trim() || !effectiveAssigneeId || (needsConsent && proposalContextLoading)}
            hint={needsConsent ? "Задача появится только после личного подтверждения выбранным постановщиком." : "Задача и все её правила сохранятся одним действием."}
            onClose={onClose}
            aside={(
              <>
                <RecordSummary title="Предварительный просмотр">
                  <div className="task-composer-preview">
                    <span className={`task-priority priority-${priority}`}>
                      <TaskPriorityIcon priority={priority} />
                      {interfaceMessage("{0} приоритет", [taskPriorityLabels[priority]])}
                    </span>
                    <strong>{title.trim() || "Название новой задачи"}</strong>
                    <p>{description.trim() || "Добавьте ожидаемый результат и важные детали."}</p>
                    <dl className="record-summary-facts">
                      {onPropose ? <div><dt>Постановщик</dt><dd>{peopleById.get(authorId)?.name ?? "Выберите сотрудника"}</dd></div> : null}
                      <div><dt>Ответственный</dt><dd>{assignee ? <EmployeeProfileLink userId={assignee.id} personName={assignee.name}>{assignee.name}</EmployeeProfileLink> : "Не выбран"}</dd></div>
                      <div><dt>Проект</dt><dd>{selectedProject?.title ?? "Без проекта"}</dd></div>
                      <div><dt>Планы</dt><dd>{planIds.length ? interfaceMessage("Выбрано: {0}", [planIds.length]) : "Без плана"}</dd></div>
                      <div className="record-summary-deadline"><dt>Срок</dt><dd>{dateTimeLabel(dueAt)}</dd></div>
                    </dl>
                  </div>
                </RecordSummary>
                <RecordSummary title="Что произойдёт">
                  <ul className="task-composer-rule-summary">
                    <li><People20Regular aria-hidden="true" /><span>{needsConsent ? "Сначала постановщик получит заявку. Задача, чат и доступ участников появятся только после одобрения." : "Участники получат доступ к карточке и её чату."}</span></li>
                    <li><CheckmarkCircle20Regular aria-hidden="true" /><span>Готовый результат отправится постановщику на проверку.</span></li>
                    <li><Calendar20Regular aria-hidden="true" /><span>{repeatEnabled ? interfaceMessage("Новая задача будет появляться: {0}.", [cycleLabels[cycleKind].toLocaleLowerCase("ru")]) : "Задача создастся без автоматического повторения."}</span></li>
                  </ul>
                </RecordSummary>
                {sourceLabel ? <RecordSummary title="Источник"><p>{sourceLabel}</p></RecordSummary> : null}
              </>
            )}
          >
            <RecordSection title="Основная информация" description="Опишите результат так, чтобы его можно было однозначно проверить.">
              <div className="record-field-grid">
                <label className="record-field-wide">
                  <span>Название <b aria-hidden="true">*</b></span>
                  <Input
                    autoFocus
                    aria-label="Название задачи"
                    maxLength={240}
                    value={title}
                    onChange={(_, data) => setTitle(data.value)}
                  />
                  <small>{title.length}/240</small>
                </label>
                <label className="record-field-wide">
                  <span>Описание и ожидаемый результат</span>
                  <Textarea
                    aria-label="Описание новой задачи"
                    maxLength={20_000}
                    resize="vertical"
                    value={description}
                    onChange={(_, data) => setDescription(data.value)}
                  />
                </label>
                <label>
                  <span>Проект · необязательно</span>
                  <WorkspaceSelect
                    aria-label="Проект новой задачи"
                    value={visibleProjectId}
                    disabled={projectsLoading}
                    onChange={(event) => { setProjectTouched(true); setProjectId(event.target.value); }}
                  ><option value="">{projectsLoading ? "Загрузка проектов…" : "Без проекта"}</option>
                    {projectId && !selectedProject ? <option value={projectId}>Ранее выбранный проект · недоступен</option> : null}
                    {projectOptions.map((option) => <option key={option.id} value={option.id}>{option.code} · {option.title}</option>)}
                  </WorkspaceSelect>
                  {suggestedProject && !selectedProject && !projectsLoading && !projectsError
                    ? <small>{interfaceMessage("Проект «{0}» не найден в доступных. Выберите его вручную или оставьте задачу без проекта.", [suggestedProject])}</small> : null}
                  {projectsError ? <small role="alert">{projectsError} {onRetryProjects ? <Button type="button" appearance="subtle" onClick={onRetryProjects}>Повторить</Button> : null}</small> : null}
                </label>
                <TaskPlanPicker token={token} plans={plans} loading={plansLoading} error={plansError} onRetry={onRetryPlans}
                  value={planIds} disabled={busy} onChange={ids => { draftEdited.current = true; setPlanIds(ids); }} />
                {onPropose ? <label>
                  <span>Постановщик</span>
                  <PersonPicker label="Постановщик новой задачи" people={activePeople}
                    departments={departments} disabled={busy} value={authorId}
                    onChange={(next) => {
                      setAuthorId(next || currentUserId);
                      if (next && next !== currentUserId && next !== chairmanAuthorId) {
                        setAssigneeId(currentUserId);
                        setParticipants((current) => current.filter((item) => item.userId !== currentUserId));
                      }
                    }} />
                  <small>{assigneeLocked ? "Вы — исполнитель. Выбранный сотрудник должен лично одобрить заявку."
                    : needsConsent ? "Выберите ответственного. Задача появится после одобрения председателем."
                      : "Если выбрать другого человека, ему придёт заявка на подтверждение."}</small>
                  {needsConsent && activeProposalContext?.error ? <small role="status">
                    Не удалось проверить право на выбор ответственного.
                    <Button type="button" appearance="subtle" onClick={() => {
                      setProposalContext(undefined);
                      setContextRevision(current => current + 1);
                    }}>Повторить</Button>
                  </small> : null}
                </label> : null}
                <label>
                  <span>Ответственный <b aria-hidden="true">*</b></span>
                  <PersonPicker
                    label="Ответственный новой задачи"
                    people={activePeople}
                    departments={departments}
                    disabled={busy || assigneeLocked}
                    value={effectiveAssigneeId}
                    onChange={(next) => {
                      setAssigneeId(next);
                      setParticipants((current) => current.filter((item) => item.userId !== next));
                    }}
                  />
                  {initialAssigneeName && !assigneeId && <small>
                    {interfaceMessage("Не удалось однозначно определить «{0}». Выберите сотрудника из списка.", [initialAssigneeName])}
                  </small>}
                </label>
                <label>
                  <span>Срок</span>
                  <WorkspaceDateTimePicker ariaLabel="Срок новой задачи" value={dueAt} onChange={setDueAt} />
                  <small>Для новой задачи можно выбрать только будущее время.</small>
                </label>
                <label>
                  <span>Приоритет</span>
                  <WorkspaceSelect
                    aria-label="Приоритет новой задачи"
                    variant="priority"
                    value={priority}
                    onChange={(event) => setPriority(event.target.value as WorkspaceTask["priority"])}
                  >
                    {Object.entries(taskPriorityLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </WorkspaceSelect>
                </label>
              </div>
            </RecordSection>

            <RecordSection collapsible summary={participants.length ? interfaceMessage("Дополнительно: {0}", [participants.length]) : "Добавить соисполнителей и наблюдателей"} title="Команда" description="Добавьте людей или целый отдел к задаче.">
              <div className="task-team-builder">
                <div className="task-team-lead">
                  <TaskPersonAvatar person={assignee} token={token} size={36} fallbackName="Ответственный" />
                  <div><span className="task-team-lead-label">Ответственный за задачу</span><strong>{assignee?.name ?? "Не выбран"}</strong></div>
                  <p>Остальных можно добавить по одному или целым отделом.</p>
                </div>
                <SlidingSegmented className="task-team-modes" role="group" aria-label="Способ добавления участников">
                  <button type="button" aria-pressed={teamMode === "people"} onClick={() => { setTeamMode("people"); setTeamSearch(""); setDepartmentId(""); }}>Сотрудники</button>
                  {departments.length ? <button type="button" aria-pressed={teamMode === "departments"} onClick={() => { setTeamMode("departments"); setTeamSearch(""); setParticipantId(""); }}>Отдел целиком</button> : null}
                </SlidingSegmented>
                <div className="task-team-picker">
                  <div className="task-team-picker-toolbar">
                    <Input contentBefore={<Search20Regular />} aria-label={teamMode === "people" ? "Найти сотрудника для задачи" : "Найти отдел для задачи"} placeholder={teamMode === "people" ? "Имя или должность" : "Название отдела или подразделения"} value={teamSearch} onChange={(_, data) => { setTeamSearch(data.value); setParticipantId(""); setDepartmentId(""); }} />
                    <SlidingSegmented className="task-team-scopes" role="group" aria-label="Контур команды">
                      <button type="button" aria-pressed={teamScope === "central"} onClick={() => { setTeamScope("central"); setParticipantId(""); setDepartmentId(""); }}>Центральный аппарат</button>
                      <button type="button" aria-pressed={teamScope === "regional"} onClick={() => { setTeamScope("regional"); setParticipantId(""); setDepartmentId(""); }}>Регионы</button>
                    </SlidingSegmented>
                  </div>
                  {teamMode === "people" ? <>
                    <div className="task-team-options" role="group" aria-label="Доступные сотрудники">
                      {filteredTeamPeople.length ? filteredTeamPeople.map((person) => <button type="button" key={person.id} className="task-team-option" aria-pressed={participantId === person.id} onClick={() => setParticipantId(person.id)}>
                        <TaskPersonAvatar person={person} token={token} size={32} />
                        <span className="task-team-option-copy"><strong translate="no">{person.name}</strong><small>{person.jobTitle || "Должность не указана"}</small></span>
                        <span className="task-team-option-state" aria-hidden="true">{participantId === person.id ? "Выбран" : "Выбрать"}</span>
                      </button>) : <p className="task-team-no-results">{teamQuery ? "По вашему запросу никого не нашли." : "В этом списке нет доступных сотрудников."}</p>}
                    </div>
                    <div className="task-team-actions">
                      <label className="task-team-role"><span>Добавить как</span><WorkspaceSelect aria-label="Роль участника новой задачи" value={participantRole} onChange={(event) => setParticipantRole(event.target.value as TaskParticipantRole)}>
                        <option value="co_assignee">Соисполнитель</option>
                        <option value="observer">Наблюдатель</option>
                      </WorkspaceSelect></label>
                      <Button type="button" appearance="primary" icon={<Add20Regular />} disabled={!participantId} onClick={addParticipant}>Добавить сотрудника</Button>
                    </div>
                  </> : <>
                    <div className="task-team-options" role="group" aria-label="Доступные отделы и подразделения">
                      {filteredTeamDepartments.length ? filteredTeamDepartments.map((department) => <button type="button" key={department.id} className="task-team-option" aria-pressed={departmentId === department.id} onClick={() => setDepartmentId(department.id)}>
                        <span className="task-team-department-icon" aria-hidden="true"><DepartmentIcon iconKey={department.iconKey} /></span>
                        <span className="task-team-option-copy"><strong translate="no">{department.name}</strong><small>{interfaceMessage("{0} сотрудников", [department.assignedUsersCount])}</small></span>
                        <span className="task-team-option-state" aria-hidden="true">{departmentId === department.id ? "Выбран" : "Выбрать"}</span>
                      </button>) : <p className="task-team-no-results">{teamQuery ? "Отдел не найден. Попробуйте другое название." : "В этом контуре пока нет отделов с сотрудниками."}</p>}
                    </div>
                    <div className="task-team-department-actions">
                      <div><strong>{selectedDepartment?.name ?? "Выберите отдел из списка"}</strong><p>{selectedDepartment ? "Можно добавить сотрудников или назначить отдел ответственным за задачу." : "Состав отдела появится в задаче после выбора действия."}</p></div>
                      <label className="task-team-role"><span>Роль при добавлении</span><WorkspaceSelect aria-label="Роль участников отдела" value={participantRole} onChange={(event) => setParticipantRole(event.target.value as TaskParticipantRole)}>
                        <option value="co_assignee">Соисполнители</option>
                        <option value="observer">Наблюдатели</option>
                      </WorkspaceSelect></label>
                      <div className="task-team-department-buttons">
                        <Button type="button" disabled={!departmentId} onClick={() => addDepartment(false)}>Добавить участников</Button>
                        <Button type="button" appearance="primary" disabled={!departmentId || assigneeLocked} onClick={() => addDepartment(true)}>Назначить отдел ответственным</Button>
                      </div>
                      <small>{assigneeLocked ? "В заявке ответственным остаётесь вы. Сотрудников отдела можно добавить соисполнителями или наблюдателями." : "Главное лицо отдела станет ответственным; если оно не назначено — первый активный сотрудник. Остальные будут соисполнителями."}</small>
                    </div>
                  </>}
                </div>
                <div className="task-team-roster-heading"><strong>Дополнительные участники</strong><span>{participants.length ? interfaceMessage("Добавлено: {0}", [participants.length]) : "Пока никого нет"}</span></div>
              {participants.length ? <div className="task-composer-chip-list">
                {participants.map((participant) => {
                  const person = peopleById.get(participant.userId);
                  return <div className="task-composer-person-chip" key={participant.userId}>
                    <EmployeeProfileLink userId={person?.id} personName={person?.name ?? "Сотрудник"}><TaskPersonAvatar person={person} token={token} size={28} /><span className="task-composer-person-info"><strong>{person?.name ?? "Сотрудник"}</strong><small>{participant.role === "co_assignee" ? "Соисполнитель" : "Наблюдатель"}</small></span></EmployeeProfileLink>
                    <button type="button" aria-label={interfaceMessage("Убрать участника {0}", [person?.name ?? ""])} onClick={() => setParticipants((current) => current.filter((item) => item.userId !== participant.userId))}><Delete20Regular /></button>
                  </div>;
                })}
              </div> : <p className="task-team-empty">Выберите сотрудника или отдел выше. Дополнительные участники здесь появятся сразу.</p>}
              </div>
            </RecordSection>

            <RecordSection collapsible summary={checklist.length ? interfaceMessage("{0} пунктов чек-листа", [checklist.length]) : "Разделить результат на понятные шаги"} title="План выполнения" description="Чек-лист делает объём работы понятным до начала выполнения.">
              <div className="task-composer-add-row">
                <Input
                  aria-label="Новый пункт чек-листа при создании"
                  placeholder="Например, проверить исходные данные"
                  value={checklistTitle}
                  onChange={(_, data) => setChecklistTitle(data.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      addChecklistItem();
                    }
                  }}
                />
                <Button type="button" icon={<Add20Regular />} disabled={!checklistTitle.trim()} onClick={addChecklistItem}>Добавить пункт</Button>
              </div>
              {checklist.length ? <ol className="task-composer-checklist">
                {checklist.map((item, index) => <li key={`${item}-${index}`}><span>{index + 1}</span><strong>{item}</strong><button type="button" aria-label={interfaceMessage("Удалить пункт {0}", [item])} onClick={() => setChecklist((current) => current.filter((_, itemIndex) => itemIndex !== index))}><Delete20Regular /></button></li>)}
              </ol> : <p className="task-composer-empty">Чек-лист можно оставить пустым.</p>}
            </RecordSection>

            <RecordSection collapsible summary={dependencies.length ? interfaceMessage("{0} связанных задач", [dependencies.length]) : "Связать с другими задачами"} title="Зависимости" description="Укажите задачи, которые блокируют начало или связаны с этой работой.">
              <div className="task-composer-add-row dependency-add-row">
                <WorkspaceSelect aria-label="Зависимость новой задачи" value={dependencyId} onChange={(event) => setDependencyId(event.target.value)}>
                  <option value="">Выберите задачу</option>
                  {availableDependencies.map((task) => <option translate="no" key={task.id} value={task.id}>{task.title}</option>)}
                </WorkspaceSelect>
                <WorkspaceSelect aria-label="Тип зависимости новой задачи" value={dependencyKind} onChange={(event) => setDependencyKind(event.target.value as "blocks" | "relates")}>
                  <option value="blocks">Блокирует выполнение</option>
                  <option value="relates">Связанная задача</option>
                </WorkspaceSelect>
                <Button type="button" icon={<Add20Regular />} disabled={!dependencyId} onClick={addDependency}>Связать</Button>
              </div>
              {dependencies.length ? <div className="task-composer-dependencies">
                {dependencies.map((dependency) => <div key={dependency.dependsOnTaskId}><span><strong>{tasksById.get(dependency.dependsOnTaskId)?.title ?? "Задача"}</strong><small>{dependency.dependencyKind === "blocks" ? "Блокирует выполнение" : "Связанная задача"}</small></span><button type="button" aria-label="Убрать зависимость" onClick={() => setDependencies((current) => current.filter((item) => item.dependsOnTaskId !== dependency.dependsOnTaskId))}><Delete20Regular /></button></div>)}
              </div> : <p className="task-composer-empty">Зависимостей нет.</p>}
            </RecordSection>

            <RecordSection collapsible summary={repeatEnabled ? "Автоматическое повторение включено" : "Не повторяется"} title="Правило повторения" description="Для регулярной работы система создаст следующую задачу автоматически.">
              <Checkbox checked={repeatEnabled} label="Повторять эту задачу" onChange={(_, data) => setRepeatEnabled(data.checked === true)} />
              {repeatEnabled ? <div className="record-field-grid task-cycle-create">
                <label>
                  <span>Расписание</span>
                  <WorkspaceSelect aria-label="Расписание новой задачи" value={cycleKind} onChange={(event) => setCycleKind(event.target.value as TaskCycleInput["scheduleKind"])}>
                    {Object.entries(cycleLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </WorkspaceSelect>
                </label>
                {cycleKind !== "calendar" ? <label>
                  <span>Интервал</span>
                  <Input aria-label="Интервал новой задачи" min={1} max={365} type="number" value={cycleInterval} onChange={(_, data) => setCycleInterval(data.value)} />
                </label> : <label>
                  <span>Календарное правило</span>
                  <WorkspaceSelect aria-label="Календарное правило новой задачи" value={cycleCalendarRule} onChange={(event) => setCycleCalendarRule(event.target.value as "weekdays" | "month_days")}>
                    <option value="weekdays">Дни недели</option>
                    <option value="month_days">Числа месяца</option>
                  </WorkspaceSelect>
                </label>}
                <label className="record-field-wide">
                  <span>Ближайший запуск</span>
                  <WorkspaceDateTimePicker ariaLabel="Ближайшее повторение новой задачи" value={cycleNextRun} onChange={setCycleNextRun} />
                  <small>Если не указывать дату, система рассчитает её автоматически.</small>
                </label>
                {cycleKind === "calendar" && cycleCalendarRule === "weekdays" ? <fieldset className="record-field-wide cycle-calendar-rule">
                  <legend>Дни недели</legend>
                  <div className="cycle-weekday-picker">{["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((label, day) => <label key={label}><input type="checkbox" checked={cycleWeekdays.includes(day)} onChange={() => setCycleWeekdays((current) => current.includes(day) ? current.filter((item) => item !== day) : [...current, day].sort())} /><span>{label}</span></label>)}</div>
                </fieldset> : null}
                {cycleKind === "calendar" && cycleCalendarRule === "month_days" ? <label className="record-field-wide">
                  <span>Числа месяца</span>
                  <Input aria-label="Числа месяца новой задачи" placeholder="Например: 1, 10, 25" value={cycleMonthDays} onChange={(_, data) => setCycleMonthDays(data.value)} />
                </label> : null}
              </div> : null}
            </RecordSection>
          </RecordComposer>
        </form>
      </DialogSurface>
    </Dialog>
  );
}
