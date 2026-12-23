/** A single server window; callers replace it rather than append previous pages. */
export interface ProjectHubPagination {
  readonly offset: number;
  readonly limit: number;
  readonly total: number;
  readonly hasMore: boolean;
}

export interface ProjectHubPortfolioCounts {
  readonly all: number;
  readonly active: number;
  readonly completed: number;
  readonly attention: number;
  readonly ending: number;
}

export interface ProjectHubPortfolioBudget {
  readonly currency: string;
  /** Exact integers: a portfolio total may exceed Number.MAX_SAFE_INTEGER. */
  readonly amount: string;
  readonly activeAmount: string;
  readonly count: number;
}

export interface ProjectHubPortfolioMember {
  readonly id: string;
  readonly managing: number;
  readonly participating: number;
  readonly openWorks: number;
  readonly overdueWorks: number;
}

export interface ProjectHubPortfolioDeadline {
  readonly id: string;
  readonly projectId: string;
  readonly projectTitle: string;
  readonly workstreamId?: string | null;
  readonly itemId?: string | null;
  readonly kind: "project" | "task" | "event";
  readonly title: string;
  readonly due: string;
  readonly time: number;
  readonly personIds: readonly string[];
}

export interface ProjectHubPortfolioSummary {
  readonly counts: ProjectHubPortfolioCounts;
  readonly budgets: readonly ProjectHubPortfolioBudget[];
  readonly people: readonly ProjectHubPortfolioMember[];
  readonly deadlines: readonly ProjectHubPortfolioDeadline[];
  readonly deadlineCounts: Readonly<Record<"all" | "overdue" | "week" | "month", number>>;
  readonly deadlinePagination: ProjectHubPagination;
  readonly asOf: string;
}

export interface ProjectHubPageOptions {
  readonly offset?: number;
  readonly slice?: "all" | "active" | "completed" | "attention" | "ending";
  readonly query?: string;
  readonly currency?: "all" | "UZS" | "USD" | "EUR";
  readonly personId?: string;
  readonly personRole?: "manager" | "participant";
  readonly sort?: "attention" | "deadline" | "title" | "updated";
  readonly deadlinePeriod?: "all" | "overdue" | "week" | "month";
  readonly deadlineOffset?: number;
  /** Date.getTimezoneOffset(): preserves inclusive project dates in the viewer's timezone. */
  readonly timezoneOffset?: number;
  /** IANA timezone: date-specific daylight-saving rules take priority over the offset. */
  readonly timezone?: string;
  readonly focusId?: string;
  readonly detailId?: string;
  readonly includeDetail?: boolean;
}

export interface ProjectHubProjectSummary {
  readonly projectId: string;
  readonly open: number;
  readonly overdue: number;
  readonly rejected: number;
  readonly completed: number;
  readonly cancelled: number;
  readonly progressTotal: number;
  readonly workstreamCount: number;
  readonly participantIds: readonly string[];
}
