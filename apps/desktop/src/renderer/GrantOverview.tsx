import { useMemo, useState } from "react";
import { Button } from "@fluentui/react-components";
import { ArrowLeft20Regular, ArrowRight20Regular, Globe24Regular } from "@fluentui/react-icons";
import type { GrantRegistryStage, GrantSummary, WorkspacePerson } from "@yuksalish/contracts";
import { Input } from "./WorkspaceInput";
import { WorkspaceSelect } from "./WorkspaceSelect";
import { TaskPersonAvatar } from "./TaskPersonAvatar";
import { GrantParticipant } from "./GrantParticipant";
import { formatRussianDateTime } from "./date-time-format";
import { registryBudgets, registryLabels, registryStage, registryStages } from "./grant-registry";
import "./grant-overview.css";

type Stage = GrantRegistryStage | "all" | "unclassified";
const descriptions: Record<GrantRegistryStage, string> = {
  ongoing: "Грант получен, проект идёт", submitted: "Отправлены донору, ждём решения",
  planned: "Готовимся к подаче", rejected: "Отказ по заявке",
};
const dateLabel = (value: string) => formatRussianDateTime(new Date(value), {dateStyle: "medium", timeStyle: "short"});

export function GrantOverview({ grants, people, token, now, onOpen, onBack }: {
  readonly grants: readonly GrantSummary[];
  readonly people: readonly WorkspacePerson[];
  readonly token: string;
  readonly now: number;
  readonly onOpen: (id: string) => void;
  readonly onBack: () => void;
}) {
  const [stage, setStage] = useState<Stage>("all");
  const [employee, setEmployee] = useState("");
  const [employeeRole, setEmployeeRole] = useState("leading");
  const [query, setQuery] = useState("");
  const [urgency, setUrgency] = useState("all");
  const peopleById = useMemo(() => new Map(people.map(person => [person.id, person])), [people]);
  const groups = useMemo(() => {
    const result: Record<Exclude<Stage, "all">, GrantSummary[]> = {
      ongoing: [], submitted: [], planned: [], rejected: [], unclassified: [],
    };
    for (const grant of grants) result[registryStage(grant)].push(grant);
    return result;
  }, [grants]);
  const staff = useMemo(() => {
    const ids = new Set(grants.flatMap(grant => [grant.assigneeId, ...grant.coAssigneeIds]));
    return [...ids].map(id => ({ id, person: peopleById.get(id),
      leading: grants.filter(grant => grant.assigneeId === id),
      participating: grants.filter(grant => grant.assigneeId !== id && grant.coAssigneeIds.includes(id)),
    })).sort((a, b) => b.leading.length - a.leading.length || b.participating.length - a.participating.length
      || (a.person?.name ?? a.id).localeCompare(b.person?.name ?? b.id, "ru"));
  }, [grants, peopleById]);
  const deadlines = useMemo(() => groups.planned.flatMap(grant => grant.registry?.submissionDueAt
    ? [{grant, due: grant.registry.submissionDueAt, time: Date.parse(grant.registry.submissionDueAt)}] : [])
    .sort((a, b) => a.time - b.time), [groups]);
  const deadlineCounts = {
    overdue: deadlines.filter(item => item.time < now).length,
    week: deadlines.filter(item => { const diff = item.time - now; return diff >= 0 && diff <= 7 * 86400000; }).length,
    month: deadlines.filter(item => { const diff = item.time - now; return diff >= 0 && diff <= 30 * 86400000; }).length,
  };
  const visibleDeadlines = deadlines.filter(item => {
    const diff = item.time - now;
    return urgency === "all" || (urgency === "overdue" && diff < 0) || (urgency === "week" && diff >= 0 && diff <= 7 * 86400000)
      || (urgency === "month" && diff >= 0 && diff <= 30 * 86400000);
  });
  const search = query.trim().toLocaleLowerCase();
  const visible = grants.filter(grant => (stage === "all" || registryStage(grant) === stage)
    && (!employee || (employeeRole === "leading" ? grant.assigneeId === employee : grant.coAssigneeIds.includes(employee)))
    && `${grant.title} ${grant.registry?.donor ?? ""} ${grant.registry?.country ?? ""} ${[grant.assigneeId, ...grant.coAssigneeIds].map(id => peopleById.get(id)?.name ?? "").join(" ")}`.toLocaleLowerCase().includes(search));
  const reset = () => { setStage("all"); setEmployee(""); setQuery(""); };

  return <div className="grant-overview" aria-label="Обзор грантовых заявок">
    <div className="grant-overview-intro"><div><p className="view-kicker"><Globe24Regular aria-hidden="true" /> Международные проекты</p>
      <h2>От идеи до работающего проекта</h2><p>Заявки, люди и ближайшие точки внимания — в одном обзоре.</p></div>
      <Button icon={<ArrowLeft20Regular />} onClick={onBack}>К списку заявок</Button></div>
    <section className="grant-overview-map" aria-label="Карта международных проектов">
      <div className="grant-overview-section-heading"><h3>Карта международных проектов</h3><span>По доступным вам заявкам</span></div>
      <div className="grant-overview-metrics">
        <button type="button" className="grant-overview-metric grant-overview-total" aria-pressed={stage === "all"} onClick={() => setStage("all")}>
          <span>Всего заявок</span><strong>{grants.length}</strong><small>Полный портфель</small><b>{registryBudgets(grants)}</b>
          <small>Без бюджета: {grants.filter(grant => grant.registry?.budgetAmount == null).length}</small></button>
        {registryStages.map(key => <button type="button" key={key} data-stage={key} className="grant-overview-metric" aria-pressed={stage === key} onClick={() => setStage(key)}>
          <span>{registryLabels[key]}</span><strong>{groups[key].length}</strong><small>{descriptions[key]}</small>
          <b>{registryBudgets(groups[key])}</b><small>{grants.length ? Math.round(groups[key].length / grants.length * 100) : 0}% от всех заявок</small>
        </button>)}
      </div>
      <div className="grant-overview-distribution" aria-hidden="true">{[...registryStages, "unclassified" as const].map(key => groups[key].length > 0
        && <span key={key} data-stage={key} style={{flex: groups[key].length}} />)}</div>
      {groups.unclassified.length > 0 && <div className="grant-overview-clarify"><span>Без уточнённого этапа: {groups.unclassified.length}. <span>Эти заявки включены в общее количество.</span></span>
        <Button appearance="subtle" onClick={() => setStage("unclassified")}>Уточнить этапы</Button></div>}
    </section>
    <div className="grant-overview-insights">
      <section className="grant-overview-panel" aria-label="Ближайшие дедлайны грантов">
        <div className="grant-overview-section-heading"><h3>Ближайшие дедлайны</h3><span>Планируемые подачи</span></div>
        <div className="grant-overview-deadline-filters" role="group" aria-label="Срочность подачи">
          {([["all", "Все", deadlines.length], ["overdue", "Просрочены", deadlineCounts.overdue], ["week", "До 7 дней", deadlineCounts.week], ["month", "До 30 дней", deadlineCounts.month]] as const).map(([key, label, count]) =>
            <Button key={key} appearance="subtle" aria-pressed={urgency === key} onClick={() => setUrgency(key)}>{label} · {count}</Button>)}
        </div>
        <div className="grant-overview-deadlines">{visibleDeadlines.map(({grant, due}) => {
          const days = Math.ceil((Date.parse(due) - now) / 86400000);
          return <button key={grant.id} type="button" className="grant-overview-deadline" onClick={() => onOpen(grant.id)}>
            <span className="grant-overview-date"><strong>{formatRussianDateTime(new Date(due), {day: "2-digit"})}</strong><small>{formatRussianDateTime(new Date(due), {month: "short"})}</small></span>
            <span><strong>{grant.title}</strong><small>{peopleById.get(grant.assigneeId)?.name ?? "Сотрудник недоступен"} · {registryBudgets([grant])}</small><small>{dateLabel(due)}</small></span>
            <span className="grant-overview-days" data-overdue={Date.parse(due) < now}>{Date.parse(due) < now ? "Срок прошёл" : days === 0 ? "Сегодня" : <>Через {days} дн.</>}</span>
          </button>;
        })}{!visibleDeadlines.length && <p className="grant-overview-empty">{deadlines.length ? "В этом периоде дедлайнов нет." : "Сроки подачи ещё не указаны."}</p>}</div>
        {groups.planned.some(grant => !grant.registry?.submissionDueAt) && <p className="grant-overview-note">Без срока подачи: {groups.planned.filter(grant => !grant.registry?.submissionDueAt).length}. <span>Укажите его в карточке заявки.</span></p>}
      </section>
      <section className="grant-overview-panel" aria-label="Сотрудники и заявки">
        <div className="grant-overview-section-heading"><h3>Команда портфеля</h3><span>Кто ведёт и участвует</span></div>
        <p className="grant-overview-note">Нажмите на количество, чтобы увидеть заявки сотрудника.</p>
        <div className="grant-overview-staff-scroll"><table className="grant-overview-staff"><thead><tr><th>Сотрудник</th><th>Ведёт</th><th>Участвует</th><th>Бюджет заявок в ведении</th></tr></thead>
          <tbody>{staff.map(row => <tr key={row.id} data-selected={employee === row.id}>
            <td><span className="grant-overview-person"><TaskPersonAvatar person={row.person} token={token} size={28} /><strong>{row.person?.name ?? "Сотрудник недоступен"}</strong></span></td>
            <td><Button appearance="subtle" aria-label={`Ведёт: ${row.person?.name ?? "Сотрудник недоступен"}`} aria-pressed={employee === row.id && employeeRole === "leading"} onClick={() => { setEmployee(row.id); setEmployeeRole("leading"); }}>{row.leading.length}</Button></td>
            <td><Button appearance="subtle" aria-label={`Участвует: ${row.person?.name ?? "Сотрудник недоступен"}`} aria-pressed={employee === row.id && employeeRole === "participating"} onClick={() => { setEmployee(row.id); setEmployeeRole("participating"); }}>{row.participating.length}</Button></td>
            <td>{registryBudgets(row.leading)}</td></tr>)}</tbody></table>
          {!staff.length && <p className="grant-overview-empty">Команда появится вместе с заявками.</p>}</div>
      </section>
    </div>
    <section className="grant-overview-register" aria-label="Реестр грантовых заявок">
      <div className="grant-overview-section-heading"><div><h3>{stage === "all" ? "Все грантовые заявки" : registryLabels[stage]}</h3><p className="grant-overview-note" aria-live="polite">Найдено: {visible.length}{employee && <> · {peopleById.get(employee)?.name ?? "Сотрудник недоступен"} · <span>{employeeRole === "leading" ? "ведёт" : "участвует"}</span></>}</p></div>
        <Button appearance="subtle" onClick={reset}>Сбросить фильтры</Button></div>
      <div className="grant-overview-toolbar"><WorkspaceSelect aria-label="Категория реестра" value={stage} onChange={event => { const next = (["all", "unclassified", ...registryStages] as const).find(key => key === event.target.value); if (next) setStage(next); }}>
        <option value="all">Все категории</option>{[...registryStages, "unclassified" as const].map(key => <option key={key} value={key}>{registryLabels[key]}</option>)}
      </WorkspaceSelect><Input type="search" aria-label="Поиск в обзоре грантов" value={query} onChange={event => setQuery(event.target.value)} placeholder="Название, донор, страна или сотрудник" /></div>
      <div className="grant-overview-projects">{visible.map(grant => <article key={grant.id} className="grant-overview-project" data-stage={registryStage(grant)}>
        <div className="grant-overview-project-title"><span className="grant-registry-badge" data-stage={registryStage(grant)}>{registryLabels[registryStage(grant)]}</span>
          <Button appearance="subtle" className="grant-overview-title-button" onClick={() => onOpen(grant.id)}>{grant.title}</Button><p>{[grant.registry?.donor, grant.registry?.country].filter(Boolean).join(" · ") || "Донор и страна не указаны"}</p></div>
        <div className="grant-overview-project-team"><GrantParticipant person={peopleById.get(grant.assigneeId)} label="Ответственный" token={token} size={28} />
          {grant.coAssigneeIds.length > 0 && <details><summary><span>Участники</span> · {grant.coAssigneeIds.length}</summary><div className="grant-overview-roster">{grant.coAssigneeIds.map(id => <GrantParticipant key={id} person={peopleById.get(id)} label="Соисполнитель" token={token} size={28} />)}</div></details>}</div>
        <dl><div><dt>Общий бюджет проекта</dt><dd>{registryBudgets([grant])}</dd></div><div><dt>Срок подачи</dt><dd>{grant.registry?.submissionDueAt ? dateLabel(grant.registry.submissionDueAt) : "Не указан"}</dd></div></dl>
        <Button shape="circular" className="ws-navigation-arrow" icon={<ArrowRight20Regular />} aria-label={`Открыть заявку: ${grant.title}`} onClick={() => onOpen(grant.id)} />
      </article>)}{!visible.length && <p className="grant-overview-empty">{grants.length ? "По выбранным фильтрам заявок нет." : "Заявок пока нет. Создайте первую заявку — она появится в обзоре."}</p>}</div>
      <p className="grant-overview-note">Этап у донора учитывается отдельно от внутреннего согласования. Бюджеты разных валют показаны отдельно, без пересчёта.</p>
    </section>
  </div>;
}
