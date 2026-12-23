import type { ChatMessage } from "@yuksalish/contracts";
import { formatInterfaceMessage, translateText, type Locale } from "@yuksalish/i18n";

const memberLeftEnding = " больше не в группе";
const deadlineRequestStart = "Прошу перенести срок задачи «";
const deadlineReason = "». Причина: ";

export function localizeSystemChatMessage(
  { systemKind, body }: Pick<ChatMessage, "systemKind" | "body">,
  locale: Locale,
  knownReason?: string,
): string {
  if (!systemKind || locale === "ru") return body;
  if (systemKind === "ownership_transferred") return translateText(body, locale);
  if (systemKind === "member_left" && body.endsWith(memberLeftEnding)) {
    return formatInterfaceMessage("{0} больше не в группе", [body.slice(0, -memberLeftEnding.length)], locale);
  }
  if (systemKind === "task_deadline_request" && body.startsWith(deadlineRequestStart)) {
    const rest = body.slice(deadlineRequestStart.length);
    if (knownReason !== undefined && rest.endsWith(deadlineReason + knownReason)) {
      const title = rest.slice(0, -(deadlineReason.length + knownReason.length));
      return formatInterfaceMessage("Прошу перенести срок задачи «{0}». Причина: {1}", [title, knownReason], locale);
    }
    const parts = rest.split(deadlineReason);
    if (parts.length === 2) {
      return formatInterfaceMessage("Прошу перенести срок задачи «{0}». Причина: {1}", parts, locale);
    }
  }
  return body;
}
