import { formatInterfaceMessage } from "@yuksalish/i18n";
import { useInterfaceMessages } from "./useInterfaceLocale";
import { useId, useState } from "react";
import { Button, Textarea } from "@fluentui/react-components";
import { Add20Regular, Building20Regular, Dismiss20Regular } from "@fluentui/react-icons";
import type {
  AIReferentAction,
  AIReferentMailingRecipient,
  AIReferentMailingRecipientInput,
  AIReferentRecipient,
  AIReferentRoute,
} from "@yuksalish/contracts";
import { AIReferentRecipientPicker } from "./AIReferentRecipientPicker";
import { Input } from "./WorkspaceInput";
import { WorkspaceNotice } from "./WorkspaceNotice";

const emailPattern = /^[A-Za-z0-9_][A-Za-z0-9._%+-]*@[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}$/;
export const maximumMailingRecipients = 50;

export function emailRoute(address: string): AIReferentRoute {
  return address.toLowerCase().endsWith("@exat.uz") ? "exat" : "webmail";
}

export function parseMailingAddresses(value: string) {
  const parts = value.split(/[\s,;]+/).filter(Boolean);
  const unique = [...new Map(parts.map((part) => [part.toLowerCase(), part])).values()];
  return { addresses: unique, invalid: parts.find((part) => part.length > 300 || !emailPattern.test(part)) };
}

function channelName(route: AIReferentRoute) {
  return route === "exat" ? "E-XAT" : "Webmail";
}

export type MailingDraftRecipient = AIReferentMailingRecipientInput & { readonly route: AIReferentRoute };
export interface RecipientEntry {
  readonly addresses: string;
  readonly organization: string;
}
export const emptyRecipientEntry: RecipientEntry = { addresses: "", organization: "" };

export function readRecipientEntry(entry: RecipientEntry) {
  const { addresses, invalid } = parseMailingAddresses(entry.addresses);
  if (invalid) return { error: formatInterfaceMessage("Проверьте адрес {0}.", [invalid]) };
  if (entry.addresses.trim() && !addresses.length) return { error: "Введите email получателя." };
  return { recipients: addresses.map((address): MailingDraftRecipient => ({
    address, organization: entry.organization.trim() || address, route: emailRoute(address),
  })) };
}

export function appendRecipients(
  current: readonly MailingDraftRecipient[], additions: readonly MailingDraftRecipient[], limit: number,
): readonly MailingDraftRecipient[] | undefined {
  const merged = new Map(current.map((recipient) => [recipient.address.trim().toLowerCase(), recipient]));
  for (const recipient of additions) {
    const key = recipient.address.trim().toLowerCase();
    if (!merged.has(key)) merged.set(key, recipient);
  }
  return merged.size <= limit ? [...merged.values()] : undefined;
}

interface EditorProps {
  readonly token: string;
  readonly recipients: readonly MailingDraftRecipient[];
  readonly entry: RecipientEntry;
  readonly onEntryChange: (entry: RecipientEntry) => void;
  readonly onChange: (recipients: readonly MailingDraftRecipient[]) => void;
  readonly maxRecipients: number;
  readonly limitError: string;
  readonly disabled: boolean;
  readonly onSaveToDirectory?: (recipient: MailingDraftRecipient) => Promise<AIReferentRecipient>;
}

export function AIReferentRecipientEditor({
  token, recipients, entry, onEntryChange, onChange, maxRecipients, limitError, disabled, onSaveToDirectory,
}: EditorProps) {
  const interfaceMessage = useInterfaceMessages();
  const [showDirectory, setShowDirectory] = useState(false);
  const [showOrganization, setShowOrganization] = useState(Boolean(entry.organization));
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const directoryId = useId();
  const organizationId = useId();
  const instructionsId = useId();
  const addedAddresses = new Set(recipients.map(({ address }) => address.trim().toLowerCase()));
  const entryForDirectory = showOrganization && onSaveToDirectory
    ? readRecipientEntry(entry).recipients
    : undefined;
  const directoryCandidate = entryForDirectory?.length === 1 && entry.organization.trim().length >= 2
    ? entryForDirectory[0]
    : undefined;

  function add(items: readonly MailingDraftRecipient[]) {
    const updated = appendRecipients(recipients, items, maxRecipients);
    if (!updated) { setError(limitError); return false; }
    setError("");
    if (updated.length === recipients.length) {
      setNotice("Эти адреса уже в списке.");
    } else {
      setNotice("");
      onChange(updated);
    }
    return true;
  }

  function changeEntry(value: RecipientEntry) {
    setError("");
    setNotice("");
    onEntryChange(value);
  }

  function addEntry() {
    const parsed = readRecipientEntry(entry);
    if (parsed.error) { setError(parsed.error); return; }
    if (parsed.recipients && add(parsed.recipients)) onEntryChange(emptyRecipientEntry);
  }

  async function saveToDirectory(recipient: MailingDraftRecipient) {
    if (!onSaveToDirectory) return;
    if (!appendRecipients(recipients, [recipient], maxRecipients)) { setError(limitError); return; }
    setError("");
    setNotice("");
    try {
      const saved = await onSaveToDirectory(recipient);
      const updated = appendRecipients(recipients, [{ ...recipient, directoryId: saved.id }], maxRecipients);
      if (updated) onChange(updated);
      onEntryChange(emptyRecipientEntry);
      setNotice("Адрес сохранён в общем справочнике.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось сохранить адрес в справочнике.");
    }
  }

  return <section className="ai-referent-recipient-editor" aria-label="Получатели письма">
    <div className="ai-referent-recipients-heading">
      <strong>Получатели</strong>
      <small aria-live="polite">{interfaceMessage("В списке: {0} из {1}", [recipients.length, maxRecipients])}</small>
    </div>
    {recipients.length ? <ul className="ai-referent-recipients-list" aria-label="Выбранные получатели">
      {recipients.map((recipient) => <li key={recipient.address.trim().toLowerCase()}>
        <span className="ai-referent-recipient-identity">
          {recipient.organization && recipient.organization !== recipient.address
            ? <strong>{recipient.organization}</strong>
            : null}
          <span>{recipient.address}</span>
        </span>
        <span className="ai-referent-recipient-route" data-route={recipient.route}>{channelName(recipient.route)}</span>
        <Button type="button" appearance="subtle" icon={<Dismiss20Regular />} disabled={disabled}
          aria-label={interfaceMessage("Убрать {0}", [recipient.address])}
          onClick={() => {
            onChange(recipients.filter((item) => item !== recipient));
            setNotice("");
            setError("");
          }} />
      </li>)}
    </ul> : null}
    <div className="ai-referent-recipient-entry">
      <label>Ввести email
        <Textarea value={entry.addresses} disabled={disabled} rows={2}
          aria-describedby={instructionsId} placeholder="name@example.org"
          onChange={(_, data) => changeEntry({ ...entry, addresses: data.value })}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && entry.addresses.trim()) {
              event.preventDefault();
              addEntry();
            }
          }} />
      </label>
      <small id={instructionsId}>Несколько адресов можно вставить через запятую, точку с запятой или с новой строки.</small>
      {showOrganization ? <div id={organizationId}>
        <label>Организация
          <Input value={entry.organization} disabled={disabled} maxLength={300}
            onChange={(_, data) => changeEntry({ ...entry, organization: data.value })} />
        </label>
      </div> : null}
      <div className="ai-referent-recipient-actions">
        <Button type="button" appearance="secondary" icon={<Add20Regular />} disabled={disabled || !entry.addresses.trim()}
          onClick={addEntry}>Добавить</Button>
        <Button type="button" appearance="subtle" icon={<Building20Regular />} disabled={disabled}
          aria-expanded={showDirectory} aria-controls={directoryId}
          onClick={() => setShowDirectory((shown) => !shown)}>{showDirectory ? "Скрыть справочник" : "Из справочника"}</Button>
        {!showOrganization ? <Button type="button" appearance="subtle" disabled={disabled}
          aria-expanded={showOrganization} aria-controls={organizationId}
          onClick={() => setShowOrganization(true)}>Указать организацию</Button> : null}
        {directoryCandidate && !addedAddresses.has(directoryCandidate.address.toLowerCase())
          ? <Button type="button" appearance="subtle" disabled={disabled}
            onClick={() => void saveToDirectory(directoryCandidate)}>Добавить в письмо и справочник</Button>
          : null}
      </div>
    </div>
    {error ? <WorkspaceNotice tone="error" role="alert">{error}</WorkspaceNotice> : null}
    {notice ? <small className="ai-referent-recipient-notice" role="status">{notice}</small> : null}
    {showDirectory ? <div id={directoryId}>
      <AIReferentRecipientPicker token={token} addedAddresses={addedAddresses} disabled={disabled}
        onAdd={(recipient, address) => {
          add([{
            address, organization: recipient.addressBookOrganization || recipient.name,
            directoryId: recipient.id, route: emailPattern.test(address) ? emailRoute(address) : recipient.route,
          }]);
        }} />
    </div> : null}
  </section>;
}

type RecipientAction = Extract<AIReferentAction, "retry_recipient" | "confirm_recipient_sent" | "confirm_recipient_not_sent">;
const resultLabels: Readonly<Record<AIReferentMailingRecipient["status"], string>> = {
  draft: "Ожидает согласования",
  queued: "В очереди",
  sending: "Отправляется",
  sent: "Отправка подтверждена",
  failed: "Ошибка отправки",
  unknown: "Результат неизвестен",
  stopped: "Остановлено",
};

const recipientActionLabels: Readonly<Record<RecipientAction, string>> = {
  retry_recipient: "Повторить отправку",
  confirm_recipient_sent: "Отправка подтверждена",
  confirm_recipient_not_sent: "Письмо не отправлено",
};

export function isMailingRecipientAction(action: AIReferentAction): action is RecipientAction {
  return action === "retry_recipient" || action === "confirm_recipient_sent" || action === "confirm_recipient_not_sent";
}

interface ResultsProps {
  readonly recipients: readonly AIReferentMailingRecipient[];
  readonly actions: readonly AIReferentAction[];
  readonly disabled: boolean;
  readonly onAction: (action: RecipientAction, recipientId: string, comment: string) => Promise<boolean>;
}

export function AIReferentMailingResults({ recipients, actions, disabled, onAction }: ResultsProps) {
  const interfaceMessage = useInterfaceMessages();
  const [decision, setDecision] = useState<{ recipient: AIReferentMailingRecipient; action: RecipientAction }>();
  const [comment, setComment] = useState("");
  const sent = recipients.filter((recipient) => recipient.status === "sent").length;

  return <section className="ai-referent-detail-card ai-referent-mailing-results" aria-label="Получатели рассылки">
    <h3>{interfaceMessage("Получатели · {0}", [recipients.length])}</h3>
    <p>{interfaceMessage("Отправка подтверждена для {0} из {1}. Отправитель — организационный ящик референта.", [sent, recipients.length])}</p>
    <div className="ai-referent-mailing-table" role="region" aria-label="Результаты отправки" tabIndex={0}>
      <table>
        <thead><tr><th scope="col">Адресат</th><th scope="col">Канал</th><th scope="col">Результат</th></tr></thead>
        <tbody>{recipients.map((recipient) => {
          const rowActions = actions.filter(isMailingRecipientAction).filter((action) =>
            action === "retry_recipient" ? recipient.status === "failed" : recipient.status === "unknown");
          return <tr key={recipient.id}>
            <td>{recipient.organization === recipient.address ? null : <strong>{recipient.organization}</strong>}
              {recipient.address}
            </td>
            <td>{channelName(recipient.route)}</td>
            <td><strong>{recipient.status === "sent" && recipient.route === "webmail"
              ? "Принято почтовым сервисом" : resultLabels[recipient.status]}</strong>
              {recipient.detail ? <small>{recipient.detail}</small> : null}
              {recipient.attempts ? <small>{interfaceMessage("Попыток · {0}", [recipient.attempts])}</small> : null}
              {rowActions.map((action) => <Button key={action} size="small" disabled={disabled}
                aria-label={`${recipientActionLabels[action]} · ${recipient.address}`}
                onClick={() => { setComment(""); setDecision({ recipient, action }); }}>
                {recipientActionLabels[action]}
              </Button>)}
            </td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    {decision ? <div className="ai-referent-mailing-decision">
      <strong>{recipientActionLabels[decision.action]} · {decision.recipient.address}</strong>
      <label>{decision.action === "retry_recipient" ? "Основание для повторной отправки" : "Результат сверки с внешним журналом"}
        <Textarea value={comment} disabled={disabled} onChange={(_event, data) => setComment(data.value)} />
      </label>
      <Button disabled={disabled || comment.trim().length < 12} appearance="primary" onClick={() => {
        void onAction(decision.action, decision.recipient.id, comment).then((saved) => {
          if (saved) setDecision(undefined);
        });
      }}>Подтвердить</Button>
      <Button disabled={disabled} onClick={() => setDecision(undefined)}>Отмена</Button>
    </div> : null}
  </section>;
}
