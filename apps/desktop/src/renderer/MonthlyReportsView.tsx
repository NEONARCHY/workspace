import { formatRussianDate, formatRussianDateTime, interfaceDateTimeFormatter } from "./date-time-format";
import { useInterfaceLocale, useInterfaceMessages } from "./useInterfaceLocale";
import { getInterfaceLocale, translateText, type Locale } from "@yuksalish/i18n";
import { memo, useEffect, useId, useRef, useState } from "react";
import type { MonthlyCalendarDay, MonthlyReport, MonthlyReportFile } from "@yuksalish/contracts";
import { Button, Checkbox, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Spinner, Textarea } from "@fluentui/react-components";
import {
  ArrowClockwise20Regular,
  ArrowDownload20Regular,
  Attach20Regular,
  CalendarLtr20Regular,
  CalendarLtr24Regular,
  ChevronDown20Regular,
  DocumentBulletList24Regular,
  History20Regular,
  PeopleTeam20Regular,
} from "@fluentui/react-icons";
import { WorkspaceDialog, focusWorkspaceDialog } from "./WorkspaceDialog";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { WorkspaceSectionHeader } from "./WorkspaceSectionHeader";
import { WorkspaceSelect } from "./WorkspaceSelect";
import { authorizeMonthlyPayroll, loadMonthlyCalendar, loadMonthlyReportFile, loadMonthlyReportTemplate, markWorkspaceNotificationRead, saveMonthlyCalendar, submitMonthlyReport } from "./workspace-api";
import type { MonthlyReportsResource } from "./useMonthlyReports";
import { getApiBaseUrl } from "./api-origin";
import { EmployeeAvatar } from "./EmployeeAvatar";
import "./monthly-reports.css";

export function monthlyLabel(month: string, locale: Locale = getInterfaceLocale()) {
  return interfaceDateTimeFormatter(locale, { month: "long", year: "numeric", timeZone: "Asia/Tashkent" })
    .format(new Date(`${month}T12:00:00Z`));
}
export function saveReportBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = name; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
export async function downloadMonthlyTemplate(token: string) {
  saveReportBlob(await loadMonthlyReportTemplate(token), "oylik-hisobot.docx");
}

export function MonthlyReportsView({ token, resource, open, onClose, onAfterClose }: {
  readonly token: string;
  readonly resource: MonthlyReportsResource;
  readonly open?: boolean;
  readonly onClose?: () => void;
  readonly onAfterClose?: (closedSurface: HTMLElement | null) => void;
}) {
  const interfaceMessage = useInterfaceMessages();
  const { data, error, loading, refresh } = resource;
  const locale = useInterfaceLocale();
  const id = useId();
  const [selected, setSelected] = useState("");
  const month = data?.cycles.find(item => item.month === selected)?.month
    || data?.activeMonth || data?.cycles[0]?.month || "";
  const cycle = data?.cycles.find(item => item.month === month);
  const deadline = cycle?.deadline ? new Date(cycle.deadline) : null;
  const [drafts, setDrafts] = useState<ReadonlyMap<string, { files: readonly File[]; comment: string; submissionId: string }>>(() => new Map());
  const draft = drafts.get(month);
  const files = draft?.files ?? [];
  const comment = draft?.comment ?? "";
  const [authorizationComment, setAuthorizationComment] = useState("");
  const [emptySubmissionId] = useState(() => crypto.randomUUID());
  const submissionId = draft?.submissionId ?? emptySubmissionId;
  const updateDraft = (value: { files?: readonly File[]; comment?: string }) => setDrafts(current => new Map(current).set(month,
    { files: [], comment: "", ...current.get(month), ...value, submissionId: crypto.randomUUID() }));
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [confirmPayroll, setConfirmPayroll] = useState(false);
  const surface = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const run = async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true); setActionError(""); setNotice("");
    try { await action(); } catch (cause) { setActionError(cause instanceof Error ? cause.message : "Не удалось выполнить действие"); }
    finally { running.current = false; setBusy(false); }
  };
  const upload = () => run(async () => {
    if (!month || !files.length) throw new Error("Выберите отчётный месяц и хотя бы один файл");
    if (files.length > 5 || files.some(file => !file.size || file.size > 25 * 1024 * 1024)
      || files.reduce((sum, file) => sum + file.size, 0) > 50 * 1024 * 1024) throw new Error("До 5 непустых файлов, каждый до 25 МБ, вместе до 50 МБ");
    const submitted = await submitMonthlyReport(token, { id: submissionId, month, comment }, files);
    updateDraft({ files: [], comment: "" });
    if (fileInput.current) fileInput.current.value = "";
    setNotice(submitted.isLate ? translateText("Отчёт отправлен с опозданием.", locale) : "Отчёт отправлен. Предыдущие версии сохранены в истории.");
    await refresh();
  });
  const download = (report: MonthlyReport, file: MonthlyReportFile) => run(async () => {
    saveReportBlob(await loadMonthlyReportFile(token, report.id, file.id), file.name);
  });
  const history = data?.reports.filter(report => report.month === month) ?? [];
  const changeMonth = (value: string) => {
    if (fileInput.current) fileInput.current.value = "";
    setSelected(value); setConfirmPayroll(false); setAuthorizationComment("");
    setActionError(""); setNotice("");
  };
  const payrollNotice = data?.payrollNotice;
  const toolbar = <div className="toolbar-actions monthly-reports-toolbar">
    <Button className={onClose ? undefined : "ws-section-header-primary"} icon={<ArrowDownload20Regular />} disabled={busy} onClick={() => void run(() => downloadMonthlyTemplate(token))}>
      Скачать шаблон отчёта
    </Button>
    <Button icon={<ArrowClockwise20Regular />} disabled={busy} onClick={() => void refresh()}>Обновить</Button>
  </div>;
  const calendar = data?.canConfigure ? <MonthlyCalendar token={token} onSaved={refresh} /> : null;

  const content = <div className="monthly-reports-content" aria-busy={loading}>
    {onClose && toolbar}
    {(error || actionError) && <WorkspaceNotice tone="error" role="alert" actions={error ? <Button onClick={() => void refresh()}>Повторить загрузку</Button> : undefined}>{actionError || error}</WorkspaceNotice>}
    {notice && <WorkspaceNotice tone="success" role="status">{notice}</WorkspaceNotice>}
    {loading && <div className="monthly-reports-panel monthly-reports-loading"><Spinner label="Загрузка ежемесячных отчётов" /></div>}
    {payrollNotice && <section className="monthly-reports-panel monthly-reports-payroll" aria-label="Разрешение на начисление зарплаты">
      <div>
        <h2>{interfaceMessage("Разрешено начисление ЗП · {0}", [monthlyLabel(payrollNotice.month, locale)])}</h2>
        <p>{payrollNotice.authorizedByName}{payrollNotice.authorizedAt ? " · " + formatRussianDateTime(new Date(payrollNotice.authorizedAt)) : ""}</p>
        {payrollNotice.comment && <p>{payrollNotice.comment}</p>}
      </div>
      <Button disabled={busy} onClick={() => void run(async () => {
        if (data?.payrollNoticeId) await markWorkspaceNotificationRead(token, data.payrollNoticeId);
        await refresh(); setNotice("Получение разрешения подтверждено.");
      })}>Подтвердить получение</Button>
    </section>}
    <div className="monthly-reports-workspace">
      {data && !data.cycles.length && <section className="monthly-reports-panel monthly-reports-empty">
          <span className="monthly-reports-icon" aria-hidden="true"><CalendarLtr24Regular /></span>
          <div>
            <h2>Сбор отчётов ещё не открыт</h2>
            <p>Сбор начинается 20-го числа каждого месяца. До открытия можно скачать шаблон и подготовить отчёт.</p>
          </div>
      </section>}
      {cycle && <>
        <section className="monthly-reports-panel monthly-reports-period" aria-label="Отчётный период">
          <Field label="Отчётный месяц">
            <WorkspaceSelect aria-label="Отчётный месяц" value={month} disabled={busy} onChange={event => changeMonth(event.target.value)}>
              {data?.cycles.map(item => <option key={item.month} value={item.month}>{monthlyLabel(item.month, locale)}</option>)}
            </WorkspaceSelect>
          </Field>
          <div className="monthly-reports-deadline">
            <span className="monthly-reports-icon" aria-hidden="true"><CalendarLtr20Regular /></span>
            {deadline ? <div>
              <strong>{translateText("Срок сдачи", locale)} · <time dateTime={cycle.deadline ?? undefined}>
                {interfaceDateTimeFormatter(locale, {
                  day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Tashkent",
                }).format(deadline)}
              </time></strong>
              <p>{translateText(cycle.canSubmit
                ? "По Ташкенту. После срока можно отправить отчёт с опозданием."
                : "По Ташкенту", locale)}</p>
            </div> : <div>
              <strong>{interfaceMessage("Напоминание · {0}", [interfaceDateTimeFormatter(locale, { day: "numeric", month: "long", timeZone: "Asia/Tashkent" }).format(new Date(cycle.reminderOn + "T12:00:00Z"))])}</strong>
              <p>За три рабочих дня до конца месяца</p>
            </div>}
          </div>
        </section>
        {cycle.authorizedAt && <WorkspaceNotice tone="success">{interfaceMessage("Начисление заработной платы разрешено · {0}. Отчёты за этот месяц закрыты для изменений.{1}", [(cycle.authorizedByName) ?? "", cycle.comment && " Комментарий: " + cycle.comment])}</WorkspaceNotice>}
        <div className="monthly-reports-work">
          {cycle.canSubmit && !cycle.authorizedAt && <section className="monthly-reports-panel monthly-reports-upload" aria-label="Отправка ежемесячного отчёта">
            <header className="monthly-reports-panel-heading">
              <span className="monthly-reports-icon" aria-hidden="true"><DocumentBulletList24Regular /></span>
              <h2>{history.length ? "Новая версия отчёта" : "Отправка отчёта"}</h2>
            </header>
            <div className="monthly-reports-attachments">
              <input id={id + "-files"} aria-label="Файлы отчёта" className="monthly-reports-file-input" ref={fileInput} type="file" multiple tabIndex={-1} disabled={busy} onChange={event => updateDraft({ files: Array.from(event.target.files ?? []) })} />
              <Button icon={<Attach20Regular />} disabled={busy} onClick={() => fileInput.current?.click()}>Прикрепить файлы отчёта</Button>
              <p>До 5 файлов. Каждый до 25 МБ, вместе до 50 МБ.</p>
              {files.length > 0 && <ul>{files.map((file, index) => <li key={index + ":" + file.name}>{interfaceMessage("{0} · {1} КБ", [file.name, Math.ceil(file.size / 1024)])}</li>)}</ul>}
            </div>
            <Field label="Комментарий к отчёту (необязательно)"><Textarea data-satin-excluded value={comment} maxLength={4000} disabled={busy} onChange={(_, value) => updateDraft({ comment: value.value })} /></Field>
            <Button className="monthly-reports-submit" appearance="primary" disabled={busy || !files.length} onClick={() => void upload()}>{busy ? "Отправляем…" : cycle.deadlinePassed ? translateText("Отправить с опозданием", locale) : "Отправить отчёт"}</Button>
          </section>}
          <section className="monthly-reports-panel monthly-reports-own" aria-label="История моих отчётов">
            <header className="monthly-reports-panel-heading">
              <span className="monthly-reports-icon" aria-hidden="true"><History20Regular /></span>
              <h2>Мои отчёты</h2>
            </header>
            {!history.length && <p>Вы ещё не отправили отчёт за этот месяц.</p>}
            {!cycle.authorizedAt && !cycle.canSubmit && <p>Отправка отчёта за этот месяц недоступна для вашей учётной записи.</p>}
            {history.map(report => <article className="monthly-reports-history" key={report.id}>
              <strong>{interfaceMessage("Версия {0}", [report.revision])}</strong><time dateTime={report.submittedAt}>{formatRussianDateTime(new Date(report.submittedAt))}</time>
              {report.isLate && <span className="monthly-reports-person-status">{translateText("Сдан с опозданием", locale)}</span>}
              {report.comment && <p>{report.comment}</p>}
              <div className="monthly-reports-files">{report.files.map(file => <Button size="small" icon={<ArrowDownload20Regular />} disabled={busy} key={file.id} onClick={() => void download(report, file)}>{file.name}</Button>)}</div>
            </article>)}
          </section>
        </div>
        {data?.canReview && <section className="monthly-reports-panel monthly-reports-review" aria-label="Сдача отчётов сотрудниками ЦА">
          <header className="monthly-reports-review-heading">
            <div className="monthly-reports-panel-heading">
              <span className="monthly-reports-icon" aria-hidden="true"><PeopleTeam20Regular /></span>
              <h2>Отчёты сотрудников ЦА</h2>
            </div>
            <p className="monthly-reports-counts"><strong>{interfaceMessage("Сдали {0} из {1}", [cycle.submitted, cycle.total])}</strong><span>{interfaceMessage("Не сдали {0}", [cycle.total - cycle.submitted])}</span></p>
          </header>
          {cycle.members.length > 0 ? <ul className="monthly-reports-roster" aria-label="Сотрудники отчётного месяца" tabIndex={0}>
            {cycle.members.map(member => <li className="monthly-reports-person" key={member.userId}>
              <div className="monthly-reports-person-identity"><EmployeeAvatar name={member.name} size={32} aria-hidden /><div><strong translate="no">{member.name}</strong><small>{member.department}</small></div></div>
              <div className="monthly-reports-person-report">
                <div><span className="monthly-reports-person-status" data-submitted={Boolean(member.report)}>{member.report?.isLate ? translateText("Сдан с опозданием", locale) : member.report ? "Сдан" : "Не сдан"}</span>
                  {member.report && <small>{interfaceMessage("{0} · версия {1}", [formatRussianDateTime(new Date(member.report.submittedAt)), member.report.revision])}</small>}</div>
                {member.report?.files.length ? <div className="monthly-reports-files">{member.report.files.map(file => <Button key={file.id} size="small" icon={<ArrowDownload20Regular />} disabled={busy} onClick={() => member.report && void download(member.report, file)}>{file.name}</Button>)}</div> : null}
                {member.report?.comment && <p>{member.report.comment}</p>}
              </div>
            </li>)}
          </ul> : <p>Сотрудников ЦА в этом отчётном месяце нет.</p>}
          {data.canAuthorize && !cycle.authorizedAt && <div className="monthly-reports-authorization">
            <h3>Разрешение на начисление заработной платы</h3>
            <Field label="Комментарий к разрешению (необязательно)"><Textarea data-satin-excluded maxLength={4000} value={authorizationComment} disabled={busy} onChange={(_, value) => setAuthorizationComment(value.value)} /></Field>
            {!confirmPayroll ? <Button disabled={busy} onClick={() => setConfirmPayroll(true)}>Разрешить начисление заработной платы</Button> : <WorkspaceNotice tone="warning" actions={<><Button appearance="primary" disabled={busy} onClick={() => void run(async () => {
              await authorizeMonthlyPayroll(token, month, authorizationComment);
              setConfirmPayroll(false); await refresh(); setNotice("Разрешение сохранено. Главному бухгалтеру отправлено уведомление.");
            })}>{interfaceMessage("Подтвердить разрешение за {0}", [monthlyLabel(month, locale)])}</Button><Button disabled={busy} onClick={() => setConfirmPayroll(false)}>Отмена</Button></>}>
              {interfaceMessage("Сдали {0} из {1}. После разрешения изменение отчётов закроется.", [cycle.submitted, cycle.total])}
            </WorkspaceNotice>}
          </div>}
        </section>}
      </>}
      {calendar}
    </div>
  </div>;
  if (onClose) return <WorkspaceDialog open={Boolean(open)} onAfterClose={() => onAfterClose?.(surface.current)} onOpenChange={(_, value) => { if (!value.open && !busy) onClose(); }} onAfterOpen={() => focusWorkspaceDialog(surface.current)}>
    <DialogSurface ref={surface} className="monthly-reports-dialog"><DialogBody>
      <DialogTitle action={<Button disabled={busy} onClick={onClose}>Закрыть</Button>}>Ойлик ҳисоботлар</DialogTitle>
      <DialogContent>{content}</DialogContent>
      <DialogActions><Button disabled={busy} onClick={onClose}>Вернуться в рабочее пространство</Button></DialogActions>
    </DialogBody></DialogSurface>
  </WorkspaceDialog>;
  return <section className="workspace-view workspace-queue monthly-reports-page" aria-labelledby={id + "-title"}>
    <WorkspaceSectionHeader motif="calendar">
      <div>
        <span className="view-kicker">Центральный аппарат</span>
        <h1 id={id + "-title"}>Ойлик ҳисоботлар</h1>
        <p>Ежемесячные отчёты и разрешение на начисление зарплаты</p>
      </div>
      {toolbar}
    </WorkspaceSectionHeader>
    {content}
  </section>;
}

const MonthlyCalendar = memo(function MonthlyCalendar({ token, onSaved }: { readonly token: string; readonly onSaved: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState<readonly MonthlyCalendarDay[]>();
  const [day, setDay] = useState(""); const [note, setNote] = useState(""); const [working, setWorking] = useState(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  useEffect(() => {
    if (!open || days) return;
    const controller = new AbortController();
    void loadMonthlyCalendar(token, controller.signal).then(value => { if (!controller.signal.aborted) setDays(value); })
      .catch(() => { if (!controller.signal.aborted) setError("Не удалось загрузить рабочий календарь"); });
    return () => controller.abort();
  }, [token, open, days]);
  return <details className="monthly-reports-panel monthly-reports-calendar" onToggle={event => {
    const next = event.currentTarget.open; if (next && !open) setError(""); setOpen(next);
  }}>
    <summary>
      <span className="monthly-reports-icon" aria-hidden="true"><CalendarLtr20Regular /></span>
      <span className="monthly-reports-calendar-title"><strong>Рабочий календарь</strong><small>Праздники и переносы</small></span>
      <ChevronDown20Regular className="monthly-reports-calendar-chevron" aria-hidden="true" />
    </summary>
    <div className="monthly-reports-calendar-body">
      <p>Рабочие дни по умолчанию — с понедельника по пятницу. Здесь можно задать исключения.</p>
      {error && <WorkspaceNotice tone="error" role="alert">{error}</WorkspaceNotice>}
      <div className="monthly-reports-calendar-fields">
        <Field label="Дата исключения"><Input type="date" value={day} disabled={busy} onChange={(_, v) => setDay(v.value)} /></Field>
        <Field label="Причина или название праздника"><Input value={note} maxLength={300} disabled={busy} onChange={(_, v) => setNote(v.value)} /></Field>
      </div>
      <Checkbox label="Рабочий день" checked={working} disabled={busy} onChange={(_, v) => setWorking(v.checked === true)} />
      <Button disabled={busy || !day || !note.trim()} onClick={() => { setBusy(true); setError(""); void saveMonthlyCalendar(token, { day, note, working }).then(async () => { setDays(await loadMonthlyCalendar(token)); await onSaved(); setNote(""); }).catch(cause => setError(cause instanceof Error ? cause.message : "Не удалось сохранить дату")).finally(() => setBusy(false)); }}>Сохранить дату</Button>
      {days?.length ? <ul className="monthly-reports-calendar-days">{days.map(item => <li key={item.day}><time dateTime={item.day}>{formatRussianDate(new Date(item.day + "T12:00:00Z"), { timeZone: "Asia/Tashkent" })}</time><strong>{item.working ? "Рабочий" : "Выходной"}</strong><span>{item.note}</span></li>)}</ul>
        : days && <p>Исключений пока нет.</p>}
      {!days && !error && <Spinner size="tiny" label="Загрузка календаря" />}
    </div>
  </details>;
});

export function MonthlyReportDashboard({ resource, onOpen }: { readonly resource: MonthlyReportsResource; readonly onOpen: (launcher?: HTMLElement) => void }) {
  const interfaceMessage = useInterfaceMessages();
  const locale = useInterfaceLocale();
  const { data, error } = resource;
  if (!data?.dashboardVisible) return null;
  const cycle = data.cycles.find(item => item.month === data.activeMonth);
  return <button type="button" className="monthly-reports-metric" onClick={event => onOpen(event.currentTarget)}>
    <DocumentBulletList24Regular aria-hidden="true" /><div><strong>{interfaceMessage("Ойлик ҳисоботлар · {0}", [(data.activeMonth && monthlyLabel(data.activeMonth, locale)) ?? ""])}</strong><span>{error ? "Не удалось обновить · открыть и повторить" : cycle ? interfaceMessage("Сдали {0} · не сдали {1} · всего {2}", [cycle.submitted, cycle.total - cycle.submitted, cycle.total]) : "Загружаем статистику ЦА…"}</span></div>
    {cycle && <strong>{cycle.total ? Math.round(cycle.submitted / cycle.total * 100) : 0}%</strong>}
  </button>;
}

export function MonthlyReportPrompts({ resource, token, userId, paused, onOpen }: {
  readonly resource: MonthlyReportsResource; readonly token: string; readonly userId: string;
  readonly paused: boolean; readonly onOpen: () => void;
}) {
  const { data } = resource;
  const shown = useRef("");
  useEffect(() => {
    if (!data || paused) return;
    const reason = data.payrollNotice ? `payroll:${data.payrollNotice.month}` : data.reminderMonth ? `report:${data.reminderMonth}` : "";
    if (!reason) return;
    const key = `monthly-report-prompt:${getApiBaseUrl()}:${userId}:${data.today}:${reason}`;
    const show = () => {
      if (document.visibilityState === "hidden" || document.querySelector('[role="dialog"]') || shown.current === key) return;
      try { if (localStorage.getItem(key)) return; } catch { /* Session-only dismissal when storage is unavailable. */ }
      shown.current = key;
      try { localStorage.setItem(key, "shown"); } catch { /* Keep the in-memory mark. */ }
      onOpen();
    };
    const timer = window.setInterval(show, 2_000); show();
    return () => window.clearInterval(timer);
  }, [data, token, userId, paused, onOpen]);
  return null;
}
