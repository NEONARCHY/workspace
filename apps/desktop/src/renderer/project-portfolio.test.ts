import { expect, it } from "vitest";
import { buildProjectPortfolio, matchesProjectSlice, projectEndTime, withinProjectDeadline } from "./project-portfolio";
import { projectPortfolioFixture } from "./test-fixtures/project-portfolio";

const now = Date.parse("2026-12-11T09:00:00Z");
it("uses real lifecycle and work states, excludes cancelled work from progress and closed projects from overdue queues", () => {
  const hub = projectPortfolioFixture(now);
  const original = JSON.stringify(hub);
  const portfolio = buildProjectPortfolio({...hub, items: [...hub.items,
    {...hub.items[0]!, id: "stale-closed-work", projectId: "portfolio-project-3", workstreamId: "stream-portfolio-project-3"},
    {...hub.items[0]!, id: "unavailable-work", projectId: "unavailable-project"},
  ]}, now);
  expect(portfolio.counts).toEqual({all: 6, active: 4, completed: 2, attention: 2, ending: 2});
  expect(portfolio.rows[0]).toMatchObject({completed: 1, progressTotal: 2, overdue: 1, cancelled: 1});
  expect(portfolio.rows[0]?.overdueItems.map(item => item.id)).toEqual(["work-overdue"]);
  expect(portfolio.rows.find(row => row.project.id === "portfolio-project-3")?.overdueItems).toEqual([]);
  expect(portfolio.rows.find(row => row.project.id === "portfolio-project-5")?.rejectedItems.map(item => item.id)).toEqual(["work-rejected"]);
  expect(portfolio.rows.find(row => row.project.id === "portfolio-project-3")?.overdue).toBe(0);
  expect(portfolio.deadlines.some(item => item.itemId === "stale-closed-work" || item.itemId === "unavailable-work")).toBe(false);
  expect(portfolio.deadlines.some(item => item.itemId === "work-cancelled" || item.itemId === "work-rejected")).toBe(false);
  expect(portfolio.rows.find(row => row.project.id === "portfolio-project-4")?.attention).toBe(false);
  expect(JSON.stringify(hub)).toBe(original);
});
it("sums exact integer budgets separately by currency even above the safe total Number range", () => {
  const hub = projectPortfolioFixture(now);
  const portfolio = buildProjectPortfolio({...hub, projects: hub.projects.map(project => ({...project, budget: Number.MAX_SAFE_INTEGER}))}, now);
  expect(portfolio.budgets.find(budget => budget.currency === "UZS")?.amount).toBe(4n * BigInt(Number.MAX_SAFE_INTEGER));
  expect(portfolio.budgets.find(budget => budget.currency === "USD")?.amount).toBe(BigInt(Number.MAX_SAFE_INTEGER));
});
it("deduplicates team membership and separates management from participation", () => {
  const hub = projectPortfolioFixture(now);
  const portfolio = buildProjectPortfolio({...hub, projects: hub.projects.map(project => ({...project, responsibleUserIds: [...project.responsibleUserIds, project.managerUserId]})),
    items: hub.items.map(item => ({...item, assigneeUserIds: [...item.assigneeUserIds, ...item.assigneeUserIds]}))}, now);
  const member = portfolio.people.find(person => person.id === "portfolio-person-3");
  expect(member?.openWorks).toBe(3);
  expect(member?.overdueWorks).toBe(1);
  expect(member?.participating).toHaveLength(4);
  expect(portfolio.rows.every(row => !row.participantIds.includes(row.project.managerUserId))).toBe(true);
});
it("treats date-only project endings as inclusive local calendar days and rejects invalid dates", () => {
  expect(projectEndTime("2026-12-11")).toBe(new Date(2026, 11, 11, 23, 59, 59, 999).getTime());
  expect(projectEndTime("2026-02-30")).toBe(null);
  expect(projectEndTime(null)).toBe(null);
  expect(withinProjectDeadline(now, "week", now)).toBe(true);
  expect(withinProjectDeadline(now - 1, "week", now)).toBe(false);
  expect(withinProjectDeadline(now - 1, "overdue", now)).toBe(true);
  const portfolio = buildProjectPortfolio(projectPortfolioFixture(now), now);
  expect(portfolio.rows.filter(row => matchesProjectSlice(row, "ending"))).toHaveLength(2);
});
