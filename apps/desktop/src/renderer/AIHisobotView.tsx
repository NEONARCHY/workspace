import { SurfaceExit } from "./workspace-motion";
import { AnimatePresence } from "framer-motion";
import { useInterfaceMessages } from "./useInterfaceLocale";
import { formatRussianTime } from "./date-time-format";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { LoadingSkeleton, SkeletonBlock } from "./LoadingSkeleton";
import { Input } from "./WorkspaceInput";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { WorkspaceSelect } from "./WorkspaceSelect";
import { employeeDisplayName } from "./employee-display-name";

import {
  CalendarClock24Regular, CalendarLtr24Regular, Clock24Regular,
  DataBarVertical24Regular, DocumentBulletList24Regular, DocumentPdf24Regular,
  Globe24Regular, History24Regular, PeopleTeam24Regular,
  Dismiss24Regular,
} from "@fluentui/react-icons";
import type { HisobotProfile, HisobotReport, HisobotReportingDay, HisobotUnitReport } from "@yuksalish/contracts";

import {
  loadHisobotHistory, loadHisobotProfile, loadHisobotReports, loadHisobotUnitHistory,
  loadHisobotUnitReports, saveHisobotReport, saveHisobotUnitReport,
  acknowledgeHisobotActivityDraft,
  loadHisobotReportingDay, saveHisobotReportingDay,
} from "./workspace-api";
import { WorkspaceDateTimePicker } from "./WorkspaceDateTimePicker";
import { SlidingSegmented } from "./SlidingSegmented";
import type { HisobotDraftHandoff } from "./HisobotDraftPrompt";

const dateLabel = (value: string) => value.split("-").reverse().join(".");
const errorText = (error: unknown) => error instanceof Error ? error.message : "Не удалось загрузить AI Hisobot.";
const nextDate = (value: string) => {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
};

function ReportingDaysControl({ token, today, onTodayChange }: {
  readonly token: string;
  readonly today: string;
  readonly onTodayChange: () => Promise<void>;
}) {
  const [selectedDate, setSelectedDate] = useState(today);
  const [day, setDay] = useState<HisobotReportingDay>();
  const [loadingDay, setLoadingDay] = useState(false);
  const [savingDay, setSavingDay] = useState(false);
  const [dayError, setDayError] = useState("");
  const [dayNotice, setDayNotice] = useState("");
  useEffect(() => {
    let active = true;
    const initial = window.setTimeout(() => {
      setLoadingDay(true); setDay(undefined); setDayError(""); setDayNotice("");
      void loadHisobotReportingDay(token, selectedDate).then((result) => {
        if (active) setDay(result);
      }).catch((caught: unknown) => { if (active) setDayError(errorText(caught)); })
        .finally(() => { if (active) setLoadingDay(false); });
    }, 0);
    return () => { active = false; window.clearTimeout(initial); };
  }, [token, selectedDate]);
  const weekend = selectedDate ? [0, 6].includes(new Date(`${selectedDate}T12:00:00Z`).getUTCDay()) : false;
  const changeRequired = async () => {
    if (!day || savingDay) return;
    setSavingDay(true); setDayError(""); setDayNotice("");
    try {
      const saved = await saveHisobotReportingDay(token, selectedDate, !day.forceRequired);
      setDay(saved);
      if (selectedDate === today) await onTodayChange();
      setDayNotice(saved.forceRequired ? "День объявлен обязательным. Напоминания включены." : "Принудительная обязанность снята. Выходной снова добровольный.");
    } catch (caught) { setDayError(errorText(caught)); }
    finally { setSavingDay(false); }
  };
  return <section className="hisobot-reporting-days" aria-label="Управление отчётными днями">
    <div className="hisobot-list-heading"><div><h2>Отчётные дни</h2><p>Назначьте обязательную сдачу в выходной. Сотрудникам вновь придут напоминания; в обычный выходной отчёт можно отправить добровольно.</p></div></div>
    <div className="hisobot-reporting-day-controls">
      <div className="hisobot-reporting-day-shortcuts"><button type="button" aria-pressed={selectedDate === today} onClick={() => setSelectedDate(today)}>Сегодня</button><button type="button" aria-pressed={selectedDate === nextDate(today)} onClick={() => setSelectedDate(nextDate(today))}>Завтра</button></div>
      <label><span>Или выберите дату</span><WorkspaceDateTimePicker mode="date" ariaLabel="Отчётный день" value={selectedDate} min={today} onChange={setSelectedDate} /></label>
    </div>
    {loadingDay || (day && day.reportDate !== selectedDate) ? <p role="status">Загружаем правило дня…</p> : day ? <div className="hisobot-reporting-day-card">
      <div><strong>{dateLabel(selectedDate)} · {weekend ? "выходной" : "будний день"}</strong><p>{day.required ? "Сдача обязательна для сотрудников с соответствующим допуском." : "Сдача добровольная: без напоминаний и отметки о просрочке."}</p>{!weekend && <small>По будням сдача обязательна по общему правилу. Переключатель добавляет принудительное правило для выбранной даты.</small>}</div>
      {weekend ? <button type="button" role="switch" aria-checked={day.forceRequired} aria-label="Принудительно сделать день отчётным" className={`hisobot-reporting-day-switch ${day.forceRequired ? "on" : ""}`} disabled={savingDay} onClick={() => void changeRequired()}><span aria-hidden="true" />{day.forceRequired ? "Включено" : "Выключено"}</button> : <span className="hisobot-reporting-day-default">Обязательный по умолчанию</span>}
    </div> : null}
    {dayError && <WorkspaceNotice tone="error" role="alert">{dayError}</WorkspaceNotice>}
    {dayNotice && <p className="hisobot-success" role="status">{dayNotice}</p>}
  </section>;
}

const ReportCard = memo(function ReportCard({ report }: { readonly report: HisobotReport }) {
  const interfaceMessage = useInterfaceMessages();
  return <article className="hisobot-report-card">
    <div className="hisobot-report-topline">
      <span className="hisobot-report-date"><CalendarLtr24Regular /> {dateLabel(report.reportDate)}</span>
      <span className={`hisobot-source ${report.source}`}>{report.source === "telegram" ? "Telegram" : "Workspace"}</span>
    </div>
    <h3>{report.reportScope === "hudud" ? report.regionName ?? employeeDisplayName(report.fullName) : employeeDisplayName(report.fullName)}</h3>
    <p className="hisobot-report-byline">{report.reportScope === "hudud" ? `${employeeDisplayName(report.fullName)} · ` : ""}{report.position}</p>
    <p className="hisobot-report-content">{report.content}</p>
    <div className="hisobot-report-foot">{interfaceMessage("Отправлено {0}{1}", [formatRussianTime(new Date(report.submittedAt), { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tashkent" }), report.isLate ? " · опоздавший (после 18:30)" : ""])}</div>
  </article>;
});

const UnitReportCard = memo(function UnitReportCard({ report }: { readonly report: HisobotUnitReport }) {
  const interfaceMessage = useInterfaceMessages();
  return <article className="hisobot-report-card">
    <div className="hisobot-report-topline"><span className="hisobot-report-date"><CalendarLtr24Regular /> {dateLabel(report.reportDate)}</span><span className="hisobot-source">Отчёт отдела</span></div>
    <h3>{report.departmentName}</h3>
    <p className="hisobot-report-byline">{interfaceMessage("Отправил: {0} · {1}", [report.reporterName, report.reporterPosition])}</p>
    <p className="hisobot-report-content">{report.content}</p>
    <div className="hisobot-report-foot">{interfaceMessage("Отправлено {0}{1}", [formatRussianTime(new Date(report.submittedAt), { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tashkent" }), report.isLate ? " · опоздавший (после 18:30)" : ""])}</div>
  </article>;
});

export function AIHisobotView({ token, incomingDraft, onDraftHandled }: {
  readonly token: string;
  readonly incomingDraft?: HisobotDraftHandoff;
  readonly onDraftHandled?: () => void;
}) {
  const interfaceMessage = useInterfaceMessages();
  const [profile, setProfile] = useState<HisobotProfile>();
  const [history, setHistory] = useState<readonly HisobotReport[]>([]);
  const [unitHistory, setUnitHistory] = useState<readonly HisobotUnitReport[]>([]);
  const [historyFullyLoaded, setHistoryFullyLoaded] = useState(false);
  const [teamReports, setTeamReports] = useState<readonly HisobotReport[]>([]);
  const [teamUnitReports, setTeamUnitReports] = useState<readonly HisobotUnitReport[]>([]);
  const [teamLoading, setTeamLoading] = useState(false);
  const [teamPeriod, setTeamPeriod] = useState("");
  const [tab, setTab] = useState<"today" | "history" | "team" | "days">("today");
  const [scope, setScope] = useState<"all" | "central" | "hudud">("all");
  const [query, setQuery] = useState("");
  const [content, setContent] = useState("");
  const [unitContent, setUnitContent] = useState("");
  const [dirty, setDirty] = useState(false);
  const [unitDirty, setUnitDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const [pendingDraftText, setPendingDraftText] = useState<string>();
  const handledDraft = useRef<number | undefined>(undefined);
  const reportTextRef = useRef<HTMLTextAreaElement>(null);
  const helpButtonRef = useRef<HTMLButtonElement>(null);
  const helpCloseRef = useRef<HTMLButtonElement>(null);
  const editing = useRef({ personal: false, unit: false });
  const reads = useRef<{ profile?: AbortController; team?: AbortController; older?: AbortController }>({});
  const saving = useRef(false);
  const markDirty = useCallback((value: boolean) => { editing.current.personal = value; setDirty(value); }, []);
  const markUnitDirty = useCallback((value: boolean) => { editing.current.unit = value; setUnitDirty(value); }, []);
  const [startDate, setStartDate] = useState(() => {
    const day = new Date(); day.setDate(day.getDate() - 6);
    return day.toLocaleDateString("sv-SE");
  });
  const [endDate, setEndDate] = useState(() => new Date().toLocaleDateString("sv-SE"));

  useEffect(() => {
    if (!profile || !incomingDraft || handledDraft.current === incomingDraft.revision) return undefined;
    const timer = window.setTimeout(() => {
      handledDraft.current = incomingDraft.revision;
      if (incomingDraft.reportDate !== profile.today) {
        setError("Черновик относится к другому дню. Ваш текст сохранён; проверьте дату отчёта.");
      } else if (!dirty && !content.trim() && !profile.todayReport) {
        setContent(incomingDraft.content); markDirty(Boolean(incomingDraft.content.trim()));
        setTab("today"); reportTextRef.current?.focus();
      } else {
        setPendingDraftText(incomingDraft.content);
        setNotice("Ваш текст сохранён. Подготовленный черновик можно добавить ниже.");
      }
      onDraftHandled?.();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [profile, incomingDraft, onDraftHandled, dirty, content, markDirty]);

  const refresh = useCallback(async (force = false) => {
    if (reads.current.profile && !force) return;
    reads.current.profile?.abort();
    const controller = new AbortController(); reads.current.profile = controller;
    try {
    const [nextProfile, nextHistory, nextUnitHistory] = await Promise.all([
      loadHisobotProfile(token, controller.signal), loadHisobotHistory(token, undefined, controller.signal), loadHisobotUnitHistory(token, undefined, controller.signal),
    ]);
    if (controller.signal.aborted) return;
    setProfile(nextProfile);
    setHistory((current) => [...new Map([...current, ...nextHistory].map((item) => [item.id, item])).values()]
      .sort((left, right) => right.reportDate.localeCompare(left.reportDate)));
    setUnitHistory(nextUnitHistory);
    if (nextHistory.length < 100) setHistoryFullyLoaded(true);
    setContent((existing) => editing.current.personal ? existing : nextProfile.todayReport?.content ?? "");
    setUnitContent((existing) => editing.current.unit ? existing : (
      nextProfile.todayUnitReport?.reporterTelegramId === nextProfile.telegramId
        ? nextProfile.todayUnitReport.content : ""
    ));
    } catch (caught) { if (!controller.signal.aborted) { controller.abort(); throw caught; } }
    finally { if (reads.current.profile === controller) reads.current.profile = undefined; }
  }, [token]);

  useEffect(() => {
    if (!helpOpen) return undefined;
    helpCloseRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setHelpOpen(false); helpButtonRef.current?.focus(); }
      if (event.key === "Tab") { event.preventDefault(); helpCloseRef.current?.focus(); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [helpOpen]);

  useEffect(() => {
    let active = true;
    const initial = window.setTimeout(() => {
      void refresh().catch((caught: unknown) => {
        if (active) setError(errorText(caught));
      }).finally(() => { if (active) setLoading(false); });
    }, 0);
    const visible = () => { if (active && document.visibilityState !== "hidden") void refresh().catch(() => undefined); };
    const timer = window.setInterval(visible, 30_000);
    document.addEventListener("visibilitychange", visible);
    const pending = reads.current;
    return () => { active = false; window.clearTimeout(initial); window.clearInterval(timer); document.removeEventListener("visibilitychange", visible);
      pending.profile?.abort(); pending.team?.abort(); pending.older?.abort(); pending.profile = undefined; };
  }, [refresh]);

  const loadTeam = useCallback(async () => {
    reads.current.team?.abort();
    const controller = new AbortController(); reads.current.team = controller;
    const periodKey = `${startDate}:${endDate}`;
    setError("");
    setTeamLoading(true);
    try {
      if (startDate > endDate) throw new Error("Начало периода должно быть не позже конца периода.");
      const [reports, units] = await Promise.all([
        loadHisobotReports(token, startDate, endDate, controller.signal),
        loadHisobotUnitReports(token, startDate, endDate, controller.signal),
      ]);
      if (!controller.signal.aborted) { setTeamReports(reports); setTeamUnitReports(units); }
    }
    catch (caught) { if (!controller.signal.aborted) { setTeamReports([]); setTeamUnitReports([]); setError(errorText(caught)); } }
    finally { if (!controller.signal.aborted) { setTeamLoading(false); setTeamPeriod(periodKey); } }
  }, [token, startDate, endDate]);

  useEffect(() => {
    if (tab !== "team" || !profile?.managementAccess) return;
    const pending = reads.current;
    const initial = window.setTimeout(() => { void loadTeam(); }, 0);
    return () => { window.clearTimeout(initial); pending.team?.abort(); };
  }, [tab, profile?.managementAccess, loadTeam]);

  const reportIndex = useMemo(() => teamReports.map(report => ({ report, text: `${report.fullName} ${report.regionName ?? ""} ${report.position} ${report.content}`.toLocaleLowerCase("ru-RU") })), [teamReports]);
  const unitIndex = useMemo(() => teamUnitReports.map(report => ({ report, text: `${report.departmentName} ${report.reporterName} ${report.content}`.toLocaleLowerCase("ru-RU") })), [teamUnitReports]);
  const search = query.trim().toLocaleLowerCase("ru-RU");
  const visibleTeam = useMemo(() => reportIndex.filter(({ report, text }) =>
    (scope === "all" || report.reportScope === scope) &&
    text.includes(search),
  ).map(item => item.report), [reportIndex, scope, search]);
  const visibleTeamUnits = useMemo(() => unitIndex.filter(({ report, text }) =>
    (scope === "all" || report.reportScope === scope) &&
    text.includes(search),
  ).map(item => item.report), [unitIndex, scope, search]);
  const teamPending = teamLoading || teamPeriod !== `${startDate}:${endDate}`;
  const ownUnitReport = profile && profile.todayUnitReport?.reporterTelegramId === profile.telegramId
    ? profile.todayUnitReport : null;
  const offeredDraft = pendingDraftText ?? profile?.activityDraft?.content;
  const useActivityDraft = () => {
    if (!offeredDraft) return;
    setContent(existing => existing.trim() ? `${existing.trimEnd()}\n\n${offeredDraft}` : offeredDraft);
    markDirty(true); setPendingDraftText(undefined);
    setNotice("Черновик добавлен. Проверьте текст перед отправкой.");
    if (profile?.activityDraft) void acknowledgeHisobotActivityDraft(token, profile.today).catch(() => {
      setError("Текст добавлен, но отметка о просмотре не сохранена. Предложение может появиться снова.");
    });
    reportTextRef.current?.focus();
  };

  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setNotice(profile?.todayReport ? "Текст скопирован. Изменения не отправлены." : "Текст скопирован. Отчёт ещё не отправлен.");
      setError("");
    } catch {
      setError("Не удалось скопировать. Выделите текст отчёта и скопируйте его вручную.");
    }
  };

  const save = async () => {
    if (saving.current) return; saving.current = true;
    setBusy(true); setError(""); setNotice("");
    try {
      await saveHisobotReport(token, content.trim());
      markDirty(false);
      await refresh(true);
      setNotice("Отчёт принят. Напоминания в Telegram и Workspace прекращены.");
    } catch (caught) { setError(errorText(caught)); }
    finally { saving.current = false; setBusy(false); }
  };

  const saveUnit = async () => {
    if (saving.current) return; saving.current = true;
    setBusy(true); setError(""); setNotice("");
    try {
      await saveHisobotUnitReport(token, unitContent.trim());
      markUnitDirty(false);
      await refresh(true);
      setNotice("Отчёт отдела принят. У сотрудников, включённых в него, напоминания прекращены.");
    } catch (caught) { setError(errorText(caught)); }
    finally { saving.current = false; setBusy(false); }
  };

  const loadOlder = async () => {
    const last = history.at(-1);
    if (!last || saving.current) return;
    saving.current = true;
    const controller = new AbortController(); reads.current.older = controller;
    setBusy(true); setError("");
    try {
      const older = await loadHisobotHistory(token, last.reportDate, controller.signal);
      if (controller.signal.aborted) return;
      setHistory((current) => [...new Map([...current, ...older].map(item => [item.id, item])).values()]);
      if (older.length < 100) setHistoryFullyLoaded(true);
    } catch (caught) { if (!controller.signal.aborted) setError(errorText(caught)); }
    finally { saving.current = false; if (!controller.signal.aborted) setBusy(false); }
  };

  return <section className="workspace-view workspace-queue ai-hisobot-view" aria-label="AI Hisobot">
    <header className="ai-hisobot-header ws-illustrated-header ws-section-header">
      <div className="ai-hisobot-header-copy ws-illustrated-header-copy">
        <span className="view-kicker">Единая отчётность</span>
        <h1>AI Hisobot</h1>
        <p>Ежедневные отчёты, история и региональная сводка — в одном месте.</p>
      </div>
      <button ref={helpButtonRef} type="button" className="hisobot-help-button" aria-label="Правила AI Hisobot" aria-haspopup="dialog" aria-expanded={helpOpen} onClick={() => setHelpOpen(true)}>?</button>
      <div className="ai-hisobot-header-art ws-illustrated-header-art" aria-hidden="true">
        <DocumentBulletList24Regular className="hisobot-art-main" />
        <DocumentPdf24Regular className="hisobot-art-pdf" />
        <History24Regular className="hisobot-art-history" />
        <DataBarVertical24Regular className="hisobot-art-chart" />
        <PeopleTeam24Regular className="hisobot-art-team" />
        <Globe24Regular className="hisobot-art-region" />
        <CalendarClock24Regular className="hisobot-art-calendar" />
      </div>
    </header>

    {loading && !profile ? <LoadingSkeleton layout="custom" label="Загружаем отчёты…">
      <div className="hisobot-tabs"><SkeletonBlock width="210px" height="40px" /></div>
      <div className="hisobot-today-layout">
        <div className="hisobot-panel hisobot-compose"><div className="hisobot-panel-heading"><SkeletonBlock width="45%" /><SkeletonBlock width="90px" /></div>
          <p className="hisobot-panel-description"><SkeletonBlock width="65%" /></p>
          <div className="ws-skeleton-copy"><SkeletonBlock width="80%" /><SkeletonBlock height="180px" /></div>
          <div className="hisobot-compose-footer"><SkeletonBlock width="85px" /><SkeletonBlock width="155px" height="34px" /></div>
        </div>
        <aside className="hisobot-panel hisobot-status"><SkeletonBlock width="48px" height="48px" circle /><h2><SkeletonBlock width="80%" height="24px" /></h2>
          <p><SkeletonBlock /><SkeletonBlock width="85%" /></p>
          {Array.from({ length: 3 }, (_, index) => <div className="hisobot-window" key={index}><SkeletonBlock width="42%" /><SkeletonBlock width="30%" /></div>)}
        </aside>
      </div>
    </LoadingSkeleton> : null}
    {error ? <WorkspaceNotice tone="error" className="hisobot-error" role="alert" actions={!profile ? <button type="button" onClick={() => {
      setLoading(true); setError("");
      void refresh(true).catch(caught => setError(errorText(caught))).finally(() => setLoading(false));
    }}>Повторить загрузку</button> : undefined}>{error}</WorkspaceNotice> : null}
    {profile ? <>
      <SlidingSegmented as="nav" className="hisobot-tabs" aria-label="Разделы AI Hisobot">
        <button type="button" aria-pressed={tab === "today"} className={tab === "today" ? "active" : ""} onClick={() => setTab("today")}>Сегодня</button>
        <button type="button" aria-pressed={tab === "history"} className={tab === "history" ? "active" : ""} onClick={() => setTab("history")}>Моя история</button>
        {profile.managementAccess ? <button type="button" aria-pressed={tab === "team"} className={tab === "team" ? "active" : ""} onClick={() => setTab("team")}>Отчёты сотрудников</button> : null}
        {profile.canManageReportingDays ? <button type="button" aria-pressed={tab === "days"} className={tab === "days" ? "active" : ""} onClick={() => setTab("days")}>Отчётные дни</button> : null}
      </SlidingSegmented>

      {tab === "today" ? <div className="hisobot-today-layout">
        <div className="hisobot-panel hisobot-compose">
          <div className="hisobot-panel-heading"><span><DocumentBulletList24Regular />{interfaceMessage(" Отчёт за {0}", [dateLabel(profile.today)])}</span><strong>{profile.todayReport || ownUnitReport ? "Получен" : "Ожидается"}</strong></div>
          <p className="hisobot-panel-description">{profile.reportScope === "hudud" ? `${profile.regionName} · ` : "Центральный аппарат · "}{employeeDisplayName(profile.fullName)}</p>
          {!ownUnitReport ? <>
            {(profile.activityDraft || pendingDraftText !== undefined) && <section className="hisobot-activity-draft" aria-label="Черновик по действиям в Workspace">
              <DocumentBulletList24Regular aria-hidden="true" />
              <div><strong>Черновик по вашим действиям в Workspace</strong><p>{profile.activityDraft?.activityCount === 0 && !pendingDraftText
                ? "Подтверждённых действий за сегодня пока нет. Добавьте выполненную работу вручную."
                : "Проверьте готовый текст и дополните работу вне системы. Ваш текущий текст не заменяется."}</p>
                {Boolean(profile.activityDraft?.omittedCount) && <p>{interfaceMessage("Не включено из-за ограничения длины: {0} действий.", [(profile.activityDraft?.omittedCount) ?? ""])}</p>}
                {offeredDraft && <details><summary>Показать готовый текст</summary><pre>{offeredDraft}</pre></details>}
              </div>
              <button type="button" onClick={useActivityDraft} disabled={!offeredDraft || !profile.canSubmit || busy || content.includes(offeredDraft)}>{content.trim() ? "Добавить к моему тексту" : "Использовать черновик"}</button>
            </section>}
            <label htmlFor="hisobot-report-text">{profile.todayReport ? "Чтобы исправить или дополнить, измените полный текст отчёта:" : "Опишите выполненные задачи одним текстовым сообщением:"}</label>
            <textarea ref={reportTextRef} id="hisobot-report-text" data-satin-excluded value={content} onChange={(event) => { setContent(event.target.value); markDirty(true); }} disabled={!profile.canSubmit || busy} placeholder={"1. Текст первой выполненной задачи.\n2. Текст второй выполненной задачи.\n3. Текст третьей выполненной задачи."} />
            <div className="hisobot-compose-footer"><span>{interfaceMessage("{0} символов", [content.trim().length])}</span><div className="hisobot-compose-actions"><button type="button" className="hisobot-copy-action" onClick={() => void copyReport()} disabled={busy || !content.trim()}>Скопировать</button><button type="button" onClick={() => void save()} disabled={!profile.canSubmit || busy || content.trim().length < 3 || content.length > 20_000 || !dirty}>{busy ? "Сохраняем…" : profile.todayReport ? "Сохранить изменения" : "Отправить отчёт"}</button></div></div>
            {notice ? <p className="hisobot-success" role="status">{notice}</p> : null}
          </> : null}
          {profile.unit?.isLead && !profile.todayReport ? <section className="hisobot-unit-compose" aria-label="Отчёт от лица отдела или подразделения">
            <div className="hisobot-panel-heading"><span><DocumentBulletList24Regular /> {profile.reportScope === "hudud" ? "Отчёт от лица подразделения" : "Отчёт от лица отдела"}</span><strong>{ownUnitReport ? "Получен" : "Ожидается"}</strong></div>
            <p className="hisobot-panel-description">{interfaceMessage("{0} · это ваш единственный отчёт за день, он засчитывается всей команде.", [profile.unit.name])}</p>
            <label htmlFor="hisobot-unit-report-text">{ownUnitReport ? "Чтобы исправить отчёт команды, измените его полный текст:" : "Опишите выполненные командой задачи:"}</label>
            <textarea id="hisobot-unit-report-text" data-satin-excluded value={unitContent} onChange={(event) => { setUnitContent(event.target.value); markUnitDirty(true); }} disabled={!profile.canSubmitUnit || busy} placeholder={"1. Первая выполненная задача команды.\n2. Вторая выполненная задача команды."} />
            <div className="hisobot-compose-footer"><span>{interfaceMessage("{0} символов", [unitContent.trim().length])}</span><button type="button" onClick={() => void saveUnit()} disabled={!profile.canSubmitUnit || busy || unitContent.trim().length < 3 || unitContent.length > 20_000 || !unitDirty}>{busy ? "Сохраняем…" : ownUnitReport ? "Сохранить отчёт команды" : profile.reportScope === "hudud" ? "Отправить отчёт от лица подразделения" : "Отправить отчёт от лица отдела"}</button></div>
          </section> : null}
        </div>
        <aside className="hisobot-panel hisobot-status">
          <span className="hisobot-status-icon"><Clock24Regular /></span>
          <h2>{profile.absenceKind ? ({ vacation: "Вы в отпуске", sick_leave: "Вы на больничном", personal_time: "У вас отгул" })[profile.absenceKind] : profile.coveredByReport || profile.todayReport ? "Отчёт учтён" : profile.isOverdue ? "Опоздавший · отчёт ещё не сдан" : !profile.dayRequired ? "Сегодня отчёт добровольный" : profile.canSubmit ? "Можно отправить отчёт" : "Приём закрыт"}</h2>
          <p>{profile.absenceKind ? "На время подтверждённого отсутствия отчёт не обязателен и напоминания отключены. Если вы всё же работали, отчёт можно отправить — в PDF будет отметка о работе во время отсутствия." : ownUnitReport ? "Ваш отчёт от лица команды получен. До закрытия приёма его можно отредактировать, но второй отчёт за этот день отправить нельзя." : profile.todayReport ? "Ваш личный отчёт получен. До закрытия приёма его можно отредактировать, но второй отчёт от лица команды отправить нельзя." : profile.coveredByReport ? "За вашу команду уже предоставлен отчёт. При желании вы можете отправить свой личный отчёт." : profile.isOverdue ? "Первый PDF уже выпущен. Отправьте отчёт до 21:00: он войдёт в итоговый PDF с пометкой об опоздании." : !profile.dayRequired ? "В выходной отчёт можно отправить с 12:00 до 21:00. Напоминаний и отметки о просрочке нет." : profile.canSubmit ? "После отправки напоминания в обоих каналах прекратятся." : "Отчёты принимаются ежедневно с 12:00 до 21:00. Следующий отчёт можно отправить с 12:00."}</p>
          <div className="hisobot-window"><span>Приём</span><strong>{profile.windowOpensAt}—{profile.windowClosesAt}</strong></div>
          <div className="hisobot-window"><span>Первый PDF / дедлайн</span><strong>{profile.deadlineAt}</strong></div>
          <div className="hisobot-window"><span>Итоговый PDF</span><strong>{profile.windowClosesAt}</strong></div>
        </aside>
      </div> : null}

      {tab === "history" ? <div className="hisobot-list-page">
        <div className="hisobot-list-heading"><h2>Мои отчёты</h2><span>{interfaceMessage("{0} записей", [history.length + unitHistory.length])}</span></div>
        {history.length || unitHistory.length ? <div className="hisobot-report-grid">{history.map((report) => <ReportCard key={report.id} report={report} />)}{unitHistory.map((report) => <UnitReportCard key={report.id} report={report} />)}</div> : <p className="hisobot-empty">История пока пуста. Старые текстовые отчёты появятся здесь после синхронизации бота.</p>}
        {!historyFullyLoaded && history.length >= 100 ? <button type="button" className="hisobot-load-more" onClick={() => void loadOlder()} disabled={busy}>Показать более ранние отчёты</button> : null}
      </div> : null}

      {tab === "days" && profile.canManageReportingDays ? <ReportingDaysControl token={token} today={profile.today} onTodayChange={() => refresh(true)} /> : null}

      {tab === "team" && profile.managementAccess ? <div className="hisobot-list-page">
        <div className="hisobot-list-heading"><h2>Отчёты сотрудников</h2><span>{teamPending ? "Загрузка…" : interfaceMessage("{0} записей", [visibleTeam.length + visibleTeamUnits.length])}</span></div>
        <div className="hisobot-filters">
          <label><span>С даты</span><WorkspaceDateTimePicker mode="date" ariaLabel="Начало периода" value={startDate} onChange={setStartDate} /></label>
          <label><span>По дату</span><WorkspaceDateTimePicker mode="date" ariaLabel="Конец периода" value={endDate} min={startDate} onChange={setEndDate} /></label>
          <label className="hisobot-filter-scope"><span>Подразделение</span><WorkspaceSelect value={scope} onChange={(event) => setScope(event.target.value as typeof scope)} aria-label="Контур отчётности"><option value="all">Все подразделения</option><option value="central">Центральный аппарат</option><option value="hudud">Hudud</option></WorkspaceSelect></label>
          <div className="hisobot-filter-search">
          <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Поиск по региону, имени или тексту" aria-label="Поиск отчётов" />
          <button type="button" onClick={() => void loadTeam()}>Обновить</button>
          </div>
        </div>
        {teamPending ? <LoadingSkeleton layout="table" label="Загружаем отчёты сотрудников…" /> : visibleTeam.length || visibleTeamUnits.length ? <div className="hisobot-report-grid">{visibleTeam.map((report) => <ReportCard key={report.id} report={report} />)}{visibleTeamUnits.map((report) => <UnitReportCard key={report.id} report={report} />)}</div> : <p className="hisobot-empty">{query.trim() ? "По вашему запросу отчётов нет. Измените поиск или подразделение." : "За выбранный период отчётов нет."}</p>}
      </div> : null}
    </> : null}
    <AnimatePresence>{helpOpen ? <div className="hisobot-help-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) { setHelpOpen(false); helpButtonRef.current?.focus(); } }}>
      <aside className="hisobot-help" role="dialog" aria-modal="true" aria-labelledby="hisobot-help-title">
        <header><div><span className="view-kicker">Правила отчётности</span><h2 id="hisobot-help-title">Как учитываются отчёты</h2></div><button ref={helpCloseRef} type="button" aria-label="Закрыть правила AI Hisobot" onClick={() => { setHelpOpen(false); helpButtonRef.current?.focus(); }}><Dismiss24Regular /></button></header>
        <div className="hisobot-help-content">
          <section><h3>Личный отчёт</h3><p>Каждый сотрудник может отправить описание своей работы в AI Hisobot или Telegram-боте. Текст остаётся в личной истории и учитывается при подготовке итогового PDF.</p></section>
          <section><h3>Отдел центрального аппарата</h3><p>Администратор, кадровик или руководитель назначает главное лицо среди сотрудников отдела. Только у него появляется действие «Отправить отчёт от лица отдела».</p><p>Такой отчёт заменяет личный отчёт отправителя и закрывает обязанность всех сотрудников отдела на этот день. Если сотрудник отправил только личный отчёт, он засчитывается только ему; остальные продолжают получать напоминания.</p></section>
          <section><h3>Региональное подразделение</h3><p>Для регионального подразделения отчёт может отправить любой сотрудник. Его обычный личный отчёт уже считается отчётом за всё подразделение: остальные сотрудники не попадают в список не сдавших и больше не получают напоминания за этот день.</p><p>Назначенное главное лицо также может выбрать «Отправить отчёт от лица подразделения». Это его единственный отчёт за день, а не дополнительный.</p></section>
          <section><h3>Сроки и изменения</h3><p>Отчёты принимаются ежедневно с 12:00 до 21:00. По будням сдача обязательна, а в субботу и воскресенье — добровольна, без напоминаний и просрочки. Администратор может сделать выбранный выходной обязательным во вкладке «Отчётные дни».</p><p>В 18:30 выпускается первый PDF: не сдавшие обязательный отчёт получают статус «Опоздавший». Отчёты, отправленные с 18:30 до 21:00 в обязательный день, помечаются как поздние в итоговом PDF. До закрытия приёма текст можно исправить.</p><p>В Telegram можно просто отправить текст в чат: бот спросит, как его засчитать, и сохранит отчёт только после подтверждения. Исходное сообщение останется в чате.</p><p>Если сотрудник находится в утверждённом отпуске, на больничном или в отгуле, напоминания на соответствующий период отключаются. При желании он всё равно может отправить отчёт.</p></section>
          <section><h3>Где искать старые отчёты</h3><p>Личные и отправленные от лица команды тексты доступны в истории. Руководители с отдельным правом просмотра видят отчёты сотрудников и команд за выбранный период.</p></section>
        </div>
      </aside>
    <SurfaceExit panel=".hisobot-help" to="20px 0" /></div> : null}</AnimatePresence>
  </section>;
}
