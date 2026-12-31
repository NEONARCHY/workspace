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
export interface ProjectOnecSummary {
  readonly sync: { readonly startDate: string; readonly lastSuccessAt: string | null; readonly lastErrorCode: string | null };
  readonly canAssign: boolean;
  readonly receipts: readonly OnecReceipt[];
  readonly receiptCount: number;
  readonly receivedByCurrency: readonly { readonly currency: string; readonly amount: string }[];
  readonly balanceByCurrency: readonly { readonly currency: string; readonly amount: string }[];
}
export interface OnecReceipt {
  readonly id: string;
  readonly number: string;
  readonly receivedOn: string;
  readonly amount: string;
  readonly currency: string;
  readonly counterparty: string;
  readonly contractTitle: string;
  readonly hasContract: boolean;
  readonly purpose: string;
  readonly projectId: string | null;
  readonly assignedByContract: boolean;
}
export interface OnecReceiptPage {
  readonly items: readonly OnecReceipt[];
  readonly total: number;
}
export interface OnecReceiptAssignInput {
  readonly projectId: string | null;
  readonly expectedProjectId: string | null;
  readonly rememberContract?: boolean;
}
