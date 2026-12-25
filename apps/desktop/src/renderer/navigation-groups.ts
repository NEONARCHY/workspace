import { navigationKeys, type NavigationKey } from "@yuksalish/contracts";

/** The order employees receive from the server until they arrange the menu themselves. */
const serverDefaultOrder: readonly NavigationKey[] = [
  "home", "tasks", "grants", "team_overview", "payment_requests", "ai_referent", "incoming_letters",
  "ai_hisobot", "ai_monthly_reports", "telegram_access", "feed", "projects", "project_hub", "reference",
  "project_funding", "trip_approvals", "leave_approvals", "messenger", "mail", "calendar", "zoom_meetings",
  "absences", "members", "hr", "employees", "survey_analytics", "notifications", "settings",
];

const groups: readonly { readonly label?: string; readonly keys: readonly NavigationKey[] }[] = [
  { keys: ["home", "team_overview", "tasks", "calendar"] },
  { label: "Процессы", keys: ["payment_requests", "project_hub", "projects", "project_funding", "grants",
    "trip_approvals", "leave_approvals", "incoming_letters", "ai_referent", "ai_hisobot", "ai_monthly_reports"] },
  { label: "Общение", keys: ["messenger", "mail", "zoom_meetings", "feed"] },
  { label: "Команда", keys: ["employees", "absences", "members", "hr", "survey_analytics"] },
  { label: "Прочее", keys: ["reference", "telegram_access", "notifications", "settings"] },
];
const groupIndex = new Map<string, number>(groups.flatMap((group, index) => group.keys.map((key) => [key, index] as const)));
groupIndex.set("ai_modules", 1);

/** Group the untouched default order. An order somebody arranged is returned exactly as saved. */
export function arrangeNavigation(order: readonly NavigationKey[]): readonly NavigationKey[] {
  // The contract's order is used before preferences load and by "reset" in the editor.
  const untouched = [serverDefaultOrder, navigationKeys].some((initial) =>
    order.length === initial.length && order.every((key, index) => key === initial[index]));
  return untouched ? groups.flatMap((group) => group.keys) : order;
}

/**
 * Headings by the key of the first item in each group. A personal order that
 * mixes groups gets no headings: repeating them would describe it wrongly.
 */
export function navigationHeadings(keys: readonly string[]): ReadonlyMap<string, string> {
  const headings = new Map<string, string>(), seen = new Set<number>();
  let previous: number | undefined;
  for (const key of keys) {
    const index = groupIndex.get(key);
    if (index === undefined || index === previous) continue;
    if (seen.has(index)) return new Map();
    seen.add(index);
    const label = groups[index]!.label;
    // The first group starts the menu, so it needs no divider above it.
    if (label && previous !== undefined) headings.set(key, label);
    previous = index;
  }
  return headings;
}
