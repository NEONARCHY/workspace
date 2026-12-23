import { useInterfaceMessages } from "./useInterfaceLocale";
import { formatRussianDateTime } from "./date-time-format";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { useState, type FormEvent } from "react";

import type {
  CalendarEventInput,
  PaymentProjectTargets,
  WorkspaceDepartment,
  WorkspacePerson,
  WorkspaceTask,
} from "@yuksalish/contracts";
import { Button, Checkbox, DialogSurface, Textarea } from "@fluentui/react-components";
import { EmployeeAvatar as Avatar } from "./EmployeeAvatar";
import { Input } from "./WorkspaceInput";
import { Add20Regular } from "@fluentui/react-icons";

import { EmployeeProfileLink } from "./EmployeeProfileLink";
import { PersonPicker } from "./PersonPicker";
import { RecordComposer, RecordSection, RecordSummary } from "./RecordComposer";
import { WorkspaceDialog as Dialog } from "./WorkspaceDialog";
import { WorkspaceSelect as Select } from "./WorkspaceSelect";
import { WorkspaceDateTimePicker } from "./WorkspaceDateTimePicker";
import { EmployeeScopeSwitch } from "./EmployeeScopeSwitch";
import { employeeScope, type EmployeeScope } from "./employee-scope";
import { CalendarProjectLinkFields } from "./CalendarProjectLinkFields";
import { CalendarAudienceActions } from "./CalendarAudienceActions";
import { CalendarAppearance } from "./CalendarAppearance";

export interface PreparedEventTask {
  readonly key: number;
  readonly title: string;
  readonly description: string;
  readonly assigneeId: string;
  readonly dueAt: string;
  readonly priority: WorkspaceTask["priority"];
}

export interface PreparedEventPayment {
  readonly title: string;
  readonly amount: string;
}

interface CalendarEventComposerProps {
  readonly draft: CalendarEventInput;
  readonly people: readonly WorkspacePerson[];
  readonly departments?: readonly WorkspaceDepartment[];
  readonly currentUserId: string;
  readonly busyAttendeeIds: ReadonlySet<string>;
  readonly chairmanIds?: ReadonlySet<string>;
  readonly onUnavailableChairman?: (person: WorkspacePerson) => void;
  readonly minimumStart: string;
  readonly tasks: readonly PreparedEventTask[];
  readonly payment?: PreparedEventPayment;
  readonly projectTargets: PaymentProjectTargets;
  readonly canLinkProjects: boolean;
  readonly projectTargetsLoading: boolean;
  readonly projectTargetsError: string;
  readonly onRetryProjectTargets: () => void;
  readonly canCreateTask: boolean;
  readonly canCreatePayment: boolean;
  readonly canInviteCalendarAudience?: boolean;
  readonly onSelectAudience?: (scope: NonNullable<CalendarEventInput["audienceScope"]>) => void;
  readonly busy: boolean;
  readonly error: string;
  readonly onDraftChange: (next: CalendarEventInput) => void;
  readonly onAddTask: () => void;
  readonly onUpdateTask: (key: number, changes: Partial<PreparedEventTask>) => void;
  readonly onRemoveTask: (key: number) => void;
  readonly onPaymentChange: (next?: PreparedEventPayment) => void;
  readonly onClose: () => void;
  readonly onSubmit: () => Promise<void>;
}

const priorityLabels: Readonly<Record<WorkspaceTask["priority"], string>> = {
  low: "Низкий",
  normal: "Обычный",
  high: "Высокий",
  urgent: "Срочный",
};

function dateTimeLabel(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? formatRussianDateTime(date, { dateStyle: "medium", timeStyle: "short" })
    : "Укажите дату и время";
}

export function CalendarEventComposer({
  draft,
  people,
  departments,
  currentUserId,
  busyAttendeeIds,
  chairmanIds,
  onUnavailableChairman,
  minimumStart,
  tasks,
  payment,
  projectTargets,
  canLinkProjects,
  projectTargetsLoading,
  projectTargetsError,
  onRetryProjectTargets,
  canCreateTask,
  canCreatePayment,
  canInviteCalendarAudience = false,
  onSelectAudience,
  busy,
  error,
  onDraftChange,
  onAddTask,
  onUpdateTask,
  onRemoveTask,
  onPaymentChange,
  onClose,
  onSubmit,
}: CalendarEventComposerProps) {
  const interfaceMessage = useInterfaceMessages();
  const [attendeeQuery, setAttendeeQuery] = useState("");
  const [attendeeScope, setAttendeeScope] = useState<EmployeeScope>("central");
  const activePeople = people.filter((person) => !person.status || person.status === "active");
  const normalizedQuery = attendeeQuery.trim().toLocaleLowerCase("ru");
  const visiblePeople = activePeople.filter((person) =>
    (!departments || employeeScope(person.departmentId, departments) === attendeeScope)
    && `${person.name} ${person.jobTitle ?? ""}`.toLocaleLowerCase("ru").includes(normalizedQuery),
  );
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void onSubmit();
  };

  return (
    <Dialog open onOpenChange={(_event, data) => { if (!data.open && !busy) onClose(); }}>
      <DialogSurface className="record-composer-dialog calendar-event-composer-dialog" aria-labelledby="calendar-event-composer-title">
        <form className="record-composer calendar-event-composer" noValidate aria-busy={busy} onSubmit={submit}>
          <RecordComposer
            title="Новое мероприятие"
            titleId="calendar-event-composer-title"
            eyebrow="Календарь / Создание"
            busy={busy}
            error={error}
            submitLabel="Создать мероприятие"
            submitDisabled={!draft.title.trim()}
            hint="Участники получат приглашение, связанные задачи появятся в карточке мероприятия."
            onClose={onClose}
            aside={(
              <>
                <RecordSummary title="Предварительный просмотр">
                  <div className="calendar-composer-preview">
                    <span>{draft.eventType === "meeting" ? "Встреча" : "Мероприятие"}</span>
                    <strong>{draft.title.trim() || "Название мероприятия"}</strong>
                    <p>{draft.description.trim() || "Добавьте описание, место и участников."}</p>
                    <dl className="record-summary-facts">
                      <div className="calendar-preview-date"><dt>Начало</dt><dd>{dateTimeLabel(draft.startsAt)}</dd></div>
                      <div className="calendar-preview-date"><dt>Окончание</dt><dd>{dateTimeLabel(draft.endsAt)}</dd></div>
                      <div><dt>Место</dt><dd>{draft.location.trim() || "Не указано"}</dd></div>
                      <div><dt>Участники</dt><dd>{draft.attendeeIds.length}</dd></div>
                    </dl>
                  </div>
                </RecordSummary>
                <RecordSummary title="Связанная работа">
                  <p>{tasks.length ? interfaceMessage("Внутренних задач: {0}", [tasks.length]) : "Внутренних задач пока нет."}</p>
                  <p>{payment ? "Заявка на оплату подготовлена." : "Заявка на оплату не добавлена."}</p>
                </RecordSummary>
              </>
            )}
          >
            <RecordSection title="Детали мероприятия" description="Укажите время, место и цель встречи или мероприятия.">
              <div className="record-field-grid">
                <label className="record-field-wide">
                  <span>Название <b aria-hidden="true">*</b></span>
                  <Input
                    autoFocus
                    aria-label="Название события"
                    maxLength={240}
                    value={draft.title}
                    onChange={(_event, data) => onDraftChange({ ...draft, title: data.value })}
                  />
                </label>
                <label>
                  <span>Тип</span>
                  <Select
                    aria-label="Тип события"
                    value={draft.eventType}
                    onChange={(event) => onDraftChange({ ...draft, eventType: event.target.value as "meeting" | "general" })}
                  >
                    <option value="meeting">Встреча</option>
                    <option value="general">Мероприятие</option>
                  </Select>
                </label>
                <label>
                  <span>Место или ссылка</span>
                  <Input aria-label="Место" value={draft.location} onChange={(_event, data) => onDraftChange({ ...draft, location: data.value })} />
                </label>
                <label>
                  <span>Начало <b aria-hidden="true">*</b></span>
                  <WorkspaceDateTimePicker ariaLabel="Начало" value={draft.startsAt} min={minimumStart} onChange={(value) => onDraftChange({ ...draft, startsAt: value })} />
                </label>
                <label>
                  <span>Окончание <b aria-hidden="true">*</b></span>
                  <WorkspaceDateTimePicker ariaLabel="Окончание" value={draft.endsAt} min={draft.startsAt} onChange={(value) => onDraftChange({ ...draft, endsAt: value })} />
                </label>
                <div className="record-field-wide">
                  <Checkbox checked={draft.allDay} label="Событие на весь день" onChange={(_event, data) => onDraftChange({ ...draft, allDay: data.checked === true })} />
                </div>
                <label className="record-field-wide">
                  <span>Описание и детали</span>
                  <Textarea aria-label="Описание события" maxLength={20_000} resize="vertical" value={draft.description} onChange={(_event, data) => onDraftChange({ ...draft, description: data.value })} />
                </label>
              </div>
            </RecordSection>

            <RecordSection title="Оформление" description="Цвет и иконка помогают найти событие в расписании.">
              <CalendarAppearance draft={draft} disabled={busy} onChange={onDraftChange} />
            </RecordSection>

            {canLinkProjects ? <RecordSection title="Связь с проектом"
              description="При необходимости укажите проект, направление и работу. Это не создаёт новую проектную задачу.">
              {projectTargetsLoading ? <LoadingSkeleton layout="form" rows={1} label="Загружаем проекты…" /> : null}
              {projectTargetsError ? <WorkspaceNotice tone="error" role="alert" actions={<><Button type="button" onClick={onRetryProjectTargets}>Повторить</Button></>}>{projectTargetsError} </WorkspaceNotice> : null}
              <CalendarProjectLinkFields value={draft} targets={projectTargets} onChange={onDraftChange} />
            </RecordSection> : null}

            <RecordSection title="Участники" description="Занятого в это время коллегу пригласить нельзя.">
              {canInviteCalendarAudience && onSelectAudience ? <CalendarAudienceActions scope={draft.audienceScope}
                count={draft.attendeeIds.length} busy={busy} hasDepartments={Boolean(departments)} onSelect={onSelectAudience} /> : null}
              {departments ? <EmployeeScopeSwitch value={attendeeScope} onChange={setAttendeeScope} label="Группа участников мероприятия" /> : null}
              <Input aria-label="Поиск участника" placeholder="Найти коллегу" value={attendeeQuery} onChange={(_event, data) => setAttendeeQuery(data.value)} />
              <div className="calendar-composer-attendees">
                {visiblePeople.map((person) => (
                  <Checkbox
                    key={person.id}
                    label={<span className="workspace-person-choice"><Avatar name={person.name} size={24} color="colorful" aria-hidden="true" /><EmployeeProfileLink userId={person.id} personName={person.name}>
                      <span>{person.name}{person.id === currentUserId ? " · организатор" : busyAttendeeIds.has(person.id) ? " · занят" : ""}</span>
                    </EmployeeProfileLink></span>}
                    checked={draft.attendeeIds.includes(person.id)}
                    disabled={busy || person.id === currentUserId || (busyAttendeeIds.has(person.id) && !chairmanIds?.has(person.id) && !draft.attendeeIds.includes(person.id))}
                    onChange={(_event, data) => {
                      if (data.checked && busyAttendeeIds.has(person.id) && chairmanIds?.has(person.id)) { onUnavailableChairman?.(person); return; }
                      onDraftChange({
                      ...draft,
                      audienceScope: undefined,
                      attendeeIds: data.checked
                        ? [...draft.attendeeIds, person.id]
                        : draft.attendeeIds.filter((id) => id !== person.id),
                      });
                    }}
                  />
                ))}
                {!visiblePeople.length ? <p>Сотрудники не найдены.</p> : null}
              </div>
            </RecordSection>

            {canCreateTask ? <RecordSection title="Внутренние задачи" description="Назначьте ответственных и отдельные сроки подготовки.">
              <Button type="button" appearance="secondary" icon={<Add20Regular />} onClick={onAddTask}>Добавить задачу</Button>
              {tasks.length ? <div className="calendar-composer-tasks">{tasks.map((task, index) => (
                <div className="calendar-composer-task" key={task.key}>
                  <header>
                    <strong>{interfaceMessage("Задача {0}", [index + 1])}</strong>
                    <Button type="button" appearance="subtle" size="small" aria-label={interfaceMessage("Удалить задачу {0}", [index + 1])} onClick={() => onRemoveTask(task.key)}>Убрать</Button>
                  </header>
                  <div className="record-field-grid">
                    <label className="record-field-wide">
                      <span>Название <b aria-hidden="true">*</b></span>
                      <Input aria-label={interfaceMessage("Название внутренней задачи {0}", [index + 1])} value={task.title} onChange={(_event, data) => onUpdateTask(task.key, { title: data.value })} />
                    </label>
                    <label>
                      <span>Ответственный</span>
                      <PersonPicker label={interfaceMessage("Ответственный за задачу {0}", [index + 1])} people={activePeople} departments={departments} value={task.assigneeId} onChange={(id) => onUpdateTask(task.key, { assigneeId: id })} disabled={busy} />
                    </label>
                    <label>
                      <span>Срок</span>
                      <WorkspaceDateTimePicker ariaLabel={interfaceMessage("Срок внутренней задачи {0}", [index + 1])} value={task.dueAt} onChange={(value) => onUpdateTask(task.key, { dueAt: value })} />
                    </label>
                    <label>
                      <span>Приоритет</span>
                      <Select aria-label={interfaceMessage("Приоритет внутренней задачи {0}", [index + 1])} variant="priority" value={task.priority} onChange={(event) => onUpdateTask(task.key, { priority: event.target.value as WorkspaceTask["priority"] })}>
                        {Object.entries(priorityLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </Select>
                    </label>
                    <label className="record-field-wide">
                      <span>Описание</span>
                      <Textarea aria-label={interfaceMessage("Описание внутренней задачи {0}", [index + 1])} resize="vertical" value={task.description} onChange={(_event, data) => onUpdateTask(task.key, { description: data.value })} />
                    </label>
                  </div>
                </div>
              ))}</div> : <p className="calendar-composer-empty">Задачи можно добавить сейчас или позже из карточки мероприятия.</p>}
            </RecordSection> : null}

            {canCreatePayment ? <RecordSection title="Заявка на оплату" description="При необходимости подготовьте связанную заявку.">
              {!payment ? <Button type="button" appearance="secondary" icon={<Add20Regular />} onClick={() => onPaymentChange({ title: `Оплата: ${draft.title.trim() || "мероприятие"}`, amount: "" })}>Добавить заявку</Button> : (
                <div className="calendar-composer-task">
                  <header><strong>Заявка</strong><Button type="button" appearance="subtle" size="small" onClick={() => onPaymentChange(undefined)}>Убрать</Button></header>
                  <div className="record-field-grid">
                    <label><span>Название</span><Input aria-label="Название подготовленной заявки" value={payment.title} onChange={(_event, data) => onPaymentChange({ ...payment, title: data.value })} /></label>
                    <label><span>Сумма, UZS</span><Input aria-label="Сумма подготовленной заявки в сумах" inputMode="numeric" value={payment.amount} onChange={(_event, data) => onPaymentChange({ ...payment, amount: data.value })} /></label>
                  </div>
                </div>
              )}
            </RecordSection> : null}
          </RecordComposer>
        </form>
      </DialogSurface>
    </Dialog>
  );
}
