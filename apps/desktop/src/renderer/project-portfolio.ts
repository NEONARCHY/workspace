import type { ProjectHubItem, ProjectHubOverview, ProjectHubProject } from "@yuksalish/contracts";

export type ProjectPortfolioSlice = "all" | "active" | "completed" | "attention" | "ending";
export interface ProjectPortfolioState {
  readonly slice: ProjectPortfolioSlice;
  readonly query: string;
  readonly currency: string;
  readonly personId: string;
  readonly personRole: "manager" | "participant";
  readonly deadlinePeriod: "all" | "overdue" | "week" | "month";
  readonly sort: "attention" | "deadline" | "title";
}
export const initialProjectPortfolioState: ProjectPortfolioState = {
  slice: "all", query: "", currency: "all", personId: "", personRole: "manager",
  deadlinePeriod: "all", sort: "attention",
};
export interface ProjectPortfolioRow {
  readonly project: ProjectHubProject;
  readonly items: readonly ProjectHubItem[];
  readonly workstreams: ProjectHubOverview["workstreams"];
  readonly workstreamCount: number;
  readonly detailsLoaded: boolean;
  readonly participantIds: readonly string[];
  readonly completed: number;
  readonly progressTotal: number;
  readonly open: number;
  readonly overdue: number;
  readonly overdueItems: readonly ProjectHubItem[];
  readonly rejectedItems: readonly ProjectHubItem[];
  readonly rejected: number;
  readonly cancelled: number;
  readonly endTime: number | null;
  readonly lateProject: boolean;
  readonly attention: boolean;
  readonly ending: boolean;
}
export interface ProjectPortfolioDeadline {
  readonly id: string;
  readonly projectId: string;
  readonly workstreamId?: string;
  readonly itemId?: string;
  readonly kind: "project" | "task" | "event";
  readonly title: string;
  readonly due: string;
  readonly time: number;
  readonly personIds: readonly string[];
}
export interface ProjectPortfolioPerson {
  readonly id: string;
  readonly managing: readonly ProjectPortfolioRow[];
  readonly participating: readonly ProjectPortfolioRow[];
  readonly openWorks: number;
  readonly overdueWorks: number;
}
export const portfolioDay = 86_400_000;
/** A project's calendar end date is inclusive in the viewer's local timezone. */
export function projectEndTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59, 59, 999);
  return date.getFullYear() === Number(match[1]) && date.getMonth() === Number(match[2]) - 1
    && date.getDate() === Number(match[3]) ? date.getTime() : null;
}
export function projectPortfolioBudgets(rows: readonly ProjectPortfolioRow[]): readonly {currency: string; amount: bigint; count: number}[] {
  const totals = new Map<string, {currency: string; amount: bigint; count: number}>();
  for (const {project} of rows) {
    const total = totals.get(project.currency) ?? {currency: project.currency, amount: 0n, count: 0};
    total.amount += BigInt(project.budget); total.count += 1; totals.set(project.currency, total);
  }
  return [...totals.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}
export function buildProjectPortfolio(hub: ProjectHubOverview, now: number) {
  const itemsByProject = new Map<string, ProjectHubItem[]>();
  const streamsByProject = new Map<string, ProjectHubOverview["workstreams"][number][]>();
  for (const item of hub.items) {
    const items = itemsByProject.get(item.projectId) ?? [];
    items.push(item); itemsByProject.set(item.projectId, items);
  }
  for (const stream of hub.workstreams) {
    const streams = streamsByProject.get(stream.projectId) ?? [];
    streams.push(stream); streamsByProject.set(stream.projectId, streams);
  }
  const deadlines: ProjectPortfolioDeadline[] = [];
  const summaries = new Map(hub.summaries?.map(summary => [summary.projectId, summary]));
  const rows: ProjectPortfolioRow[] = hub.projects.map(project => {
    const items = itemsByProject.get(project.id) ?? [];
    const workstreams = streamsByProject.get(project.id) ?? [];
    const active = project.lifecycleStatus === "active";
    const openItems = items.filter(item => item.status === "planned" || item.status === "active");
    const overdueItems = active ? openItems.filter(item => item.dueAt && Date.parse(item.dueAt) < now)
      .sort((a, b) => Date.parse(a.dueAt ?? "") - Date.parse(b.dueAt ?? "") || a.title.localeCompare(b.title, "ru")) : [];
    const summary = summaries.get(project.id);
    const overdue = summary?.overdue ?? overdueItems.length;
    const endTime = projectEndTime(project.endDate);
    const lateProject = active && endTime !== null && endTime < now;
    const rejectedItems = items.filter(item => item.status === "rejected");
    const rejected = summary?.rejected ?? rejectedItems.length;
    const participantIds = summary?.participantIds ?? [...new Set([...project.responsibleUserIds, ...items.flatMap(item => item.assigneeUserIds)])]
      .filter(id => id !== project.managerUserId);
    if (active) {
      if (endTime !== null && project.endDate) deadlines.push({id: `project:${project.id}`, projectId: project.id,
        kind: "project", title: project.title, due: project.endDate, time: endTime, personIds: [project.managerUserId]});
      for (const item of openItems) {
        const time = item.dueAt ? Date.parse(item.dueAt) : NaN;
        // Do not offer a broken workstream link when its parent is unavailable.
        if (item.dueAt && Number.isFinite(time) && workstreams.some(stream => stream.id === item.workstreamId)) {
          deadlines.push({id: `work:${item.id}`, projectId: project.id, workstreamId: item.workstreamId,
            itemId: item.id, kind: item.kind, title: item.title, due: item.dueAt, time, personIds: item.assigneeUserIds});
        }
      }
    }
    return {project, items, workstreams, participantIds, endTime, lateProject, overdue, overdueItems, rejectedItems, rejected,
      workstreamCount: summary?.workstreamCount ?? workstreams.length,
      detailsLoaded: !hub.pagination || hub.detailProjectId === project.id,
      completed: summary?.completed ?? items.filter(item => item.status === "completed").length,
      cancelled: summary?.cancelled ?? items.filter(item => item.status === "cancelled").length,
      progressTotal: summary?.progressTotal ?? items.filter(item => item.status !== "cancelled").length,
      open: summary?.open ?? openItems.length, attention: active && (lateProject || overdue > 0 || rejected > 0),
      ending: active && endTime !== null && endTime >= now && endTime <= now + 30 * portfolioDay};
  });
  const staff = new Map<string, {id: string; managing: ProjectPortfolioRow[]; participating: ProjectPortfolioRow[]; openWorks: number; overdueWorks: number}>();
  const person = (id: string) => {
    const result = staff.get(id) ?? {id, managing: [], participating: [], openWorks: 0, overdueWorks: 0};
    staff.set(id, result); return result;
  };
  for (const row of rows) {
    person(row.project.managerUserId).managing.push(row);
    for (const id of row.participantIds) person(id).participating.push(row);
    if (row.project.lifecycleStatus !== "active") continue;
    for (const item of row.items) {
      if (item.status !== "planned" && item.status !== "active") continue;
      for (const id of new Set(item.assigneeUserIds)) {
        const member = person(id); member.openWorks += 1;
        if (item.dueAt && Date.parse(item.dueAt) < now) member.overdueWorks += 1;
      }
    }
  }
  deadlines.sort((a, b) => a.time - b.time || a.title.localeCompare(b.title, "ru"));
  const people: readonly ProjectPortfolioPerson[] = [...staff.values()].sort((a, b) =>
    b.managing.length - a.managing.length || b.participating.length - a.participating.length || a.id.localeCompare(b.id));
  return {rows, deadlines, people, budgets: projectPortfolioBudgets(rows),
    counts: {all: rows.length, active: rows.filter(row => row.project.lifecycleStatus === "active").length,
      completed: rows.filter(row => row.project.lifecycleStatus === "completed").length,
      attention: rows.filter(row => row.attention).length, ending: rows.filter(row => row.ending).length}};
}
export function matchesProjectSlice(row: ProjectPortfolioRow, slice: ProjectPortfolioSlice): boolean {
  return slice === "all" || (slice === "attention" ? row.attention : slice === "ending" ? row.ending : row.project.lifecycleStatus === slice);
}
export function withinProjectDeadline(time: number, period: ProjectPortfolioState["deadlinePeriod"], now: number) {
  const diff = time - now;
  return period === "all" || (period === "overdue" ? diff < 0 : diff >= 0 && diff <= (period === "week" ? 7 : 30) * portfolioDay);
}
