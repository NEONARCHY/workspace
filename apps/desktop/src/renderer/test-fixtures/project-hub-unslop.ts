import type { ProjectHubOverview, ProjectHubPageOptions } from "@yuksalish/contracts";
import {
  buildProjectPortfolio, matchesProjectSlice, projectPortfolioBudgets, withinProjectDeadline,
} from "../project-portfolio";
import { projectPortfolioFixture, portfolioPeople } from "./project-portfolio";

export const projectHubUnslopNow = Date.parse("2026-12-14T04:00:00.000Z");

/** Synthetic only. The same immutable source records drive both screenshot phases. */
export function projectHubUnslopFixture(workCount = 11): ProjectHubOverview {
  const base = projectPortfolioFixture(projectHubUnslopNow);
  const description = [
    "Исследование местных инициатив, обсуждение предложений с участниками и подготовка рекомендаций для следующего этапа программы.",
    "План объединяет работу команды, общественные обсуждения и выпуск итоговых материалов. Сроки и бюджеты сверяются с утверждённым планом проекта.",
    "В описании сохранены источники, пояснения к этапам и основания для изменения рабочего плана. Полный текст остаётся доступен сотрудникам проекта.",
    "Ответственные проверяют результаты исследования, согласуют программу встреч и уточняют содержание итогового отчёта по завершении этапов.",
  ].join("\n\n");
  const projects = Array.from({ length: 46 }, (_, index) => ({
    ...base.projects[index % base.projects.length]!,
    id: `unslop-project-${index + 1}`,
    code: `PR-${String(index + 1).padStart(3, "0")}`,
    title: index === 0
      ? "Развитие городских инициатив и оценка участия жителей в общественных программах на 2026–2027 годы"
      : `${base.projects[index % base.projects.length]!.title} · этап ${Math.floor(index / 6) + 1}`,
    description: index === 0 ? description : base.projects[index % base.projects.length]!.description,
    budget: index === 0 ? 187_650_000 : base.projects[index % base.projects.length]!.budget,
  }));
  const workstreams = projects.map((project, index) => ({
    ...base.workstreams[index % base.workstreams.length]!, id: `unslop-stream-${index + 1}`,
    projectId: project.id, title: "Исследование и развитие местных инициатив",
    description: "Рабочая программа, исследовательские материалы и обсуждения с участниками проекта",
  }));
  const longTitles = [
    "Подготовить исследовательскую концепцию, методологию оценки и показатели участия жителей в общественных программах",
    "Собрать и систематизировать сведения о местных инициативах, выполненных мероприятиях и предложениях участников",
    "Согласовать программу встреч с представителями команды и подготовить материалы для обсуждения",
    "Провести рабочую встречу по результатам исследования",
    "Подготовить итоговый отчёт и рекомендации",
  ];
  const statuses = ["planned", "active", "completed", "rejected", "cancelled"] as const;
  const items = projects.flatMap((project, projectIndex) => Array.from({
    length: projectIndex === 0 ? workCount : 3,
  }, (_, itemIndex) => ({
    ...base.items[0]!, id: `unslop-work-${projectIndex + 1}-${itemIndex + 1}`,
    projectId: project.id, workstreamId: workstreams[projectIndex]!.id,
    title: longTitles[itemIndex % longTitles.length]!,
    description: itemIndex === 0 ? description : "Работа выполняется по утверждённой программе проекта",
    kind: itemIndex === 3 ? "event" as const : "task" as const,
    status: statuses[itemIndex % statuses.length]!, budget: 12_500_000 + itemIndex * 850_000,
    assigneeUserIds: itemIndex % 3 === 0 ? [] : [portfolioPeople[(itemIndex + 1) % portfolioPeople.length]!.id],
    dueAt: new Date(projectHubUnslopNow + (itemIndex - 3) * 86_400_000).toISOString(),
    startsAt: new Date(projectHubUnslopNow - 8 * 86_400_000).toISOString(),
  })));
  return { projects, workstreams, items, requests: [] };
}

export function projectHubUnslopPage(hub: ProjectHubOverview, query: URLSearchParams): ProjectHubOverview {
  const portfolio = buildProjectPortfolio(hub, projectHubUnslopNow);
  const slice = (query.get("slice") ?? "all") as NonNullable<ProjectHubPageOptions["slice"]>;
  const period = (query.get("deadlinePeriod") ?? "all") as NonNullable<ProjectHubPageOptions["deadlinePeriod"]>;
  const search = (query.get("query") ?? "").trim().toLocaleLowerCase();
  const personId = query.get("personId") ?? "";
  const people = new Map(portfolioPeople.map(person => [person.id, person.name]));
  const rows = portfolio.rows.filter(row => matchesProjectSlice(row, slice)
    && (!query.get("currency") || query.get("currency") === "all" || row.project.currency === query.get("currency"))
    && (!personId || (query.get("personRole") === "participant"
      ? row.participantIds.includes(personId) : row.project.managerUserId === personId))
    && `${row.project.title} ${row.project.code} ${[row.project.managerUserId, ...row.participantIds]
      .map(id => people.get(id) ?? "").join(" ")}`.toLocaleLowerCase().includes(search))
    .sort((a, b) => query.get("sort") === "updated" ? hub.projects.indexOf(a.project) - hub.projects.indexOf(b.project) : (query.get("sort") === "title" ? 0
      : (query.get("sort") === "deadline" ? 0 : Number(b.attention) - Number(a.attention) || b.overdue - a.overdue)
        || (a.endTime ?? Infinity) - (b.endTime ?? Infinity)) || a.project.title.localeCompare(b.project.title, "ru"));
  let offset = Number(query.get("offset") ?? 0);
  const focus = query.get("focusId");
  if (focus) {
    const index = rows.findIndex(row => row.project.id === focus);
    if (index >= 0) offset = Math.floor(index / 15) * 15;
  }
  const page = rows.slice(offset, offset + 15).map(row => row.project);
  const detailId = query.get("includeDetail") === "false" ? null
    : page.find(project => project.id === query.get("detailId"))?.id ?? page[0]?.id ?? null;
  const deadlineOffset = Number(query.get("deadlineOffset") ?? 0);
  const deadlines = portfolio.deadlines.filter(row => withinProjectDeadline(row.time, period, projectHubUnslopNow));
  const activeBudgets = new Map(projectPortfolioBudgets(portfolio.rows.filter(row => row.project.lifecycleStatus === "active"))
    .map(budget => [budget.currency, budget.amount]));
  return {
    projects: page, workstreams: hub.workstreams.filter(row => row.projectId === detailId),
    items: hub.items.filter(row => row.projectId === detailId), requests: [], detailProjectId: detailId,
    summaries: rows.slice(offset, offset + 15).map(row => ({projectId: row.project.id,
      open: row.open, overdue: row.overdue, rejected: row.rejected, completed: row.completed,
      cancelled: row.cancelled, progressTotal: row.progressTotal, workstreamCount: row.workstreams.length,
      participantIds: row.participantIds})),
    pagination: { offset, limit: 15, total: rows.length, hasMore: offset + 15 < rows.length },
    portfolio: {
      counts: portfolio.counts,
      budgets: portfolio.budgets.map(budget => ({ ...budget, amount: String(budget.amount),
        activeAmount: String(activeBudgets.get(budget.currency) ?? 0n) })),
      people: portfolio.people.map(person => ({ id: person.id, managing: person.managing.length,
        participating: person.participating.length, openWorks: person.openWorks, overdueWorks: person.overdueWorks })),
      deadlines: deadlines.slice(deadlineOffset, deadlineOffset + 15).map(deadline => ({ ...deadline,
        projectTitle: hub.projects.find(project => project.id === deadline.projectId)?.title ?? "" })),
      deadlineCounts: Object.fromEntries((["all", "overdue", "week", "month"] as const).map(key => [key,
        portfolio.deadlines.filter(row => withinProjectDeadline(row.time, key, projectHubUnslopNow)).length,
      ])) as Record<"all" | "overdue" | "week" | "month", number>,
      deadlinePagination: { offset: deadlineOffset, limit: 15, total: deadlines.length,
        hasMore: deadlineOffset + 15 < deadlines.length },
      asOf: new Date(projectHubUnslopNow).toISOString(),
    },
  };
}

/** All API destinations, including configured external bases, stay inside this fixture. */
export function installProjectHubUnslopFixture(): void {
  const density = new URLSearchParams(location.search).get("density");
  const source = projectHubUnslopFixture(density === "sparse" ? 3 : density === "dense" ? 100 : 11);
  const originalFetch = window.fetch.bind(window);
  Date.now = () => projectHubUnslopNow;
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (!url.pathname.includes("/api/v1/")) return originalFetch(input, init);
    if (init?.signal?.aborted) throw new DOMException("Synthetic request aborted", "AbortError");
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    if (method === "GET" && url.pathname === "/api/v1/project-hub") return Response.json(source);
    if (method === "GET" && url.pathname === "/api/v1/project-hub/page") return Response.json(projectHubUnslopPage(source, url.searchParams));
    return Response.json({ detail: "Этот запрос не входит в синтетическую проверку" }, { status: 404 });
  };
}
