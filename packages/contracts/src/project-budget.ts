export interface ProjectBudgetArticle {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly amount: string;
  readonly currency: "UZS" | "USD" | "EUR";
  readonly funding: "donor" | "own" | "unspecified";
  readonly actualAmount: string;
  readonly remainingAmount: string;
  readonly actualByCurrency?: readonly { readonly currency: string; readonly amount: string }[];
}
export interface ProjectBudgetArticleInput {
  readonly idempotencyKey?: string;
  readonly title: string;
  readonly amount: string;
  readonly currency: "UZS" | "USD" | "EUR";
  readonly funding: "donor" | "own" | "unspecified";
}
export interface ProjectBudgetPlan {
  readonly budget: number;
  readonly currency: "UZS" | "USD" | "EUR";
}
export interface ProjectBudgetPlanInput extends ProjectBudgetPlan {
  readonly expected: ProjectBudgetPlan;
}
export interface ProjectBudgetChange {
  readonly id: string;
  readonly actorName: string;
  readonly createdAt: string;
  readonly before: ProjectBudgetPlan;
  readonly after: ProjectBudgetPlan;
}
export interface ProjectBudgetSummary {
  readonly projectId: string;
  readonly articles: readonly ProjectBudgetArticle[];
  readonly actualByCurrency: readonly { readonly currency: string; readonly amount: string }[];
  readonly remainingProjectAmount: string;
  readonly plan?: ProjectBudgetPlan;
  readonly canEditPlan?: boolean;
  readonly changes?: readonly ProjectBudgetChange[];
  readonly onec?: ProjectOnecSummary | null;
}
/** Amounts are exact UZS strings: 1C keeps grants and subsidies in sums. */
export interface ProjectOnecSummary {
  readonly sync: { readonly startDate: string; readonly lastSuccessAt: string | null; readonly stale: boolean };
  readonly canAssign: boolean;
  readonly contracts: readonly OnecContract[];
  readonly opening: string;
  readonly received: string;
  readonly paidInWorkspace: string;
  readonly balance: string;
  readonly spentInOnec: string;
  readonly balanceInOnec: string;
}
export interface OnecContract {
  readonly id: string;
  readonly donor: string;
  readonly contract: string;
  readonly subsidy: boolean;
  readonly opening: string;
  readonly received: string;
  readonly spent: string;
  readonly remaining: string;
  readonly active: boolean;
  readonly projectId: string | null;
}
export interface OnecContractList {
  readonly items: readonly OnecContract[];
}
export interface OnecContractAssignInput {
  readonly projectId: string | null;
  readonly expectedProjectId: string | null;
}
