import { useInterfaceMessages } from "./useInterfaceLocale";
import { memo, useCallback, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Badge, useRestoreFocusTarget } from "@fluentui/react-components";
import type { TaskPlan, TaskStatus, WorkspacePerson, WorkspaceTask } from "@yuksalish/contracts";
import { RecordCompactTools, RecordMobileLabel, RecordTablePager, SortHeading, tableCollator, useTablePage, type TableSort } from "./RecordTableTools";
import { TaskParticipantAvatar } from "./TaskParticipantAvatar";
import { isTaskOverdue, taskDeadlineTone } from "./task-deadline";
import { useTaskDeadlineClock } from "./useTaskDeadlineClock";
import { pendingTaskDeadlineRequest } from "./task-deadline-request";
import { TaskPriorityIndicator } from "./TaskPriority";

const statuses: Record<TaskStatus, string> = { new: "Новая", in_progress: "В работе", awaiting_review: "На проверке", completed: "Завершена", overdue: "Просрочена", cancelled: "Отменена" };
const columns = [["title", "Название"], ["assignee", "Участники"], ["status", "Статус"], ["due", "Крайний срок"], ["author", "Постановщик"], ["plan", "План"], ["project", "Проект"]] as const;
const emptyPlans: readonly TaskPlan[] = [];

export const TaskRecords = memo(function TaskRecords({ tasks, plans = emptyPlans, plansLoading = false, plansError = "", people, token, currentUserId, selectedId, filterKey, onSelect, compact = false, compactToolsTarget, deadlineNow }: {
  tasks: readonly WorkspaceTask[]; plans?: readonly TaskPlan[]; plansLoading?: boolean; plansError?: string;
  people: readonly WorkspacePerson[]; token?: string; currentUserId?: string; selectedId?: string;
  filterKey: string; onSelect: (id: string) => void;
  compact?: boolean; compactToolsTarget?: HTMLElement | null; deadlineNow?: number;
}) {
  const [sort, setSort] = useState<TableSort>({ key: "", descending: false });
  const localNow = useTaskDeadlineClock(tasks, deadlineNow === undefined);
  const now = deadlineNow ?? localNow;
  const restoreFocusTarget = useRestoreFocusTarget();
  const peopleById = useMemo(() => new Map(people.map(person => [person.id, person])), [people]);
  const planNamesByTask = useMemo(() => {
    const linked = new Map<string, string[]>();
    for (const plan of plans) for (const taskId of plan.taskIds) {
      const names = linked.get(taskId) ?? [];
      names.push(plan.title);
      linked.set(taskId, names);
    }
    return linked;
  }, [plans]);
  const planLabel = useCallback((taskId: string) => planNamesByTask.get(taskId)?.join(", ")
    ?? (plansLoading ? "Загружаем…" : plansError ? "Не удалось загрузить" : "Без плана"),
  [planNamesByTask, plansLoading, plansError]);
  const { key: sortKey, descending } = sort;
  const sorted = useMemo(() => {
    if (!sortKey) return tasks;
    const direction = descending ? -1 : 1;
    if (sortKey === "due") {
      return tasks.map((task) => ({ task, date: task.dueAt ? Date.parse(task.dueAt) : NaN })).sort((left, right) => {
        // Missing dates always last, including descending sort.
        if (!Number.isFinite(left.date) || !Number.isFinite(right.date)) {
          return Number(!Number.isFinite(left.date)) - Number(!Number.isFinite(right.date));
        }
        return (left.date - right.date) * direction;
      }).map(({ task }) => task);
    }
    const text = (task: WorkspaceTask) => sortKey === "author" ? peopleById.get(task.authorId)?.name ?? ""
      : sortKey === "assignee" ? peopleById.get(task.assigneeId)?.name ?? ""
      : sortKey === "plan" ? planLabel(task.id)
        : sortKey === "project" ? task.project : sortKey === "status" ? statuses[task.status] : task.title;
    return tasks.map((task) => ({ task, label: text(task) }))
      .sort((left, right) => tableCollator.compare(left.label, right.label) * direction).map(({ task }) => task);
  }, [tasks, sortKey, descending, peopleById, planLabel]);
  const paging = useTablePage(sorted.length, `${filterKey}:${sort.key}:${sort.descending}`);
  const onSort = (key: string) => setSort({ key, descending: sort.key === key && !sort.descending });
  const compactTools = <RecordCompactTools columns={columns} sort={sort} onSort={onSort} label="задачи" iconOnly={compact && Boolean(compactToolsTarget)} />;
  return <div className="record-table-frame task-records">
    {compact && compactToolsTarget ? createPortal(compactTools, compactToolsTarget) : compactTools}
    <div className="record-table-scroll" role="region" aria-label="Список задач" tabIndex={0}>
      <table role="table" className="record-table task-record-table" aria-label="Задачи">
        <thead role="rowgroup"><tr role="row">{columns.map(([column, label]) => <SortHeading key={column} column={column} sort={sort} onSort={onSort}>{label}</SortHeading>)}</tr></thead>
        <tbody role="rowgroup">{sorted.slice(paging.start, paging.start + paging.size).map(task => <TaskRecordRow key={task.id}
          task={task} selected={selectedId === task.id} compact={compact} peopleById={peopleById} token={token}
          restoreFocusTarget={restoreFocusTarget["data-tabster"]} onSelect={onSelect} ownTask={task.authorId === currentUserId}
          deadlineTone={taskDeadlineTone(task, now)} overdue={isTaskOverdue(task, now)} plan={compact ? undefined : planLabel(task.id)} />)}</tbody>
      </table>
      {!tasks.length && <div className="record-table-empty"><strong>В этом разделе задач нет</strong><span>Измените поиск, переключите фильтр или создайте задачу.</span></div>}
    </div>
    <RecordTablePager total={sorted.length} paging={paging} label="задачи" />
  </div>;
});

const TaskRecordRow = memo(function TaskRecordRow({ task, selected, compact, peopleById, token, restoreFocusTarget, onSelect, ownTask, deadlineTone, overdue, plan }: {
  task: WorkspaceTask; selected: boolean; compact: boolean; peopleById: ReadonlyMap<string, WorkspacePerson>; token?: string;
  restoreFocusTarget?: string; onSelect: (id: string) => void; ownTask: boolean;
  deadlineTone: ReturnType<typeof taskDeadlineTone>; overdue: boolean; plan?: string;
}) {
  const interfaceMessage = useInterfaceMessages();
  const participants = compact ? task.participants.slice(0, 1) : task.participants;
  const extraParticipants = task.participants.length - participants.length;
  return <tr role="row" data-deadline={deadlineTone} className={`task-row record-row ${selected ? "selected" : ""}`} onClick={event => {
    if ((event.target as HTMLElement).closest("button")) return;
    event.currentTarget.querySelector("button")?.focus();
    onSelect(task.id);
  }}>
    <td role="cell" className="record-title">
      <span className="list-row-hover-wash" aria-hidden="true" />
      <button data-tabster={restoreFocusTarget} className="record-open" type="button" aria-haspopup="dialog" aria-label={interfaceMessage("Открыть задачу: {0}", [task.title])} onClick={() => onSelect(task.id)}><strong translate="no">{task.title}</strong></button>
      <div className="record-secondary">{task.checklistTotal > 0 && <span>{interfaceMessage("Чек-лист {0}/{1}", [task.checklistDone, task.checklistTotal])}</span>}{task.comments.length > 0 && <span>{interfaceMessage("Обсуждение · {0}", [task.comments.length])}</span>}{task.cycle && <span>Повторяется</span>}</div>
      {pendingTaskDeadlineRequest(task) ? <Badge className="task-deadline-request-badge" appearance="tint" color="warning">{ownTask ? "Перенос срока · ждёт вашего решения" : "Запрошен перенос срока"}</Badge> : null}
      {task.checklistTotal > 0 ? <span className="task-record-progress" aria-hidden="true"><i style={{ width: `${Math.round(task.checklistDone / task.checklistTotal * 100)}%` }} /></span> : null}
    </td>
    <td role="cell" className="record-participants">
      <RecordMobileLabel>Участники</RecordMobileLabel>
      <div className="task-participant-group" aria-label="Участники задачи">
        <TaskParticipantAvatar person={peopleById.get(task.assigneeId)} role="Исполнитель" token={token} />
        {participants.map(({ userId, role }) => <TaskParticipantAvatar key={`${userId}-${role}`} person={peopleById.get(userId)} role={role === "co_assignee" ? "Соисполнитель" : "Наблюдатель"} token={token} />)}
        {extraParticipants > 0 && <button className="record-participant-more" type="button" aria-label={interfaceMessage("Ещё {0} участников задачи", [extraParticipants])} onClick={() => onSelect(task.id)}>+{extraParticipants}</button>}
      </div>
    </td>
    <td role="cell" className="record-status">
      <RecordMobileLabel>Статус</RecordMobileLabel>
      <Badge className="record-status-badge" data-status={task.status} appearance="tint" color={task.status === "overdue" ? "danger" : task.status === "completed" ? "success" : task.status === "awaiting_review" ? "warning" : "brand"}>{task.status === "awaiting_review" ? ownTask ? "Ждёт вашей проверки" : "Ждёт проверки постановщиком" : statuses[task.status]}</Badge>
      <TaskPriorityIndicator className="record-priority-indicator" priority={task.priority} />
    </td>
    <td role="cell" className={overdue ? "record-deadline overdue" : "record-deadline"}>
      <RecordMobileLabel>Крайний срок</RecordMobileLabel>{task.dueLabel}
      {overdue && task.status !== "overdue" ? <small className="record-priority">Срок истёк</small> : null}
    </td>
    {!compact && <>
      <td role="cell"><RecordMobileLabel>Постановщик</RecordMobileLabel><div className="task-participant-group"><TaskParticipantAvatar person={peopleById.get(task.authorId)} role="Постановщик" token={token} /></div></td>
      <td role="cell" className="record-plan"><RecordMobileLabel>План</RecordMobileLabel><span title={plan}>{plan}</span></td>
      <td role="cell" className="record-project"><RecordMobileLabel>Проект</RecordMobileLabel>{task.project || "Без проекта"}</td>
    </>}
  </tr>;
});
