import { useInterfaceMessages } from "./useInterfaceLocale";
import { useEffect, useMemo, useRef } from "react";
import { Button } from "@fluentui/react-components";
import { ArrowLeft20Regular, ArrowRight20Regular, Board24Regular, Warning20Regular } from "@fluentui/react-icons";
import type { ProjectHubOverview, WorkspacePerson } from "@yuksalish/contracts";
import { Input } from "./WorkspaceInput";
import { WorkspaceSelect } from "./WorkspaceSelect";
import { TaskPersonAvatar } from "./TaskPersonAvatar";
import { EmployeeProfileLink } from "./EmployeeProfileLink";
import { formatRussianDateTime } from "./date-time-format";
import {
  buildProjectPortfolio, initialProjectPortfolioState, matchesProjectSlice,
  projectEndTime, projectPortfolioBudgets, withinProjectDeadline,
  type ProjectPortfolioRow, type ProjectPortfolioSlice, type ProjectPortfolioState,
} from "./project-portfolio";
import "./project-overview.css";
import { ProjectPageNavigation } from "./ProjectPageNavigation";

export interface ProjectOverviewTarget {
  readonly projectId: string;
  readonly workstreamId?: string;
  readonly itemId?: string;
}
interface Props {
  readonly hub: ProjectHubOverview;
  readonly people: readonly WorkspacePerson[];
  readonly token: string;
  readonly now: number;
  readonly asOf: number;
  readonly refreshing: boolean;
  readonly state: ProjectPortfolioState;
  readonly onChange: (state: ProjectPortfolioState) => void;
  readonly onOpen: (target: ProjectOverviewTarget) => void;
  readonly onBudget: (projectId: string) => void;
  readonly onBack: () => void;
  readonly onPage?: (offset: number) => void;
  readonly onDeadlinePage?: (offset: number) => void;
}
const slices: readonly [ProjectPortfolioSlice, string, string][] = [
  ["all", "Всего проектов", "Весь доступный портфель"],
  ["active", "Активные", "Проекты в работе"],
  ["completed", "Завершённые", "Сохранены в истории"],
  ["attention", "Требуют внимания", "Просрочки и отклонённые работы"],
  ["ending", "Завершаются в 30 дней", "Ближайшие окончания проектов"],
];
const money = new Intl.NumberFormat("ru-RU", {maximumFractionDigits: 0});
const formatMoney = (amount: bigint | number, currency: string) => `${money.format(amount)} ${currency}`;
function calendarDate(value: string | null | undefined) {
  const time = projectEndTime(value);
  return time === null ? "Не указан" : formatRussianDateTime(new Date(time), {day: "2-digit", month: "short", year: "numeric"});
}
function ProjectPerson({person, token, label}: {readonly person?: WorkspacePerson; readonly token: string; readonly label: string}) {
  return <EmployeeProfileLink userId={person?.id} personName={person?.name ?? "Сотрудник недоступен"} className="project-portfolio-person">
    <TaskPersonAvatar person={person} token={token} size={28} /><span><small>{label}</small><strong>{person?.name ?? "Сотрудник недоступен"}</strong></span>
  </EmployeeProfileLink>;
}

function ProjectWorkIssues({row, peopleById, onOpen}: {
  readonly row: ProjectPortfolioRow;
  readonly peopleById: ReadonlyMap<string, WorkspacePerson>;
  readonly onOpen: (target: ProjectOverviewTarget) => void;
}) {
  const interfaceMessage = useInterfaceMessages();
  if (!row.detailsLoaded) return <div className="project-portfolio-issue-links">
    {row.overdue > 0 && <Button appearance="subtle" onClick={() => onOpen({projectId: row.project.id})}>{interfaceMessage("Просрочено работ: {0}", [row.overdue])}</Button>}
    {row.rejected > 0 && <Button appearance="subtle" onClick={() => onOpen({projectId: row.project.id})}>{interfaceMessage("Отклонено работ: {0}", [row.rejected])}</Button>}
  </div>;
  return <>{([["Просрочено работ:", row.overdueItems], ["Отклонено работ:", row.rejectedItems]] as const).map(([label, items]) => items.length > 0 &&
    <details className="project-portfolio-work-issues" key={label}>
      <summary><span>{label} {items.length}</span></summary>
      <ul className="project-portfolio-work-list" aria-label={`${label} ${row.project.title}`}>
        {items.map(item => {
          const stream = row.workstreams.find(candidate => candidate.id === item.workstreamId);
          return <li key={item.id}><button type="button" className="project-portfolio-work-link"
            aria-label={`${stream ? "Открыть работу:" : "Открыть проект работы:"} ${item.title}`} onClick={() => onOpen({projectId: row.project.id,
              ...(stream ? {workstreamId: stream.id, itemId: item.id} : {})})}>
            <strong>{item.title}</strong>
            <span>{item.kind === "event" ? "Мероприятие" : "Задача"}{stream && <> · {stream.title}</>}</span>
            <span>{item.assigneeUserIds.map(id => peopleById.get(id)?.name ?? "Сотрудник недоступен").join(", ") || "Исполнители не назначены"}</span>
            <span>{item.dueAt && Number.isFinite(Date.parse(item.dueAt))
              ? formatRussianDateTime(new Date(item.dueAt), {dateStyle: "medium", timeStyle: "short"}) : "Срок не указан"}</span>
          </button></li>;
        })}
      </ul>
    </details>)}</>;
}

export function ProjectOverview({hub, people, token, now, asOf, refreshing, state, onChange, onOpen, onBudget, onBack, onPage, onDeadlinePage}: Props) {
  const interfaceMessage = useInterfaceMessages();
  const title = useRef<HTMLHeadingElement>(null);
  const register = useRef<HTMLElement>(null);
  const registerTitle = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus({preventScroll: true}); }, []);
  const portfolio = useMemo(() => buildProjectPortfolio(hub, now), [hub, now]);
  const peopleById = useMemo(() => new Map(people.map(person => [person.id, person])), [people]);
  const rowsById = useMemo(() => new Map(portfolio.rows.map(row => [row.project.id, row])), [portfolio.rows]);
  const activeBudgets = useMemo(() => new Map(projectPortfolioBudgets(portfolio.rows.filter(row => row.project.lifecycleStatus === "active"))
    .map(budget => [budget.currency, budget.amount])), [portfolio.rows]);
  const counts = hub.portfolio?.counts ?? portfolio.counts;
  const budgets = hub.portfolio?.budgets.map(budget => ({...budget, amount: BigInt(budget.amount)})) ?? portfolio.budgets;
  const team = hub.portfolio?.people ?? portfolio.people.map(member => ({...member, managing: member.managing.length, participating: member.participating.length}));
  const showResults = (change: Partial<ProjectPortfolioState>) => {
    onChange({...state, ...change});
    window.requestAnimationFrame(() => { register.current?.scrollIntoView({block: "start"}); registerTitle.current?.focus({preventScroll: true}); });
  };
  const search = state.query.trim().toLocaleLowerCase();
  const visible = hub.pagination ? portfolio.rows : portfolio.rows.filter(row => matchesProjectSlice(row, state.slice)
    && (state.currency === "all" || row.project.currency === state.currency)
    && (!state.personId || (state.personRole === "manager" ? row.project.managerUserId === state.personId : row.participantIds.includes(state.personId)))
    && `${row.project.title} ${row.project.code} ${[row.project.managerUserId, ...row.participantIds].map(id => peopleById.get(id)?.name ?? "").join(" ")}`.toLocaleLowerCase().includes(search))
    .sort((a, b) => (state.sort === "attention" ? Number(b.attention) - Number(a.attention) || b.overdue - a.overdue : 0)
      || (state.sort !== "title" ? (a.endTime ?? Infinity) - (b.endTime ?? Infinity) : 0)
      || a.project.title.localeCompare(b.project.title, "ru"));
  const deadlinePeriods: readonly [ProjectPortfolioState["deadlinePeriod"], string][] = [
    ["all", "Все сроки"], ["overdue", "Просрочены"], ["week", "До 7 дней"], ["month", "До 30 дней"],
  ];
  const deadlines = hub.portfolio?.deadlines ?? portfolio.deadlines.filter(deadline => withinProjectDeadline(deadline.time, state.deadlinePeriod, now));
  const selectedPerson = state.personId ? peopleById.get(state.personId)?.name ?? "Сотрудник недоступен" : "";
  return <section className="project-portfolio" aria-label="Обзор проектов" aria-busy={refreshing}>
    <header className="project-portfolio-intro"><div><p className="view-kicker"><Board24Regular aria-hidden="true" /> Портфель проектов</p>
      <h2 ref={title} tabIndex={-1}>Обзор проектов</h2><p>Бюджеты, сроки и ответственность по всему портфелю.</p></div>
      <Button icon={<ArrowLeft20Regular />} onClick={onBack}>К рабочему пространству</Button></header>
    <div className="project-portfolio-meta"><span>По доступным вам проектам</span><span role="status">{refreshing ? "Обновляем обзор…" : <>{interfaceMessage("Обновлено: {0}", [formatRussianDateTime(new Date(asOf), {dateStyle: "short", timeStyle: "short"})])}</>}</span></div>
    <div className="project-portfolio-metrics" role="group" aria-label="Срезы портфеля проектов">
      {slices.map(([key, label, description]) => <button type="button" key={key} data-slice={key} aria-pressed={state.slice === key}
        className="project-portfolio-metric" onClick={() => showResults({slice: key})}><span>{label}</span><strong>{counts[key]}</strong><small>{description}</small></button>)}
    </div>
    <section className="project-portfolio-budget" aria-label="Плановый бюджет портфеля">
      <div className="project-portfolio-section-title"><div><h3>Плановый бюджет портфеля</h3><p>Выберите валюту, чтобы увидеть проекты.</p></div><span>Без пересчёта валют</span></div>
      <div className="project-portfolio-currencies">{budgets.map(budget => <button type="button" key={budget.currency} aria-pressed={state.currency === budget.currency}
        onClick={() => showResults({currency: state.currency === budget.currency ? "all" : budget.currency})}><span>{budget.currency}</span><strong>{formatMoney(budget.amount, budget.currency)}</strong>
        <small>{interfaceMessage("В активных проектах: {0}", [formatMoney(hub.portfolio ? BigInt(hub.portfolio.budgets.find(row => row.currency === budget.currency)?.activeAmount ?? "0") : activeBudgets.get(budget.currency) ?? 0n, budget.currency)])}</small></button>)}
        {!budgets.length && <p className="project-portfolio-empty">Бюджеты появятся вместе с проектами.</p>}</div>
      <p className="project-portfolio-note">Это план проектов. Фактические расходы и остатки доступны в бюджете каждого проекта.</p>
    </section>
    <div className="project-portfolio-insights">
      <section className="project-portfolio-panel" aria-label="Контрольные даты проектов и работ">
        <div className="project-portfolio-section-title"><div><h3>Что требует внимания по срокам</h3><p>Работы и окончания активных проектов</p></div></div>
        <div className="project-portfolio-periods" role="group" aria-label="Период контрольных дат">{deadlinePeriods.map(([period, label]) => <Button appearance="subtle" key={period} aria-pressed={state.deadlinePeriod === period}
          onClick={() => onChange({...state, deadlinePeriod: period})}>{label} · {hub.portfolio?.deadlineCounts[period] ?? portfolio.deadlines.filter(deadline => withinProjectDeadline(deadline.time, period, now)).length}</Button>)}</div>
        <div className="project-portfolio-deadlines">{deadlines.map(deadline => <button className="project-portfolio-deadline" type="button" key={deadline.id} onClick={() => onOpen({projectId: deadline.projectId, workstreamId: deadline.workstreamId ?? undefined, itemId: deadline.itemId ?? undefined})}>
          <span className="project-portfolio-date"><strong>{formatRussianDateTime(new Date(deadline.time), {day: "2-digit"})}</strong><small>{formatRussianDateTime(new Date(deadline.time), {month: "short"})}</small></span>
          <span><small>{deadline.kind === "project" ? "Окончание проекта" : deadline.kind === "task" ? "Задача" : "Мероприятие"}</small><strong>{deadline.title}</strong>
            {deadline.kind !== "project" && <small>{"projectTitle" in deadline ? String(deadline.projectTitle) : rowsById.get(deadline.projectId)?.project.title}</small>}
            <small>{deadline.personIds.map(id => peopleById.get(id)?.name ?? "Сотрудник недоступен").join(", ") || "Исполнители не назначены"}</small>
            <small>{deadline.kind === "project" ? calendarDate(deadline.due) : formatRussianDateTime(new Date(deadline.time), {dateStyle: "medium", timeStyle: "short"})}</small></span>
          <span className="project-portfolio-due" data-overdue={deadline.time < now}>{deadline.time < now ? "Срок прошёл" : "Предстоит"}</span>
        </button>)}{!deadlines.length && <p className="project-portfolio-empty">В выбранном периоде контрольных дат нет.</p>}</div>
        {hub.portfolio && onDeadlinePage && <ProjectPageNavigation page={hub.portfolio.deadlinePagination} label="Контрольные даты" busy={refreshing} onChange={onDeadlinePage} />}
        <p className="project-portfolio-note">Завершённые, отменённые и отклонённые работы не попадают в очередь сроков.</p>
      </section>
      <section className="project-portfolio-panel" aria-label="Команда проектов">
        <div className="project-portfolio-section-title"><div><h3>Кто ведёт проекты</h3><p>Выберите число, чтобы открыть проекты сотрудника.</p></div></div>
        <div className="project-portfolio-team-scroll"><table className="project-portfolio-team"><thead><tr><th>Сотрудник</th><th>Руководит</th><th>Участвует</th><th>Открытых работ</th></tr></thead>
          <tbody>{team.map(member => <tr key={member.id} data-selected={state.personId === member.id}><td><span className="project-portfolio-member"><TaskPersonAvatar person={peopleById.get(member.id)} token={token} size={28} /><strong>{peopleById.get(member.id)?.name ?? "Сотрудник недоступен"}</strong></span></td>
            <td><Button appearance="subtle" aria-label={interfaceMessage("Руководит проектами: {0}", [peopleById.get(member.id)?.name ?? "Сотрудник недоступен"])} aria-pressed={state.personId === member.id && state.personRole === "manager"} onClick={() => showResults({personId: member.id, personRole: "manager"})}>{member.managing}</Button></td>
            <td><Button appearance="subtle" aria-label={interfaceMessage("Участвует в проектах: {0}", [peopleById.get(member.id)?.name ?? "Сотрудник недоступен"])} aria-pressed={state.personId === member.id && state.personRole === "participant"} onClick={() => showResults({personId: member.id, personRole: "participant"})}>{member.participating}</Button></td>
            <td><span>{member.openWorks}</span>{member.overdueWorks > 0 && <small className="project-portfolio-late">{interfaceMessage("Просрочено: {0}", [member.overdueWorks])}</small>}</td></tr>)}</tbody></table>
          {!team.length && <p className="project-portfolio-empty">Команда появится вместе с проектами.</p>}</div>
        <p className="project-portfolio-note">Участие учитывает менеджеров и исполнителей работ. Открытые работы — только в активных проектах.</p>
      </section>
    </div>
    <section className="project-portfolio-register" aria-label="Проекты портфеля" ref={register}>
      <div className="project-portfolio-section-title"><div><h3 ref={registerTitle} tabIndex={-1}>{slices.find(([key]) => key === state.slice)?.[1] ?? "Всего проектов"}</h3>
        <p aria-live="polite">{interfaceMessage("Найдено: {0}", [hub.pagination?.total ?? visible.length])}{state.currency !== "all" && <> · {state.currency}</>}{selectedPerson && <> · {selectedPerson} · <span>{state.personRole === "manager" ? "Руководит" : "Участвует"}</span></>}</p></div>
        <Button appearance="subtle" onClick={() => onChange(initialProjectPortfolioState)}>Сбросить фильтры</Button></div>
      <div className="project-portfolio-toolbar"><Input type="search" aria-label="Поиск в обзоре проектов" value={state.query} placeholder="Проект, код или сотрудник" onChange={event => onChange({...state, query: event.target.value})} />
        <WorkspaceSelect aria-label="Срез проектов в обзоре" value={state.slice} onChange={event => { const value = slices.find(([key]) => key === event.target.value)?.[0]; if (value) onChange({...state, slice: value}); }}>
          {slices.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </WorkspaceSelect><WorkspaceSelect aria-label="Валюта проектов в обзоре" value={state.currency} onChange={event => onChange({...state, currency: event.target.value})}><option value="all">Все валюты</option>{["UZS", "USD", "EUR"].map(currency => <option key={currency} value={currency}>{currency}</option>)}</WorkspaceSelect>
        <WorkspaceSelect aria-label="Порядок проектов в обзоре" value={state.sort} onChange={event => { const value = (["attention", "deadline", "title"] as const).find(key => key === event.target.value); if (value) onChange({...state, sort: value}); }}>
          <option value="attention">Сначала требуют внимания</option><option value="deadline">По окончанию проекта</option><option value="title">По названию</option>
        </WorkspaceSelect></div>
      <div className="project-portfolio-projects">{visible.map(row => <article key={row.project.id} className="project-portfolio-project" data-attention={row.attention}>
        <div className="project-portfolio-project-title"><div className="project-portfolio-badges"><span>{row.project.code}</span><span data-lifecycle={row.project.lifecycleStatus}>{row.project.lifecycleStatus === "active" ? "Активный проект" : "Завершённый проект"}</span>{row.project.accessStatus === "closed" && <span>Ограниченный доступ</span>}</div>
          <Button className="project-portfolio-title-button" appearance="subtle" onClick={() => onOpen({projectId: row.project.id})}>{row.project.title}</Button>
          {row.lateProject && <p className="project-portfolio-attention"><Warning20Regular aria-hidden="true" /><span>Срок проекта прошёл</span></p>}
          <ProjectWorkIssues row={row} peopleById={peopleById} onOpen={onOpen} />
          {row.workstreamCount > 0 ? row.detailsLoaded ? <details><summary><span>Направления</span> · {row.workstreamCount}</summary><div className="project-portfolio-streams">{row.workstreams.map(stream => <Button appearance="subtle" key={stream.id} onClick={() => onOpen({projectId: row.project.id, workstreamId: stream.id})}>{stream.title}</Button>)}</div></details> : <Button appearance="subtle" className="project-portfolio-stream-link" onClick={() => onOpen({projectId: row.project.id})}>{interfaceMessage("Направления · {0}", [row.workstreamCount])}</Button> : <p className="project-portfolio-note">Направления не добавлены</p>}
        </div>
        <div className="project-portfolio-project-people"><ProjectPerson person={peopleById.get(row.project.managerUserId)} label="Руководитель" token={token} />
          {row.participantIds.length > 0 && <details><summary><span>Участники проекта</span> · {row.participantIds.length}</summary><div className="project-portfolio-roster">{row.participantIds.map(id => <ProjectPerson key={id} person={peopleById.get(id)} label={row.project.responsibleUserIds.includes(id) ? "Менеджер проекта" : "Исполнитель работ"} token={token} />)}</div></details>}
        </div>
        <div className="project-portfolio-project-facts"><dl><div><dt>Плановый бюджет</dt><dd>{formatMoney(row.project.budget, row.project.currency)}</dd></div><div><dt>Период проекта</dt><dd>{calendarDate(row.project.startDate)} — {calendarDate(row.project.endDate)}</dd></div></dl>
          {row.progressTotal > 0 ? <div className="project-portfolio-progress"><span>{interfaceMessage("Выполнено работ: {0} / {1}", [row.completed, row.progressTotal])}</span><progress aria-label={interfaceMessage("Выполнение работ: {0}", [row.project.title])} value={row.completed} max={row.progressTotal} /></div> : <p className="project-portfolio-note">Нет работ для расчёта прогресса</p>}
          <Button className="project-portfolio-budget-link" appearance="subtle" aria-label={interfaceMessage("Бюджет проекта: {0}", [row.project.title])} onClick={() => onBudget(row.project.id)}>Бюджет и расходы</Button>
        </div>
        <Button shape="circular" className="ws-navigation-arrow" icon={<ArrowRight20Regular />} aria-label={interfaceMessage("Открыть проект: {0}", [row.project.title])} onClick={() => onOpen({projectId: row.project.id})} />
      </article>)}{!visible.length && <p className="project-portfolio-empty">{portfolio.rows.length ? "По выбранным фильтрам проектов нет." : "Проектов пока нет. Создайте первый проект — он появится в обзоре."}</p>}</div>
      {hub.pagination && onPage && <ProjectPageNavigation page={hub.pagination} label="Проекты портфеля" busy={refreshing} onChange={onPage} />}
      <p className="project-portfolio-note">Прогресс — выполненные работы из всех, кроме отменённых. Завершение проекта учитывается отдельно. Проекты без даты окончания не считаются просроченными по сроку проекта.</p>
    </section>
  </section>;
}
