import type { GrantRegistryStage, GrantSummary } from "@yuksalish/contracts";

export const registryStages: readonly GrantRegistryStage[] = ["ongoing", "submitted", "planned", "rejected"];
export const registryLabels: Readonly<Record<GrantRegistryStage | "unclassified", string>> = {
  ongoing: "Продолжающиеся", submitted: "Поданы", planned: "Планируются", rejected: "Не прошли",
  unclassified: "Этап не уточнён",
};
export function registryStage(grant: Pick<GrantSummary, "registry">): GrantRegistryStage | "unclassified" {
  return grant.registry?.stage ?? "unclassified";
}
export function budgetMinorUnits(value: string): bigint {
  const [whole = "0", fraction = ""] = value.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}
export function formatRegistryBudget(amount: bigint, currency: string): string {
  const fraction = (amount % 100n).toString().padStart(2, "0");
  return `${new Intl.NumberFormat("ru-RU").format(amount / 100n)}${fraction === "00" ? "" : `,${fraction}`} ${currency}`;
}
export function registryBudgets(grants: readonly Pick<GrantSummary, "registry">[]): string {
  const totals = new Map<string, bigint>();
  for (const grant of grants) {
    const registry = grant.registry;
    if (registry?.budgetAmount != null) totals.set(registry.budgetCurrency,
      (totals.get(registry.budgetCurrency) ?? 0n) + budgetMinorUnits(registry.budgetAmount));
  }
  return [...totals].sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, amount]) => formatRegistryBudget(amount, currency)).join(" · ") || "Бюджет не указан";
}
