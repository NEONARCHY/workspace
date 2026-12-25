import { SurfaceExit } from "./workspace-motion";
import { AnimatePresence } from "framer-motion";
import { useInterfaceMessages } from "./useInterfaceLocale";
import { formatRussianDate } from "./date-time-format";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { LoadingSkeleton, SkeletonBlock, SkeletonTableRows } from "./LoadingSkeleton";
import { memo, useEffect, useMemo, useState } from "react";

import type { EfficiencyOverview, EmployeeEfficiency } from "@yuksalish/contracts";
import { Button } from "@fluentui/react-components";
import { Input } from "./WorkspaceInput";
import { Dismiss24Regular, Search20Regular } from "@fluentui/react-icons";
import { WorkspaceSelect } from "./WorkspaceSelect";
import { EmployeeProfileLink } from "./EmployeeProfileLink";
import { ProfileAvatar } from "./ProfileAvatar";
import { EfficiencyDeadlineExplanation } from "./EfficiencyDeadlineExplanation";

interface EfficiencyViewProps {
  readonly token?: string;
  readonly overview?: EfficiencyOverview;
  readonly loading: boolean;
  readonly error?: string;
  readonly onPeriodChange: (period: string) => void | Promise<void>;
}

const monthFormatter = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric" });

function monthLabel(period: string): string {
  const [year, month] = period.split("-").map(Number);
  return monthFormatter.format(new Date(year!, month! - 1, 1));
}

function monthOptions(): readonly string[] {
  const today = new Date();
  return Array.from({ length: 12 }, (_, index) => {
    const value = new Date(today.getFullYear(), today.getMonth() - index, 1);
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}`;
  });
}

function percentageLabel(employee: EmployeeEfficiency): string {
  return employee.percentage == null ? "Нет данных" : `${employee.percentage.toLocaleString("ru-RU", { maximumFractionDigits: 1 })}%`;
}

function countLabel(value: number, forms: readonly [string, string, string]): string {
  const mod100 = value % 100;
  const mod10 = value % 10;
  const form = mod100 >= 11 && mod100 <= 14 ? forms[2] : mod10 === 1 ? forms[0] : mod10 >= 2 && mod10 <= 4 ? forms[1] : forms[2];
  return `${value.toLocaleString("ru-RU")} ${form}`;
}

type MetricTone = "success" | "danger" | "review" | "revision" | "neutral" | "excluded";

function Metric({ label, value, note, maximum, tone }: { readonly label: string; readonly value: number; readonly note?: string; readonly maximum: number; readonly tone: MetricTone }) {
  const fill = value === 0 ? 0 : Math.max(8, value / maximum * 100);
  return <div className={`eff-metric tone-${tone}`}>
    <div><span>{label}</span><strong>{value.toLocaleString("ru-RU")}</strong></div>
    {note ? <small>{note}</small> : <small>{countLabel(value, ["задача", "задачи", "задач"])}</small>}
    <div className="eff-metric-scale" aria-hidden="true"><span style={{ width: `${fill}%` }} /></div>
  </div>;
}

export function ScoreGauge({ employee }: { readonly employee: EmployeeEfficiency }) {
  const interfaceMessage = useInterfaceMessages();
  const score = Math.max(0, Math.min(100, employee.percentage ?? 0));
  const circumference = 2 * Math.PI * 67;
  const filled = circumference * score / 100;
  const hasData = employee.percentage != null;
  return <div className={`eff-score-gauge ${hasData ? "has-data" : "no-data"}`} role="img" aria-label={interfaceMessage("Выполнение задач в срок: {0}; {1} из {2} задач", [percentageLabel(employee), employee.onTimeCount, employee.eligibleCount])}>
    <div className="eff-gauge-ring">
      <svg viewBox="0 0 176 176" aria-hidden="true">
        <circle className="eff-gauge-track" cx="88" cy="88" r="67" />
        <circle className="eff-gauge-progress" cx="88" cy="88" r="67" strokeDasharray={`${filled} ${circumference - filled}`} />
        {!hasData ? <circle className="eff-gauge-placeholder" cx="88" cy="88" r="67" strokeDasharray="3 9" /> : null}
      </svg>
      <strong>{hasData ? percentageLabel(employee) : "—"}</strong>
    </div>
    <span className="eff-gauge-caption">{hasData ? interfaceMessage("{0} из {1} задач в срок", [employee.onTimeCount, employee.eligibleCount]) : "Нет данных"}</span>
  </div>;
}

export const HistoryChart = memo(function HistoryChart({ employee }: { readonly employee: EmployeeEfficiency }) {
  const interfaceMessage = useInterfaceMessages();
  const points = employee.history.filter((point) => point.percentage != null);
  if (points.length < 2) return <div className="eff-history-empty">
    <div className="eff-empty-chart" aria-hidden="true"><i /><i /><i /><i /><i /></div>
    <div><strong>Нужно ещё немного истории</strong><span>Линия появится после двух месяцев с учитываемыми задачами.</span></div>
  </div>;

  const left = 48;
  const right = 618;
  const top = 18;
  const bottom = 164;
  const chartPoints = employee.history.map((point, index) => ({
    ...point,
    x: employee.history.length === 1 ? (left + right) / 2 : left + index * (right - left) / (employee.history.length - 1),
    y: bottom - (point.percentage ?? 0) / 100 * (bottom - top),
  }));
  const path = chartPoints.map((point, index) => point.percentage == null ? "" : `${index === 0 || chartPoints[index - 1]!.percentage == null ? "M" : "L"}${point.x},${point.y}`).join(" ");
  return <>
    <div className="eff-history-chart" role="img" aria-label={interfaceMessage("Динамика выполнения в срок: {0}", [points.map((point) => `${monthLabel(point.period)} — ${point.percentage}%`).join("; ")])}>
      <svg viewBox="0 0 640 210" aria-hidden="true">
        {[100, 75, 50, 25, 0].map((tick) => { const y = bottom - tick / 100 * (bottom - top); return <g key={tick}><line className="eff-chart-grid" x1={left} x2={right} y1={y} y2={y} /><text className="eff-chart-axis" x="4" y={y + 4}>{tick}%</text></g>; })}
        <path className="eff-chart-line" d={path} />
        {chartPoints.filter((point) => point.percentage != null).map((point) => <g key={point.period}>
          <circle className="eff-chart-dot" cx={point.x} cy={point.y} r="4" />
          <text className="eff-chart-value" x={point.x} y={Math.max(12, point.y - 12)} textAnchor="middle">{point.percentage}%</text>
          <text className="eff-chart-month" x={point.x} y="193" textAnchor="middle">{monthLabel(point.period).split(" ")[0]}</text>
        </g>)}
      </svg>
    </div>
    <ul className="eff-history-text">{points.map((point) => <li key={point.period}><span>{monthLabel(point.period)}</span><strong>{interfaceMessage("{0}% · {1} из {2}", [(point.percentage) ?? "", point.onTimeCount, point.eligibleCount])}</strong></li>)}</ul>
  </>;
});

const EmployeeSummary = memo(function EmployeeSummary({ employee, title, token }: { readonly employee: EmployeeEfficiency; readonly title: string; readonly token?: string }) {
  const interfaceMessage = useInterfaceMessages();
  const metrics = [
    { label: "Выполнено вовремя", value: employee.onTimeCount, tone: "success" as const },
    { label: "Просрочки в расчёте", value: employee.overdueCount, note: "учтены за выбранный месяц", tone: "danger" as const },
    { label: "Ожидает проверки", value: employee.awaitingReviewCount, tone: "review" as const },
    { label: "Возвращено на доработку", value: employee.returnedForRevisionCount, note: "отменяет зачёт предыдущей сдачи", tone: "revision" as const },
    { label: "Без срока", value: employee.noDueDateCount, note: "не входит в расчёт", tone: "neutral" as const },
    { label: "Исключено", value: employee.excludedCount, note: "по подтверждённой причине", tone: "excluded" as const },
  ];
  const maximum = Math.max(1, ...metrics.map((metric) => metric.value));
  const contextTotal = metrics.reduce((sum, metric) => sum + metric.value, 0);
  return <article className="eff-summary" aria-label={`${title}: ${employee.name}`}>
    <div className="eff-summary-heading"><span className="eff-kicker">{title}</span><span className="eff-summary-period">{monthLabel(employee.period)}</span></div>
    <div className="eff-summary-lead">
      <ScoreGauge employee={employee} />
      <div className="eff-summary-copy">
        <EmployeeProfileLink userId={employee.userId} personName={employee.name} className="eff-person"><ProfileAvatar person={{ id: employee.userId, name: employee.name, avatarVersion: employee.avatarVersion }} token={token} size={40} /><div><h2 translate="no">{employee.name}</h2><p>{employee.jobTitle}</p></div></EmployeeProfileLink>
        <h3>{employee.percentage == null ? "Пока нет задач, по которым можно рассчитать процент" : "Доля задач, переданных или выполненных в установленный срок"}</h3>
        <p>{employee.eligibleCount ? interfaceMessage("В расчёт вошло: {0}. Вовремя выполнено: {1}.", [countLabel(employee.eligibleCount, ["задача", "задачи", "задач"]), countLabel(employee.onTimeCount, ["задача", "задачи", "задач"])]) : "Будущие задачи и задачи без срока не ухудшают результат. Показатель появится, когда будет учтена своевременная сдача или наступивший срок."}</p>
        {employee.smallSample ? <div className="eff-sample-note">Выборка пока небольшая — интерпретируйте процент осторожно.</div> : null}
        {employee.historyCompleteness === "partial" ? <div className="eff-history-note">История месяца неполная: достоверный учёт начался в течение периода.</div> : null}
        {employee.historyCompleteness === "unavailable" ? <div className="eff-history-note">Для этого периода достоверной истории ещё нет.</div> : null}
      </div>
    </div>
    <section className="eff-composition" aria-label="Состав задач за период">
      <div className="eff-section-heading"><h3>Состав задач за период</h3><span>{interfaceMessage("{0} в сводке", [countLabel(contextTotal, ["событие", "события", "событий"])])}</span></div>
      <div className={`eff-composition-bar ${contextTotal ? "" : "is-empty"}`} aria-hidden="true">
        {metrics.filter((metric) => metric.value > 0).map((metric) => <span className={`tone-${metric.tone}`} key={metric.label} style={{ flexGrow: metric.value }} />)}
      </div>
    </section>
    <div className="eff-metrics" aria-label="Состав показателя">
      {metrics.map((metric) => <Metric {...metric} maximum={maximum} key={metric.label} />)}
    </div>
    <section className="eff-history" aria-label="История показателя">
      <div className="eff-section-heading"><h3>Динамика по месяцам</h3><span>шкала от 0 до 100%</span></div>
      <HistoryChart employee={employee} />
    </section>
    <p className="eff-caution">Показатель отражает только соблюдение сроков зарегистрированных задач и не является общей оценкой сотрудника.</p>
  </article>;
});

const DataCoverageCard = memo(function DataCoverageCard({ overview }: { readonly overview: EfficiencyOverview }) {
  const interfaceMessage = useInterfaceMessages();
  const withData = overview.employees.filter((employee) => employee.percentage != null).length;
  const partial = overview.employees.filter((employee) => employee.historyCompleteness === "partial").length;
  const coverage = overview.employees.length ? withData / overview.employees.length * 100 : 0;
  return <aside className="eff-coverage-card">
    <div className="eff-section-heading"><div><span className="eff-kicker">Объём данных</span><h2>Сводка команды</h2></div><strong>{withData}<small> / {overview.employees.length}</small></strong></div>
    <p>Сотрудников с задачами, которые уже можно корректно учесть за выбранный месяц.</p>
    <div className="eff-coverage-scale" aria-label={interfaceMessage("Данные доступны для {0} из {1} сотрудников", [withData, overview.employees.length])}><span style={{ width: `${coverage}%` }} /></div>
    <dl><div><dt>С расчётным процентом</dt><dd>{withData}</dd></div><div><dt>Неполная история месяца</dt><dd>{partial}</dd></div><div><dt>Без расчётных данных</dt><dd>{overview.employees.length - withData}</dd></div></dl>
  </aside>;
});

export function EfficiencyView({ token, overview, loading, error, onPeriodChange }: EfficiencyViewProps) {
  const interfaceMessage = useInterfaceMessages();
  const [query, setQuery] = useState("");
  const [selectedUserId, setSelectedUserId] = useState(overview?.currentUserId ?? "");
  const [helpOpen, setHelpOpen] = useState(false);
  useEffect(() => {
    if (!helpOpen) return undefined;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setHelpOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [helpOpen]);
  const employeeIndex = useMemo(() => overview?.employees.map(employee => ({ employee, text: `${employee.name} ${employee.jobTitle}`.toLocaleLowerCase("ru") })) ?? [], [overview?.employees]);
  const visibleEmployees = useMemo(() => {
    const search = query.trim().toLocaleLowerCase("ru");
    return employeeIndex.filter(item => !search || item.text.includes(search)).map(item => item.employee);
  }, [employeeIndex, query]);
  const mine = overview?.employees.find((employee) => employee.userId === overview.currentUserId);
  const selected = overview?.employees.find((employee) => employee.userId === selectedUserId) ?? mine;

  if (loading && overview === undefined) return <div className="efficiency-view">
    <div className="eff-commandbar compact"><SkeletonBlock width="220px" height="56px" /></div>
    <EfficiencyDeadlineExplanation />
    <LoadingSkeleton layout="custom" label="Считаем показатель по журналу задач…"><div className="eff-overview-grid">
      <article className="eff-summary"><div className="eff-summary-heading"><SkeletonBlock width="140px" /><SkeletonBlock width="100px" /></div>
        <div className="eff-summary-lead"><SkeletonBlock width="176px" height="176px" circle /><div className="eff-summary-copy ws-skeleton-copy"><SkeletonBlock width="75%" height="28px" /><SkeletonBlock width="55%" /><SkeletonBlock width="90%" /><SkeletonBlock width="85%" /></div></div>
        <section className="eff-composition"><div className="eff-section-heading"><h3>Состав задач за период</h3></div><SkeletonBlock height="20px" /></section>
        <div className="eff-metrics">{Array.from({ length: 6 }, (_, index) => <div className="eff-metric" key={index}><div><SkeletonBlock width="65%" /><SkeletonBlock width="25px" height="20px" /></div><SkeletonBlock width="70%" height="12px" /><div className="eff-metric-scale"><SkeletonBlock height="100%" /></div></div>)}</div>
        <SkeletonBlock height="220px" />
      </article>
      <div className="eff-context-stack">{Array.from({ length: 2 }, (_, index) => <aside className="eff-method-card ws-skeleton-copy" key={index}><SkeletonBlock width="65%" /><SkeletonBlock width="85%" height="24px" /><SkeletonBlock height="100px" /><SkeletonBlock width="75%" /></aside>)}</div>
    </div></LoadingSkeleton>
    <section className="eff-people"><div className="eff-people-heading"><div><h2>Сотрудники</h2><p>Нейтральная сортировка по имени. Это не рейтинг.</p></div><Input disabled aria-label="Поиск сотрудников в эффективности" contentBefore={<Search20Regular />} placeholder="Имя или должность" /></div>
      <div className="eff-table-scroll"><table className="eff-table"><thead><tr><th>Сотрудник</th><th>Выполнение в срок</th><th>Вовремя / всего</th><th>Просрочки в расчёте</th><th>Ожидает проверки</th><th>Возвраты</th><th>Без срока</th><th>Объём данных</th></tr></thead><SkeletonTableRows columns={8} personColumn={0} /></table></div>
    </section>
  </div>;
  if (error && overview === undefined) return <div className="eff-error" role="alert"><strong>Не удалось загрузить эффективность</strong><span>{error}</span><Button onClick={() => void onPeriodChange(monthOptions()[0]!)}>Повторить</Button></div>;
  if (!overview || !mine) return <div className="eff-error"><strong>Данные пока недоступны</strong><span>Сервер не вернул агрегированную сводку.</span></div>;
  const activeEmployee = selected ?? mine;
  const activeTitle = activeEmployee.userId === mine.userId ? "Моя эффективность" : "Сводка сотрудника";

  return <div className="efficiency-view">
    <div className="eff-commandbar compact" aria-label="Настройки периода эффективности">
      <label className="eff-period-control"><span>Период</span><WorkspaceSelect aria-label="Период эффективности" value={overview.period} onChange={(event) => void onPeriodChange(event.target.value)}>{monthOptions().map((period) => <option key={period} value={period}>{monthLabel(period)}</option>)}</WorkspaceSelect></label>
      <Button className="eff-help-button" appearance="secondary" aria-haspopup="dialog" aria-expanded={helpOpen} onClick={() => setHelpOpen(true)}>?</Button>
    </div>
    {error ? <WorkspaceNotice tone="warning" className="eff-inline-error" role="status">{interfaceMessage("Показаны последние загруженные данные. {0}", [error])}</WorkspaceNotice> : null}
    <EfficiencyDeadlineExplanation />
    <div className="eff-overview-grid">
      <EmployeeSummary employee={activeEmployee} title={activeTitle} token={token} />
      <div className="eff-context-stack">
        {activeEmployee.userId !== mine.userId ? <Button className="eff-back-to-mine" appearance="secondary" onClick={() => setSelectedUserId(mine.userId)}>Вернуться к моей сводке</Button> : null}
        <aside className="eff-method-card"><span className="eff-kicker">{interfaceMessage("Методика {0}", [overview.methodologyVersion])}</span><h2>Выполнение задач в срок</h2><p>Все учитываемые задачи имеют одинаковый вес. Возврат на доработку отменяет зачёт до повторной сдачи. Комментарии и субъективные оценки не влияют на процент.</p><dl><div><dt>Начало достоверного учёта</dt><dd>{formatRussianDate(new Date(overview.trackingStartedAt))}</dd></div><div><dt>Часовой пояс</dt><dd>{overview.timezone}</dd></div><div><dt>Формула</dt><dd>Вовремя ÷ учтено</dd></div></dl><Button appearance="subtle" onClick={() => setHelpOpen(true)}>Открыть правила расчёта</Button></aside>
        <DataCoverageCard overview={overview} />
      </div>
    </div>

    <section className="eff-people" aria-label="Эффективность сотрудников">
      <div className="eff-people-heading"><div><h2>Сотрудники</h2><p>Нейтральная сортировка по имени. Это не рейтинг.</p></div><Input aria-label="Поиск сотрудников в эффективности" contentBefore={<Search20Regular />} placeholder="Имя или должность" value={query} onChange={(_, data) => setQuery(data.value)} /></div>
      <div className="eff-table-scroll" tabIndex={0} aria-label="Таблица прокручивается горизонтально">
        <table className="eff-table"><thead><tr><th>Сотрудник</th><th>Выполнение в срок</th><th>Вовремя / всего</th><th>Просрочки в расчёте</th><th>Ожидает проверки</th><th>Возвраты</th><th>Без срока</th><th>Объём данных</th></tr></thead>
          <tbody>{visibleEmployees.map((employee) => <tr key={employee.userId} className={activeEmployee.userId === employee.userId ? "selected" : ""} tabIndex={0} aria-label={interfaceMessage("Открыть сводку: {0}", [employee.name])} onClick={() => setSelectedUserId(employee.userId)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelectedUserId(employee.userId); } }}><td><EmployeeProfileLink userId={employee.userId} personName={employee.name} className="eff-table-person"><ProfileAvatar person={{ id: employee.userId, name: employee.name, avatarVersion: employee.avatarVersion }} token={token} size={32} /><span><strong translate="no">{employee.name}</strong><small>{employee.jobTitle}</small></span></EmployeeProfileLink></td><td><div className="eff-table-score"><strong>{percentageLabel(employee)}</strong>{employee.percentage != null ? <span aria-hidden="true"><i style={{ width: `${employee.percentage}%` }} /></span> : null}{employee.smallSample ? <small>мало данных</small> : null}</div></td><td>{employee.onTimeCount} / {employee.eligibleCount}</td><td>{employee.overdueCount}</td><td>{employee.awaitingReviewCount}</td><td>{employee.returnedForRevisionCount}</td><td>{employee.noDueDateCount}</td><td>{interfaceMessage("{0} задач", [employee.sampleSize])}</td></tr>)}</tbody></table>
      </div>
      {!visibleEmployees.length ? <div className="eff-table-empty">По вашему запросу сотрудники не найдены.</div> : null}
    </section>

    <AnimatePresence>{helpOpen ? <div className="eff-help-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setHelpOpen(false); }}>
      <aside className="eff-help" role="dialog" aria-modal="true" aria-labelledby="eff-help-title">
        <header><div><span className="eff-kicker">{interfaceMessage("Методика {0}", [overview.methodologyVersion])}</span><h2 id="eff-help-title">Как считается показатель</h2></div><button type="button" aria-label="Закрыть правила расчёта" autoFocus onClick={() => setHelpOpen(false)}><Dismiss24Regular /></button></header>
        <div className="eff-help-content">
          <section><h3>Как считается показатель</h3><p>Показатель «Выполнение задач в срок» показывает, какая доля ваших задач была выполнена вовремя.</p><p>Например, если в расчёт вошло 10 задач и 8 из них были выполнены в срок, ваш показатель составит <strong>80%</strong>.</p><p>Рядом с процентом всегда показывается количество задач, на основе которых он рассчитан.</p></section>
          <section><h3>Что считается выполнением в срок</h3><p>Зачёт получают основной исполнитель и все соисполнители, назначенные в момент сдачи результата. Если результат отправлен до срока, он учитывается сразу, даже когда срок наступит позднее.</p><p>Задержка проверки постановщиком не ухудшает показатель. Если задачу вернули в работу, зачёт этой сдачи снимается у всех исполнителей до повторной отправки результата.</p></section>
          <section><h3>Какие задачи входят в расчёт</h3><p>В расчёт попадают задачи со сроком, назначенные вам как исполнителю или соисполнителю и не исключённые по подтверждённой причине.</p><p>Будущая задача без сданного результата заранее не считается просроченной. Своевременная сдача учитывается в месяце отправки, а пропущенный срок — в месяце срока.</p><p>Задачи без срока не уменьшают показатель и отображаются отдельно. Если за выбранный период нет задач, которые можно корректно учесть, вместо процента показывается <strong>«Нет данных»</strong>.</p></section>
          <section><h3>Что происходит при переносе срока</h3><p>Если срок изменили до его наступления, задача оценивается по новому согласованному сроку.</p><p>Если срок уже был пропущен, последующий перенос не удаляет сам факт прошлой просрочки.</p><p>Поэтому важно согласовывать изменение срока заранее, если стало понятно, что выполнить задачу вовремя невозможно.</p></section>
          <section><h3>Что происходит при смене исполнителя</h3><p>Система учитывает, кто отвечал за задачу в соответствующий момент времени.</p><p>Просрочка предыдущего исполнителя не должна автоматически переходить на нового сотрудника только потому, что задача была позже переназначена.</p></section>
          <section><h3>Что означает «Возвращено на доработку»</h3><p>Мотивированный возврат с причиной отменяет зачёт предыдущей сдачи у исполнителя и соисполнителей. После повторной своевременной сдачи зачёт появится снова; если срок уже пропущен, задача учитывается как просроченная.</p><p>Возвраты также показываются отдельным числом. Обычный комментарий или изменение статуса сами по себе не отменяют зачёт.</p></section>
          <section><h3>Какие задачи могут не учитываться</h3><p>Задача может быть исключена из расчёта, например, если:</p><ul><li>она отменена;</li><li>работа зависит от внешних обстоятельств;</li><li>требования существенно изменились;</li><li>задача оказалась дубликатом;</li><li>есть другая подтверждённая причина.</li></ul><p>Причина исключения должна быть зафиксирована в системе.</p></section>
          <section><h3>Почему старые данные могут быть неполными</h3><p>Система начинает надёжно учитывать историю задач только с момента внедрения механизма эффективности.</p><p>Мы не пытаемся угадывать прошлые даты завершения, переносы сроков или смены исполнителей по старым данным.</p><p>Поэтому для некоторых прошлых периодов может быть указано, что история неполная или данных недостаточно.</p><p className="eff-tracking-date">Начало достоверного учёта в системе: <strong>{formatRussianDate(new Date(overview.trackingStartedAt))}</strong>.</p></section>
          <section><h3>Как улучшить результат</h3><p>В первую очередь помогают:</p><ul><li>реалистичные сроки;</li><li>своевременная передача готового результата;</li><li>раннее сообщение о препятствиях;</li><li>согласование переноса срока до его наступления;</li><li>фиксация внешних зависимостей;</li><li>понятный ожидаемый результат задачи.</li></ul></section>
          <section><h3>Чего лучше избегать</h3><p>Не стоит:</p><ul><li>оставлять задачи без понятного результата;</li><li>переносить сроки задним числом;</li><li>закрывать незавершённую работу только ради показателя;</li><li>отправлять на проверку неготовый результат;</li><li>искусственно дробить одну работу на множество мелких задач ради количества.</li></ul></section>
          <section className="eff-important"><h3>Важно</h3><p>Этот показатель отражает только <strong>соблюдение сроков зарегистрированных задач</strong>.</p><p>Он не является полной оценкой вашей работы, профессионализма, качества результатов или ценности для команды.</p><p>Сам по себе показатель не должен автоматически использоваться для штрафов, изменения зарплаты, увольнения, ограничения доступа или публичного присвоения сотруднику оценки вроде «хороший» или «плохой».</p></section>
        </div>
      </aside>
    <SurfaceExit panel=".eff-help" to="20px 0" /></div> : null}</AnimatePresence>
  </div>;
}
