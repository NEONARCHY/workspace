import type { EffectiveModuleAccess } from "@yuksalish/contracts";

const mobileAiSections = ["ai_referent", "ai_hisobot", "ai_monthly_reports"] as const;
const moduleParam = "mobileModule";

export function isEmbeddedMobileAiModule(search: URLSearchParams) {
  const modules = search.getAll(moduleParam);
  return search.get("mobileEmbedded") === "1" && modules.length === 1
    && mobileAiSections.some(section => section === modules[0]);
}

export function consumeMobileAiModule(moduleAccess: readonly EffectiveModuleAccess[]) {
  const url = new URL(window.location.href);
  const values = url.searchParams.getAll(moduleParam);
  if (!values.length) return undefined;

  if (!isEmbeddedMobileAiModule(url.searchParams)) {
    url.searchParams.delete(moduleParam);
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }
  if (values.length !== 1) return undefined;

  const section = mobileAiSections.find(key => key === values[0]);
  if (!section || !moduleAccess.some(item => item.moduleKey === section && item.permissions.view === true)) {
    return undefined;
  }
  return section;
}
