import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, Textarea } from "@fluentui/react-components";
import type { GrantDetail, GrantRegistry, GrantRegistryWrite } from "@yuksalish/contracts";
import { Input } from "./WorkspaceInput";
import { WorkspaceSelect } from "./WorkspaceSelect";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { WorkspaceDateTimePicker } from "./WorkspaceDateTimePicker";
import { formatRussianDateTime } from "./date-time-format";
import { registryBudgets, registryLabels, registryStage, registryStages } from "./grant-registry";
import "./grant-overview.css";

const emptyRegistry: GrantRegistry = { stage: null, donor: "", country: "", budgetAmount: null, budgetCurrency: "USD", submissionDueAt: null };
function localDate(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}T${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}
export function GrantRegistryPanel({ detail, busy, onPerform }: {
  readonly detail: GrantDetail;
  readonly busy: boolean;
  readonly onPerform: (fields?: GrantRegistryWrite) => Promise<GrantDetail>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<GrantRegistry>(emptyRegistry);
  const [reason, setReason] = useState("");
  const [revision, setRevision] = useState(detail.revision);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [needsRead, setNeedsRead] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (editing) form.current?.querySelector<HTMLElement>("button, input")?.focus();
    else if (restoreFocus.current) { editButton.current?.focus(); restoreFocus.current = false; }
  }, [editing]);
  const stale = revision !== detail.revision || needsRead;
  const canEdit = detail.allowedActions.includes("update_registry");
  const open = () => {
    restoreFocus.current = true;
    setDraft({...detail.registry ?? emptyRegistry, submissionDueAt: localDate(detail.registry?.submissionDueAt ?? null)});
    setReason(""); setError(""); setNotice(""); setRevision(detail.revision); setNeedsRead(false); setEditing(true);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || stale || !canEdit) return;
    if (draft.budgetAmount !== null && !/^(0|[1-9][0-9]{0,14})(\.[0-9]{1,2})?$/.test(draft.budgetAmount)) {
      setError("Введите бюджет от 0, не более 15 цифр и двух знаков после точки."); return;
    }
    if (!/^[A-Z]{3}$/.test(draft.budgetCurrency) || reason.trim().length < 3) {
      setError("Укажите валюту из трёх латинских букв и причину от трёх символов."); return;
    }
    if (draft.submissionDueAt && !Number.isFinite(Date.parse(draft.submissionDueAt))) { setError("Проверьте срок подачи."); return; }
    try {
      await onPerform({...draft, submissionDueAt: draft.submissionDueAt ? new Date(draft.submissionDueAt).toISOString() : null, expectedRevision: revision, reason: reason.trim()});
      setEditing(false); setError("");
    } catch (error) { setError(error instanceof Error ? error.message : "Не удалось сохранить реестр."); setNeedsRead(true); }
  };
  return <section className="grant-registry-panel" aria-label="Данные грантового реестра">
    <div><h3>Грант и донор</h3><p className="grant-overview-note">Фактический этап у донора; внутренний маршрут согласования ведётся отдельно.</p></div>
    <dl className="grant-registry-facts"><div><dt>Этап</dt><dd>{registryLabels[registryStage(detail)]}</dd></div>
      <div><dt>Донор / страна</dt><dd>{[detail.registry?.donor, detail.registry?.country].filter(Boolean).join(" · ") || "Не указаны"}</dd></div>
      <div><dt>Общий бюджет проекта</dt><dd>{registryBudgets([detail])}</dd></div>
      <div><dt>Срок подачи донору</dt><dd>{detail.registry?.submissionDueAt ? formatRussianDateTime(new Date(detail.registry.submissionDueAt), {dateStyle: "medium", timeStyle: "short"}) : "Не указан"}</dd></div></dl>
      {!editing ? (canEdit && <Button ref={editButton} disabled={busy} onClick={open}>Изменить данные реестра</Button>)
      : <form ref={form} className="grant-registry-form" onSubmit={event => { void submit(event); }} noValidate aria-busy={busy}>
        <div className="grant-registry-fields">
          <label><span>Этап у донора</span><WorkspaceSelect aria-label="Этап у донора" value={draft.stage ?? ""} disabled={busy} onChange={event => { const stage = registryStages.find(key => key === event.target.value) ?? null; setDraft({...draft, stage}); }}>
            <option value="">Не уточнён</option>{registryStages.map(key => <option key={key} value={key}>{registryLabels[key]}</option>)}
          </WorkspaceSelect></label>
          <label><span>Донор</span><Input aria-label="Донор" maxLength={240} value={draft.donor} disabled={busy} onChange={event => setDraft({...draft, donor: event.target.value})} /></label>
          <label><span>Страна</span><Input aria-label="Страна" maxLength={120} value={draft.country} disabled={busy} onChange={event => setDraft({...draft, country: event.target.value})} /></label>
          <label><span>Общий бюджет проекта</span><Input aria-label="Общий бюджет проекта" inputMode="decimal" maxLength={18} placeholder="Например, 25000.50" value={draft.budgetAmount ?? ""} disabled={busy} onChange={event => setDraft({...draft, budgetAmount: event.target.value.replace(",", ".") || null})} /></label>
          <label><span>Валюта бюджета</span><Input aria-label="Валюта бюджета" maxLength={3} value={draft.budgetCurrency} disabled={busy} onChange={event => setDraft({...draft, budgetCurrency: event.target.value.toUpperCase()})} /></label>
          <label><span>Срок подачи донору</span><WorkspaceDateTimePicker ariaLabel="Срок подачи донору" disabled={busy} value={draft.submissionDueAt ?? ""} onChange={value => setDraft({...draft, submissionDueAt: value || null})} />
            <Button type="button" appearance="subtle" disabled={busy || !draft.submissionDueAt} onClick={() => setDraft({...draft, submissionDueAt: null})}>Убрать срок подачи</Button></label>
          <label className="grant-registry-wide"><span>Основание изменения *</span><Textarea aria-label="Основание изменения реестра" maxLength={2000} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} placeholder="Например, заявка отправлена донору, получено письмо о решении" /></label>
        </div>
        {error && <WorkspaceNotice tone="error" role="alert">{error}</WorkspaceNotice>}
        {notice && <WorkspaceNotice tone="info" role="status">{notice}</WorkspaceNotice>}
        {stale && <WorkspaceNotice tone="warning" actions={<Button type="button" disabled={busy} onClick={() => {
          void onPerform().then(saved => { setRevision(saved.revision); setNeedsRead(false); setError(""); setNotice("Состояние обновлено. Проверьте введённые данные перед сохранением."); })
            .catch((error: unknown) => setError(error instanceof Error ? error.message : "Не удалось обновить состояние."));
        }}>Сверить состояние</Button>}>Перед сохранением нужно перечитать заявку. Ваш ввод сохранён.</WorkspaceNotice>}
        <div className="grant-registry-actions"><Button type="submit" appearance="primary" disabled={busy || stale || !canEdit || reason.trim().length < 3}>Сохранить данные реестра</Button><Button type="button" disabled={busy} onClick={() => setEditing(false)}>Отмена</Button></div>
      </form>}
  </section>;
}
