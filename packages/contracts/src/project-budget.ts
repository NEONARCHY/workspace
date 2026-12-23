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
}
