import { expect, it } from "vitest";
import type { GrantRegistry } from "@yuksalish/contracts";
import { budgetMinorUnits, formatRegistryBudget, grantOverviewStage, needsSubmissionConfirmation, registryBudgets, registryStage } from "./grant-registry";

it("adds large exact budgets independently for each currency and distinguishes zero from unknown", () => {
  const budget = (budgetAmount: string | null, budgetCurrency: string): {registry: GrantRegistry} => ({
    registry: {stage: null, donor: "", country: "", budgetAmount, budgetCurrency, submissionDueAt: null},
  });
  const rows = [
    budget("999999999999999.99", "USD"), budget("0.02", "USD"),
    budget("1234.50", "EUR"), budget(null, "USD"),
  ];
  expect(registryBudgets(rows)).toBe("1 234,50 EUR · 1 000 000 000 000 000,01 USD");
  expect(formatRegistryBudget(budgetMinorUnits("0"), "UZS")).toBe("0 UZS");
  expect(registryBudgets([])).toBe("Бюджет не указан");
});

it("does not infer submission, donor approval or refusal from internal status", () => {
  for (const status of ["completed", "in_progress", "launch_rejected"] as const) {
    const grant = {status, registry: null};
    expect(registryStage(grant)).toBe("unclassified");
  }
});
it("provisionally groups completed preparation only when the donor stage is unknown without changing the registry", () => {
  const grant = {status: "completed" as const, registry: null};
  expect(grantOverviewStage(grant)).toBe("submitted");
  expect(grantOverviewStage({status: "completed"})).toBe("submitted");
  expect(needsSubmissionConfirmation(grant)).toBe(true);
  expect(registryStage(grant)).toBe("unclassified");
  for (const stage of ["planned", "submitted", "ongoing", "rejected"] as const) {
    const explicit = {...grant, registry: {stage, donor: "", country: "", budgetAmount: null, budgetCurrency: "USD", submissionDueAt: null}};
    expect(grantOverviewStage(explicit)).toBe(stage);
    expect(needsSubmissionConfirmation(explicit)).toBe(false);
  }
  expect(grantOverviewStage({...grant, status: "in_progress"})).toBe("unclassified");
  expect(grantOverviewStage({...grant, status: "launch_rejected"})).toBe("unclassified");
});
