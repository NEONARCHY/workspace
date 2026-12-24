import { useId, useRef, useState } from "react";
import type { AnnualReport, MonthlyReportFile } from "@yuksalish/contracts";
import { translateText } from "@yuksalish/i18n";
import { Button, Field, Spinner, Tab, TabList, Textarea } from "@fluentui/react-components";
import {
  ArrowClockwise20Regular, ArrowDownload20Regular, Attach20Regular, CalendarLtr20Regular,
  DocumentBulletList24Regular, History20Regular, PeopleTeam20Regular,
} from "@fluentui/react-icons";
import { interfaceDateTimeFormatter } from "./date-time-format";
import { useInterfaceLocale, useInterfaceMessages } from "./useInterfaceLocale";
import { EmployeeAvatar } from "./EmployeeAvatar";
import { MonthlyReportsView, saveReportBlob } from "./MonthlyReportsView";
import { useAnnualReport } from "./useMonthlyReports";
import type { MonthlyReportsResource } from "./useMonthlyReports";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { WorkspaceSectionHeader } from "./WorkspaceSectionHeader";
import { loadAnnualReportFile, loadAnnualReportTemplate, submitAnnualReport } from "./workspace-api";

type ReportTab = "monthly" | "annual";
const tashkent: Intl.DateTimeFormatOptions = {
  timeZone: "Asia/Tashkent",
  year: "numeric", month: "numeric", day: "numeric",
  hour: "numeric", minute: "numeric", second: "numeric",
};

export function ReportsSection({ token, resource, annualFocusRevision }: {
  readonly token: string;
  readonly resource: MonthlyReportsResource;
  readonly annualFocusRevision?: number;
}) {
  const id = useId();
  const [choice, setChoice] = useState<{ tab: ReportTab; revision?: number }>();
  const tab = choice && choice.revision === annualFocusRevision
    ? choice.tab : annualFocusRevision === undefined ? "monthly" : "annual";
  return <div className="reports-section">
    <TabList selectedValue={tab} aria-label="Виды отчётов" onTabSelect={(_, data) => {
      if (data.value === "monthly" || data.value === "annual") {
        setChoice({ tab: data.value, revision: annualFocusRevision });
      }
    }}>
      <Tab value="monthly" id={id + "-monthly-tab"} aria-controls={id + "-monthly"}>Месячный отчёт</Tab>
      <Tab value="annual" id={id + "-annual-tab"} aria-controls={id + "-annual"}>Годовой отчёт</Tab>
    </TabList>
    <div role="tabpanel" id={id + "-monthly"} aria-labelledby={id + "-monthly-tab"} hidden={tab !== "monthly"}>
      <MonthlyReportsView token={token} resource={resource} />
    </div>
    <div role="tabpanel" id={id + "-annual"} aria-labelledby={id + "-annual-tab"} hidden={tab !== "annual"}>
      <AnnualReportsView token={token} active={tab === "annual"} />
    </div>
  </div>;
}

function AnnualReportsView({ token, active }: { readonly token: string; readonly active: boolean }) {
  const interfaceMessage = useInterfaceMessages();
  const id = useId();
  const { data, error, loading, refresh } = useAnnualReport(token, active);
  const locale = useInterfaceLocale();
  const dates = interfaceDateTimeFormatter(locale, tashkent);
  const reportTitle = locale === "ru" || !data ? null : locale === "uz_latn"
    ? `${data.year}-yil uchun yillik hisobot` : `${data.year}-йил учун йиллик ҳисобот`;
  const fileInput = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [sent, setSent] = useState<AnnualReport>();
  const [submissionId, setSubmissionId] = useState(() => crypto.randomUUID());
  const [files, setFiles] = useState<readonly File[]>([]);
  const [comment, setComment] = useState("");
  const own = data?.report ?? sent;
  const lateStatus = translateText("Сдан с опозданием", locale);
  const submitLabel = data?.deadlinePassed ? translateText("Отправить с опозданием", locale) : "Отправить отчёт";
  const pendingStatus = data?.deadlinePassed
    ? translateText("Приём с опозданием открыт", locale)
    : "Ежедневное напоминание в 09:00 по Ташкенту";
  const reportStatus = own ? (own.isLate ? lateStatus : "Отчёт сдан")
    : data?.canSubmit ? pendingStatus : "У вас нет доступа к отправке отчёта";

  const run = async (action: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setActionError("");
    try { await action(); }
    catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Не удалось выполнить действие");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const upload = () => run(async () => {
    if (!files.length || files.length > 5 || files.some(file => file.size === 0 || file.size > 25 * 1024 * 1024)
      || files.reduce((size, file) => size + file.size, 0) > 50 * 1024 * 1024) {
      throw new Error("Прикрепите от 1 до 5 непустых файлов. Каждый до 25 МБ, вместе до 50 МБ.");
    }
    const report = await submitAnnualReport(token, { id: submissionId, comment }, files);
    setSent(report);
    setFiles([]);
    setComment("");
    if (fileInput.current) fileInput.current.value = "";
    await refresh();
  });
  const download = (report: AnnualReport, file: MonthlyReportFile) => run(async () => {
    saveReportBlob(await loadAnnualReportFile(token, report.id, file.id), file.name);
  });
  const showFiles = (report: AnnualReport) => <div className="monthly-reports-files">
    {report.files.map(file => <Button key={file.id} size="small" icon={<ArrowDownload20Regular />}
      disabled={busy} onClick={() => void download(report, file)}><span translate="no">{file.name}</span></Button>)}
  </div>;
  const submitted = data?.members.filter(member => member.report).length ?? 0;
  return <section className="workspace-view workspace-queue monthly-reports-page annual-reports-page" aria-labelledby={id + "-title"}>
    <WorkspaceSectionHeader motif="calendar">
      <div>
        <span className="view-kicker">Центральный аппарат</span>
        <h1 id={id + "-title"}>{reportTitle ?? <>Годовой отчёт{data ? interfaceMessage(" за {0} год", [data.year]) : ""}</>}</h1>
      </div>
      <div className="toolbar-actions monthly-reports-toolbar">
        <Button className="ws-section-header-primary" icon={<ArrowDownload20Regular />} disabled={busy}
          onClick={() => void run(async () => saveReportBlob(
            await loadAnnualReportTemplate(token), "Yillik_hisobot_2026_shakli.docx",
          ))}>Скачать шаблон отчёта</Button>
        <Button icon={<ArrowClockwise20Regular />} disabled={busy || loading} onClick={() => void refresh()}>
          Обновить
        </Button>
      </div>
    </WorkspaceSectionHeader>
    <div className="monthly-reports-content" aria-busy={loading}>
      {error && <WorkspaceNotice tone="error" actions={<Button onClick={() => void refresh()}>Повторить</Button>}>{error}</WorkspaceNotice>}
      {actionError && <WorkspaceNotice tone="error">{actionError}</WorkspaceNotice>}
      {sent && <WorkspaceNotice tone="success" role="status">{sent.isLate
        ? translateText("Отчёт отправлен с опозданием.", locale)
        : "Годовой отчёт отправлен."}</WorkspaceNotice>}
      {loading && <div className="monthly-reports-panel monthly-reports-loading"><Spinner label="Загрузка годового отчёта" /></div>}
      {data && <>
        <section className="monthly-reports-panel monthly-reports-period" aria-label="Срок сдачи">
          <div className="monthly-reports-deadline">
            <span className="monthly-reports-icon" aria-hidden="true"><CalendarLtr20Regular /></span>
            <div>
              <h2>Срок сдачи</h2>
              <p><time dateTime={data.deadline}>{dates.format(new Date(data.deadline))}</time> по Ташкенту</p>
            </div>
          </div>
          <p>{data.status === "closed" ? "Приём отчётов завершён"
            : data.status === "upcoming" ? <>Приём откроется <time dateTime={data.opensAt}>{dates.format(new Date(data.opensAt))}</time> по Ташкенту</>
              : reportStatus}</p>
        </section>
        <div className="monthly-reports-work">
          {data.canSubmit && !own && <section className="monthly-reports-panel monthly-reports-upload" aria-label="Отправка годового отчёта">
            <header className="monthly-reports-panel-heading">
              <span className="monthly-reports-icon" aria-hidden="true"><DocumentBulletList24Regular /></span>
              <h2>Отправка отчёта</h2>
            </header>
            <div className="monthly-reports-attachments">
              <input className="monthly-reports-file-input" aria-label="Файлы годового отчёта" ref={fileInput} type="file" multiple
                tabIndex={-1} disabled={busy} onChange={event => {
                  setFiles(Array.from(event.target.files ?? []));
                  setSubmissionId(crypto.randomUUID());
                }} />
              <Button icon={<Attach20Regular />} disabled={busy} onClick={() => fileInput.current?.click()}>
                Прикрепить файлы отчёта
              </Button>
              <p>До 5 файлов. Каждый до 25 МБ, вместе до 50 МБ.</p>
              {files.length > 0 && <ul aria-label="Прикреплённые файлы">{files.map((file, index) =>
                <li translate="no" key={`${index}-${file.name}`}>{file.name}</li>)}</ul>}
            </div>
            <Field label="Комментарий к отчёту (необязательно)">
              <Textarea value={comment} maxLength={4000} disabled={busy} onChange={(_, value) => {
                setComment(value.value);
                setSubmissionId(crypto.randomUUID());
              }} />
            </Field>
            <Button className="monthly-reports-submit" appearance="primary" disabled={busy || !files.length}
              onClick={() => void upload()}>{busy ? "Отправляем…" : submitLabel}</Button>
          </section>}
          <section className="monthly-reports-panel monthly-reports-own" aria-label="Мой годовой отчёт">
            <header className="monthly-reports-panel-heading">
              <span className="monthly-reports-icon" aria-hidden="true"><History20Regular /></span>
              <h2>Мой отчёт</h2>
            </header>
            {own ? <article className="monthly-reports-history">
              <time dateTime={own.submittedAt}>{dates.format(new Date(own.submittedAt))}</time>
              {own.isLate && <span className="monthly-reports-person-status">{lateStatus}</span>}
              {own.comment && <p translate="no">{own.comment}</p>}
              {showFiles(own)}
            </article> : <p>Отчёт ещё не отправлен.</p>}
          </section>
        </div>
        {data.canReview && <section className="monthly-reports-panel monthly-reports-review" aria-label="Годовые отчёты сотрудников ЦА">
          <header className="monthly-reports-review-heading">
            <div className="monthly-reports-panel-heading">
              <span className="monthly-reports-icon" aria-hidden="true"><PeopleTeam20Regular /></span>
              <h2>Отчёты сотрудников ЦА</h2>
            </div>
            {data.members.length > 0 && <p className="monthly-reports-counts">
              <strong>{interfaceMessage("Сдали {0} из {1}", [submitted, data.members.length])}</strong><span>{interfaceMessage("Не сдали {0}", [data.members.length - submitted])}</span>
            </p>}
          </header>
          {data.members.length > 0 ? <ul className="monthly-reports-roster" aria-label="Сотрудники ЦА" tabIndex={0}>
            {data.members.map(member => <li className="monthly-reports-person" key={member.userId}>
              <div className="monthly-reports-person-identity">
                <EmployeeAvatar name={member.name} size={32} aria-hidden />
                <div><strong translate="no">{member.name}</strong><small>{member.department}</small></div>
              </div>
              <div className="monthly-reports-person-report">
                <span className="monthly-reports-person-status" data-submitted={Boolean(member.report)}>{member.report?.isLate ? lateStatus : member.report ? "Сдан" : "Не сдан"}</span>
                {member.report && <>
                  <time dateTime={member.report.submittedAt}>{dates.format(new Date(member.report.submittedAt))}</time>
                  {member.report.comment && <p translate="no">{member.report.comment}</p>}
                  {showFiles(member.report)}
                </>}
              </div>
            </li>)}
          </ul> : <p>Список сотрудников пока пуст.</p>}
        </section>}
      </>}
    </div>
  </section>;
}
