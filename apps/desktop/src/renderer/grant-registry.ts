import type { GrantRegistryStage, GrantSummary } from "@yuksalish/contracts";

export const registryStages: readonly GrantRegistryStage[] = ["ongoing", "submitted", "planned", "rejected"];
export const registryLabels: Readonly<Record<GrantRegistryStage | "unclassified", string>> = {
  ongoing: "Продолжающиеся", submitted: "Поданы", planned: "Планируются", rejected: "Не прошли",
  unclassified: "Этап не уточнён",
};
export function registryStage(grant: Pick<GrantSummary, "registry">): GrantRegistryStage | "unclassified" {
  return grant.registry?.stage ?? "unclassified";
}
/** Presentation only: an internal completion is still not proof of delivery to a donor. */
export function needsSubmissionConfirmation(grant: Pick<GrantSummary, "registry" | "status">): boolean {
  return grant.status === "completed" && registryStage(grant) === "unclassified";
}
export function grantOverviewStage(grant: Pick<GrantSummary, "registry" | "status">): GrantRegistryStage | "unclassified" {
  return needsSubmissionConfirmation(grant) ? "submitted" : registryStage(grant);
}
export function grantOverviewDeadlines(grants: readonly GrantSummary[]) {
  return grants.flatMap(grant => {
    const stage = grantOverviewStage(grant);
    if (stage !== "planned" && stage !== "unclassified") return [];
    const dates: {grant: GrantSummary; kind: "preparation" | "submission"; due: string; time: number}[] = [];
    if (grant.status !== "completed" && grant.status !== "launch_rejected") {
      dates.push({grant, kind: "preparation", due: grant.dueAt, time: Date.parse(grant.dueAt)});
    }
    if (grant.registry?.submissionDueAt && grant.status !== "launch_rejected") {
      dates.push({grant, kind: "submission", due: grant.registry.submissionDueAt, time: Date.parse(grant.registry.submissionDueAt)});
    }
    return dates.filter(date => Number.isFinite(date.time));
  }).sort((a, b) => a.time - b.time || a.grant.title.localeCompare(b.grant.title, "ru") || a.kind.localeCompare(b.kind));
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
