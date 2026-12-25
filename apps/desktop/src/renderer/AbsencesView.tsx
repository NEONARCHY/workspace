import { SurfaceExit } from "./workspace-motion";
import { AnimatePresence } from "framer-motion";
import { useInterfaceMessages } from "./useInterfaceLocale";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { WorkspaceSectionHeader } from "./WorkspaceSectionHeader";
import { useModalFocus } from "./useModalFocus";
import { WorkspaceDialog as Dialog } from "./WorkspaceDialog";
import { memo, useMemo, useRef, useState } from "react";
import { russianDateTimeFormatter } from "./date-time-format";

import type { AbsenceAction, AbsenceKind, AbsenceRequest, AbsenceRequestInput, AssistantActionDraft, PresenceSummaryItem, WorkspacePerson } from "@yuksalish/contracts";
import { Button, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Portal, Textarea, useRestoreFocusTarget } from "@fluentui/react-components";
import { Add24Regular, CalendarLtr24Regular, Checkmark24Regular, Dismiss24Regular } from "@fluentui/react-icons";
import { WorkspaceSelect } from "./WorkspaceSelect";
import { EmployeeProfileLink } from "./EmployeeProfileLink";
import { WorkspaceDateTimePicker } from "./WorkspaceDateTimePicker";
import { PresenceSummaryDialog, presenceStatusLabels as statusLabels } from "./PresenceSummaryDialog";
import { ProgressiveRecordList } from "./ProgressiveRecordList";

const labels: Record<AbsenceKind, string> = { vacation: "Отпуск", personal_time: "Отгул / личное отсутствие", late_arrival: "Опоздание", sick_leave: "Больничный", business_event: "Конференция / мероприятие" };

interface Props {
  readonly assistantDraft?: AssistantActionDraft;
  readonly currentUserId: string;
  readonly people: readonly WorkspacePerson[];
  readonly requests: readonly AbsenceRequest[];
  readonly summary: readonly PresenceSummaryItem[];
  readonly canAdmin: boolean;
  readonly token?: string;
  readonly onCreate: (payload: AbsenceRequestInput) => Promise<AbsenceRequest | undefined>;
  readonly onAction: (request: AbsenceRequest, action: AbsenceAction, comment?: string) => Promise<AbsenceRequest | undefined>;
  readonly onUploadDocument: (requestId: string, file: File) => Promise<void>;
}

function toInputDate(value: Date): string { return value.toISOString().slice(0, 16); }
function absenceDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Invalid Date" : russianDateTimeFormatter({
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).format(date);
}
function assistantInputDate(value: string | undefined, defaultTime: string): string {
  if (!value) return "";
  return value.length === 10 ? `${value}T${defaultTime}` : value.slice(0, 16);
}

export function AbsencesView({ currentUserId, people, requests, summary, canAdmin, token, onCreate, onAction, onUploadDocument, assistantDraft }: Props) {
  const interfaceMessage = useInterfaceMessages();
  const [presenceStatus, setPresenceStatus] = useState<PresenceSummaryItem["status"]>("working");
  const [presenceOpen, setPresenceOpen] = useState(false);
  const summaryFocusTarget = useRestoreFocusTarget();
  const [open, setOpen] = useState(assistantDraft?.kind === "absence");
  const [kind, setKind] = useState<AbsenceKind>(
    assistantDraft?.kind === "absence"
      ? (assistantDraft.fields.absenceKind || "personal_time") as AbsenceKind : "personal_time",
  );
  const [reason, setReason] = useState(assistantDraft?.kind === "absence" ? assistantDraft.fields.reason ?? "" : "");
  const [startsAt, setStartsAt] = useState(assistantDraft?.kind === "absence"
    ? assistantInputDate(assistantDraft.fields.startDate, "09:00") : toInputDate(new Date()));
  const [endsAt, setEndsAt] = useState(() => {
    if (assistantDraft?.kind === "absence") return assistantInputDate(assistantDraft.fields.endDate, "18:00");
    const end = new Date();
    end.setHours(end.getHours() + 1);
    return toInputDate(end);
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [decision, setDecision] = useState<{ request: AbsenceRequest; action: AbsenceAction }>();
  const [comment, setComment] = useState("");
  const [selected, setSelected] = useState<AbsenceRequest>();
  const drawerRef = useRef<HTMLElement>(null);
  useModalFocus(drawerRef, Boolean(selected), () => setSelected(undefined));
  const own = useMemo(() => requests.filter(item => item.requesterUserId === currentUserId), [requests, currentUserId]);
  const team = useMemo(() => requests.filter(item => item.directManagerUserId === currentUserId && item.requesterUserId !== currentUserId), [requests, currentUserId]);
  const names = useMemo(() => new Map(people.map(person => [person.id, person.name])), [people]);
  const counts = useMemo(() => summary.reduce<Record<string, number>>((total, item) => ({ ...total, [item.status]: (total[item.status] ?? 0) + 1 }), {}), [summary]);
  const save = async () => {
    if (busy || kind === "vacation" || !reason.trim() || !startsAt || !endsAt) return;
    setBusy(true); setError("");
    try { if (await onCreate({ kind, reason, startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString() })) { setOpen(false); setReason(""); } else setError("Не удалось отправить заявку. Ввод сохранён — попробуйте снова."); } catch (failure) { setError(failure instanceof Error ? failure.message : "Не удалось отправить заявку."); } finally { setBusy(false); }
  };
  const decide = async () => {
    if (busy || !decision || (decision.action === "reject" && !comment.trim())) return;
    setBusy(true);
    try { if (await onAction(decision.request, decision.action, comment)) { setDecision(undefined); setComment(""); } else setError("Действие не подтверждено. Попробуйте снова."); } catch (failure) { setError(failure instanceof Error ? failure.message : "Не удалось подтвердить действие."); } finally { setBusy(false); }
  };
  const name = (id: string) => names.get(id) ?? "Сотрудник";
  return <section className="workspace-view workspace-queue absences-view" aria-label="Отсутствия">
    <WorkspaceSectionHeader motif="absences" className="record-header"><div><span className="record-kicker">Рабочий статус</span><h1>Отсутствия</h1><p>Отсутствия, опоздания и больничные с уведомлением руководителя.</p></div><Button className="ws-section-header-primary" appearance="primary" icon={<Add24Regular />} onClick={() => setOpen(true)}>Сообщить об отсутствии</Button></WorkspaceSectionHeader>
    {canAdmin ? <section className="absence-summary" aria-label="Сводка присутствия">{(Object.keys(statusLabels) as PresenceSummaryItem["status"][]).map(key => <button type="button" key={key} {...summaryFocusTarget} data-presence-status={key} aria-label={interfaceMessage("{0}: {1}. Открыть список сотрудников", [statusLabels[key], counts[key] ?? 0])} aria-haspopup="dialog" aria-expanded={presenceOpen && presenceStatus === key} onClick={() => { setPresenceStatus(key); setPresenceOpen(true); }}><strong>{counts[key] ?? 0}</strong><span>{statusLabels[key]}</span></button>)}</section> : null}
    {canAdmin ? <PresenceSummaryDialog open={presenceOpen} status={presenceStatus} summary={summary} requests={requests} people={people} token={token} onClose={() => setPresenceOpen(false)} /> : null}
    <AbsenceQueues own={own} team={team} summary={summary} canAdmin={canAdmin} names={names} currentUserId={currentUserId} onSelect={setSelected} />
    <AnimatePresence>{selected ? <Portal><div className="absence-drawer-scrim" role="presentation" onMouseDown={() => setSelected(undefined)}><aside ref={drawerRef} tabIndex={-1} className="absence-drawer" role="dialog" aria-modal="true" aria-label={interfaceMessage("Заявка: {0}", [labels[selected.kind]])} onMouseDown={(event) => event.stopPropagation()}><header><div><span>Заявка на отсутствие</span><h2>{labels[selected.kind]}</h2></div><Button appearance="subtle" icon={<Dismiss24Regular />} aria-label="Закрыть" onClick={() => setSelected(undefined)} /></header><div className="absence-drawer-status"><strong>{selected.statusLabel}</strong><EmployeeProfileLink userId={selected.requesterUserId} personName={name(selected.requesterUserId)}>{name(selected.requesterUserId)}</EmployeeProfileLink></div><dl><div><dt>Начало</dt><dd>{absenceDate(selected.startsAt)}</dd></div><div><dt>Окончание</dt><dd>{absenceDate(selected.endsAt)}</dd></div><div><dt>Причина</dt><dd>{selected.reason}</dd></div></dl><footer>{selected.kind === "sick_leave" && selected.documentStatus !== "uploaded" ? <label className="fui-Button">Прикрепить заключение<input hidden type="file" accept="application/pdf,image/*" onChange={event => { const file = event.target.files?.[0]; if (file) void onUploadDocument(selected.id, file); }} /></label> : null}{selected.allowedActions.map(action => <Button key={action} appearance={action === "reject" ? "secondary" : action === "cancel" ? "subtle" : "primary"} onClick={() => setDecision({ request: selected, action })}>{action === "approve" ? "Согласовать" : action === "acknowledge" ? "Подтвердить" : action === "reject" ? "Отклонить" : "Отменить заявку"}</Button>)}</footer></aside><SurfaceExit panel=".absence-drawer" to="20px 0" /></div></Portal> : null}</AnimatePresence>
    <Dialog open={open} onOpenChange={(_, data) => { if (!busy) setOpen(data.open); }}><DialogSurface className="absence-form-dialog"><DialogBody><DialogTitle>Новое отсутствие</DialogTitle><DialogContent>{error ? <WorkspaceNotice tone="error" role="alert">{error}</WorkspaceNotice> : null}{kind === "vacation" ? <WorkspaceNotice tone="info">Для отпуска откройте отдельный раздел «Отпуска». Черновик помощника не был отправлен как другое отсутствие.</WorkspaceNotice> : null}<Field label="Тип"><WorkspaceSelect value={kind} onChange={event => setKind(event.target.value as AbsenceKind)}>{Object.entries(labels).filter(([key]) => key !== "vacation" || kind === "vacation").map(([key, label]) => <option key={key} value={key}>{label}</option>)}</WorkspaceSelect></Field><Field label="Причина" required><Textarea value={reason} onChange={(_, data) => setReason(data.value)} /></Field><Field label="Начало"><WorkspaceDateTimePicker ariaLabel="Начало отсутствия" value={startsAt} onChange={setStartsAt} /></Field><Field label="Окончание"><WorkspaceDateTimePicker ariaLabel="Окончание отсутствия" value={endsAt} min={startsAt} onChange={setEndsAt} /></Field></DialogContent><DialogActions><Button disabled={busy} onClick={() => setOpen(false)}>Отмена</Button><Button appearance="primary" disabled={busy || kind === "vacation" || !reason.trim()} onClick={() => void save()}>Отправить руководителю</Button></DialogActions></DialogBody></DialogSurface></Dialog>
    <Dialog open={decision !== undefined} onOpenChange={(_, data) => { if (!busy && !data.open) setDecision(undefined); }}><DialogSurface className="absence-decision-dialog"><DialogBody><DialogTitle>{decision?.action === "reject" ? "Отклонить заявку" : "Подтвердить действие"}</DialogTitle><DialogContent>{error ? <WorkspaceNotice tone="error" role="alert">{error}</WorkspaceNotice> : null}<Field label={decision?.action === "reject" ? "Причина отказа" : "Комментарий"} required={decision?.action === "reject"}><Textarea value={comment} onChange={(_, data) => setComment(data.value)} /></Field></DialogContent><DialogActions><Button disabled={busy} onClick={() => setDecision(undefined)}>Отмена</Button><Button appearance={decision?.action === "reject" ? "secondary" : "primary"} disabled={busy || (decision?.action === "reject" && !comment.trim())} onClick={() => void decide()}>Подтвердить</Button></DialogActions></DialogBody></DialogSurface></Dialog>
  </section>;
}

const AbsenceQueues = memo(function AbsenceQueues({ own, team, summary, canAdmin, names, currentUserId, onSelect }: {
  own: readonly AbsenceRequest[]; team: readonly AbsenceRequest[]; summary: readonly PresenceSummaryItem[];
  canAdmin: boolean; names: ReadonlyMap<string, string>; onSelect: (item: AbsenceRequest) => void;
  readonly currentUserId: string;
}) {
  const name = (id: string) => names.get(id) ?? "Сотрудник";
  const presence = useMemo(() => summary.map(item => ({ ...item, id: item.userId })), [summary]);
  return <div className="absence-canvas">
    <section className="absence-column"><header><span>Личный контур</span><h2>Мои заявки</h2></header>
      <ProgressiveRecordList className="absence-column-records" items={own} resetKey={currentUserId} focusSelector=".absence-card"
        empty={<div className="absence-empty"><CalendarLtr24Regular /><p>Заявок пока нет</p><span>Новое отсутствие появится здесь после отправки.</span></div>}>
        {item => <AbsenceCard key={item.id} item={item} personId={item.directManagerUserId} name={name(item.directManagerUserId)} onSelect={() => onSelect(item)} />}
      </ProgressiveRecordList>
    </section>
    <section className="absence-column"><header><span>Команда</span><h2>Требуют решения</h2></header>
      <ProgressiveRecordList className="absence-column-records" items={team} resetKey={currentUserId} focusSelector=".absence-card"
        empty={<div className="absence-empty"><Checkmark24Regular /><p>Очередь свободна</p><span>Новых решений от команды сейчас нет.</span></div>}>
        {item => <AbsenceCard key={item.id} item={item} personId={item.requesterUserId} name={name(item.requesterUserId)} onSelect={() => onSelect(item)} />}
      </ProgressiveRecordList>
    </section>
    {canAdmin && presence.length ? <section className="absence-column absence-presence"><header><span>Организация</span><h2>Сегодня</h2></header>
      <ProgressiveRecordList className="absence-column-records" items={presence} resetKey={currentUserId} focusSelector=".absence-presence-row">
        {item => <button type="button" key={item.id} className="absence-presence-row"><span className={`absence-presence-dot is-${item.status}`} /><EmployeeProfileLink userId={item.userId} personName={name(item.userId)}><strong>{name(item.userId)}</strong></EmployeeProfileLink><small>{statusLabels[item.status] ?? item.status}</small></button>}
      </ProgressiveRecordList>
    </section> : null}
  </div>;
});

function AbsenceCard({ item, personId, name, onSelect }: { readonly item: AbsenceRequest; readonly personId: string; readonly name: string; readonly onSelect: () => void }) {
  return <button type="button" className="absence-card" onClick={onSelect}><span className={`absence-kind-mark is-${item.kind}`} /><span className="absence-card-main"><span><strong>{labels[item.kind]}</strong><small>{item.statusLabel}</small></span><p>{item.reason}</p><time>{absenceDate(item.startsAt)} — {absenceDate(item.endsAt)}</time><EmployeeProfileLink userId={personId} personName={name}><em>{name}</em></EmployeeProfileLink>{item.documentStatus === "overdue" ? <b>Нужно заключение</b> : null}</span></button>;
}
