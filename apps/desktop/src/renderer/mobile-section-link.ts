import type { EffectiveModuleAccess } from "@yuksalish/contracts";
import { moduleKeys } from "@yuksalish/contracts";

const mobileAiSections = ["ai_referent", "ai_hisobot", "ai_monthly_reports"] as const;
const embeddedSections = [...moduleKeys, "notifications", "settings", "support"] as const;
const moduleParam = "mobileModule";
const mobileRecordSections = ["tasks", "payment_requests", "messenger", "project_hub", "grants", "feed", "ai_referent"] as const;
const entityPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function embeddedMobileSection(search: URLSearchParams) {
  const modules = search.getAll(moduleParam);
  if (search.get("mobileEmbedded") !== "1" || modules.length !== 1) return undefined;
  return embeddedSections.find(section => section === modules[0]);
}

export function consumeMobileWorkspaceSection(moduleAccess: readonly EffectiveModuleAccess[]) {
  const url = new URL(window.location.href);
  const values = url.searchParams.getAll(moduleParam);
  if (!values.length) return undefined;

  const embedded = embeddedMobileSection(url.searchParams);
  if (!embedded) {
    url.searchParams.delete(moduleParam);
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }
  if (values.length !== 1) return undefined;

  const section = embedded ?? mobileAiSections.find(key => key === values[0]);
  if (section === "settings" || section === "notifications" || section === "support") return section;
  return section && moduleAccess.some(item => item.moduleKey === section && item.permissions.view === true)
    ? section : undefined;
}

export function embeddedMobileRecord(search: URLSearchParams) {
  const embeddedSection = embeddedMobileSection(search);
  const section = mobileRecordSections.find(key => key === embeddedSection);
  const [entityId, ...otherValues] = search.getAll("mobileEntity");
  if (!section || !entityId || otherValues.length || !entityPattern.test(entityId)) return undefined;
  const [attachmentId, ...otherAttachments] = search.getAll("mobileAttachment");
  const record = { section, entityId: entityId.toLowerCase() };
  if (section === "ai_referent" && attachmentId && !otherAttachments.length && entityPattern.test(attachmentId)) {
    return { ...record, attachmentId: attachmentId.toLowerCase() };
  }
  return record;
}
