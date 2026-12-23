import { navigationKeys, type NavigationKey, type PersonalPreferences } from "@yuksalish/contracts";

import { defaultLocale } from "@yuksalish/i18n";

export const defaultPersonalPreferences: PersonalPreferences = {
  pinnedChatIds: [], archivedChatIds: [], navigationOrder: navigationKeys, locale: defaultLocale, revision: 0,
};

export function normalizeNavigation(order: readonly NavigationKey[]): NavigationKey[] {
  const known = [...new Set(order.filter((key) => navigationKeys.includes(key)))];
  const missing = navigationKeys.filter((key) => !known.includes(key));
  if (known.includes("messenger") && missing.includes("mail")) {
    known.splice(known.indexOf("messenger") + 1, 0, "mail");
    missing.splice(missing.indexOf("mail"), 1);
  }
  if (known.includes("tasks") && missing.includes("grants")) {
    known.splice(known.indexOf("tasks") + 1, 0, "grants");
    missing.splice(missing.indexOf("grants"), 1);
  }
  if (missing.includes("home")) {
    known.unshift("home");
    missing.splice(missing.indexOf("home"), 1);
  }
  if (known.includes("ai_referent") && missing.includes("incoming_letters")) {
    known.splice(known.indexOf("ai_referent") + 1, 0, "incoming_letters");
    missing.splice(missing.indexOf("incoming_letters"), 1);
  }
  if (known.includes("projects")) {
    for (const key of (["project_hub", "project_funding"] as const)) {
      const missingIndex = missing.indexOf(key);
      if (missingIndex >= 0) {
        const anchor = key === "project_hub" ? "projects" : "project_hub";
        known.splice(known.indexOf(anchor) + 1, 0, key);
        missing.splice(missingIndex, 1);
      }
    }
  }
  if (known.includes("trip_approvals") && missing.includes("leave_approvals")) {
    known.splice(known.indexOf("trip_approvals") + 1, 0, "leave_approvals");
    missing.splice(missing.indexOf("leave_approvals"), 1);
  }
  return [...known, ...missing];
}

/** Hiding menu entries never changes module permissions or direct object links. */
export function visibleNavigation(order: readonly NavigationKey[], hidden: readonly NavigationKey[] = [], canView: (key: NavigationKey) => boolean = () => true): NavigationKey[] {
  return normalizeNavigation(order).filter((key) => key !== "projects" && !hidden.includes(key) && canView(key));
}

/** Move only known identities. Unknown or same-item drops are no-ops. */
export function moveBefore<T extends string>(order: readonly T[], source: T, target: T): T[] {
  const from = order.indexOf(source), to = order.indexOf(target);
  if (from < 0 || to < 0 || from === to) return [...order];
  const result = [...order];
  result.splice(from, 1);
  result.splice(to, 0, source);
  return result;
}

export function latestPreferences(current: PersonalPreferences, received: PersonalPreferences): PersonalPreferences {
  return received.revision >= current.revision ? received : current;
}
