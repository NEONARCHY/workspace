import type { ProjectHubItem, ProjectHubOverview, ProjectHubProject, WorkspacePerson } from "@yuksalish/contracts";

export const portfolioPeople: readonly WorkspacePerson[] = ["Тестовая Азиза", "Тестовый Бехруз", "Тестовая Зебо", "Тестовый Умид"].map((name, index) => ({
  id: `portfolio-person-${index}`, name, initials: name.split(" ").map(word => word[0]).join(""), role: "employee", color: "blue", status: "active",
}));
export function projectPortfolioFixture(now: number): ProjectHubOverview {
  const date = (days: number) => new Date(now + days * 86400000).toISOString().slice(0, 10);
  const instant = (days: number) => new Date(now + days * 86400000).toISOString();
  const person = (index: number) => `portfolio-person-${index}`;
  const project = (index: number, fields: Partial<ProjectHubProject>): ProjectHubProject => ({
    id: `portfolio-project-${index}`, code: `WS-${index}`, title: `Проект ${index}`, description: "Синтетический проект для проверки обзора.",
    managerUserId: person(0), responsibleUserIds: [person(2)], approverUserIds: [], startDate: date(-30), endDate: date(20),
    budget: 250000000, currency: "UZS", accessStatus: "open", lifecycleStatus: "active", approvedAmount: 0, canEdit: true,
    createdByUserId: person(0), createdAt: instant(-30), updatedAt: instant(0), ...fields,
  });
  const projects = [
    project(1, {title: "Развитие региональных инициатив"}),
    project(2, {title: "Молодёжное лидерство", managerUserId: person(1), budget: 65000, currency: "USD", endDate: date(12)}),
    project(3, {title: "Диалог с сообществами", managerUserId: person(1), budget: 120000000, lifecycleStatus: "completed", endDate: date(-10)}),
    project(4, {title: "Международное партнёрство", currency: "EUR", budget: 25000, startDate: null, endDate: null, responsibleUserIds: []}),
    project(5, {title: "Общественный мониторинг", managerUserId: person(2), budget: 80000000, accessStatus: "closed", endDate: date(-2)}),
    project(6, {title: "Архивная инициатива", budget: 0, lifecycleStatus: "completed", endDate: null, responsibleUserIds: []}),
  ];
  const workstreams = projects.map(row => ({id: `stream-${row.id}`, projectId: row.id, title: "Основное направление", description: "План проекта",
    startDate: row.startDate, endDate: row.endDate, sortOrder: 0, createdAt: instant(-30), updatedAt: instant(0)}));
  const item = (id: string, index: number, fields: Partial<ProjectHubItem>): ProjectHubItem => ({
    id, projectId: `portfolio-project-${index}`, workstreamId: `stream-portfolio-project-${index}`, kind: "task", title: id,
    description: "Тестовая проектная работа", startsAt: instant(-5), dueAt: instant(3), budget: 1000, status: "planned",
    assigneeUserIds: [person(3)], createdByUserId: person(0), createdAt: instant(-5), updatedAt: instant(0), requestCount: 0,
    approvedRequestCount: 0, actions: [], ...fields,
  });
  const items = [
    item("work-overdue", 1, {title: "Согласовать региональный план", status: "active", dueAt: instant(-1)}),
    item("work-completed", 1, {title: "Подготовить концепцию", status: "completed", dueAt: instant(-4)}),
    item("work-cancelled", 1, {title: "Отменённая встреча", status: "cancelled", dueAt: instant(-3)}),
    item("work-event", 2, {title: "Форум молодых лидеров", kind: "event", status: "active", assigneeUserIds: [person(1), person(3)]}),
    item("work-no-date", 2, {title: "Подготовить материалы", dueAt: null}),
    item("work-closed", 3, {title: "Итоговый отчёт", status: "completed", dueAt: instant(-11)}),
    item("work-rejected", 5, {title: "Уточнить программу мониторинга", status: "rejected", dueAt: instant(-2)}),
  ];
  return {projects, workstreams, items, requests: []};
}
