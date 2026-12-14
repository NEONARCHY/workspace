import { useRef, useState, type FormEvent } from "react";
import { Button, Field, Input } from "@fluentui/react-components";
import { CompanyLogo } from "./CompanyLogo";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { deleteOrganizationLogo, updateOrganizationBranding, uploadOrganizationLogo } from "./workspace-api";
import { reloadWorkspaceRuntime } from "./workspace-runtime-api";
import { useWorkspaceRuntime } from "./workspace-runtime-provider";
import { isSaasBuild, runtimeReadOnly } from "./workspace-runtime";

export function OrganizationBrandingSettings({ token, isAdmin }: { readonly token: string; readonly isAdmin: boolean }) {
  const state = useWorkspaceRuntime();
  const companyName = state.runtime?.branding.companyName ?? "";
  const [draft, setDraft] = useState<{ readonly source: string; readonly value: string }>();
  const name = draft?.source === companyName ? draft.value : companyName;
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ readonly error: boolean; readonly text: string }>();
  const fileInput = useRef<HTMLInputElement>(null);
  if (!isSaasBuild() || !state.runtime || !isAdmin) return null;
  const disabled = busy || runtimeReadOnly(state);
  const run = async (operation: () => Promise<unknown>) => {
    if (disabled) return;
    setBusy(true); setFeedback(undefined);
    try { await operation(); await reloadWorkspaceRuntime(); setFeedback({ error: false, text: "Оформление компании сохранено." }); }
    catch (error) { setFeedback({ error: true, text: error instanceof Error ? error.message : "Не удалось сохранить оформление компании." }); }
    finally { setBusy(false); }
  };
  const save = (event: FormEvent) => { event.preventDefault(); if (name.trim()) void run(() => updateOrganizationBranding(token, name.trim())); };
  return <section className="account-section organization-branding-settings" aria-labelledby="organization-branding-title">
    <h3 id="organization-branding-title">Оформление компании</h3>
    <p>Название и логотип отображаются сотрудникам на сайте и в приложении.</p>
    <div className="organization-branding-preview"><CompanyLogo tone="color" /></div>
    <form onSubmit={save}>
      <Field label="Название компании"><Input value={name} maxLength={160} required disabled={disabled} onChange={(_, data) => setDraft({ source: companyName, value: data.value })} /></Field>
      <Button type="submit" appearance="primary" disabled={disabled || !name.trim() || name.trim() === state.runtime.branding.companyName}>{busy ? "Сохраняем…" : "Сохранить название"}</Button>
    </form>
    <div className="organization-branding-actions">
      <input ref={fileInput} type="file" accept="image/png,image/jpeg" hidden aria-label="Файл логотипа компании" onChange={(event) => {
        const file = event.currentTarget.files?.[0]; event.currentTarget.value = "";
        if (file && (file.size > 2 * 1024 * 1024 || !["image/png", "image/jpeg"].includes(file.type))) {
          setFeedback({ error: true, text: "Выберите логотип PNG или JPG размером до 2 МБ." }); return;
        }
        if (file) void run(() => uploadOrganizationLogo(token, file));
      }} />
      <Button disabled={disabled} onClick={() => fileInput.current?.click()}>Загрузить логотип</Button>
      {state.runtime.branding.logoUrl && <Button disabled={disabled} onClick={() => void run(() => deleteOrganizationLogo(token))}>Удалить логотип</Button>}
    </div>
    {runtimeReadOnly(state) && <WorkspaceNotice tone="info">Изменение оформления доступно после продления подписки.</WorkspaceNotice>}
    {feedback && <WorkspaceNotice tone={feedback.error ? "error" : "success"}>{feedback.text}</WorkspaceNotice>}
  </section>;
}
