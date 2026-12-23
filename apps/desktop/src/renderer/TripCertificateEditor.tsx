import { useInterfaceMessages } from "./useInterfaceLocale";
import { useEffect, useId, useRef, useState } from "react";
import type { TripCertificateMark, TripCertificateState } from "@yuksalish/contracts";
import {
  Button, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field,
} from "@fluentui/react-components";
import { loadWorkspaceTripCertificate, saveWorkspaceTripCertificate } from "./workspace-api";
import { focusWorkspaceDialog, WorkspaceDialog } from "./WorkspaceDialog";
import { Input } from "./WorkspaceInput";
import { WorkspaceNotice } from "./WorkspaceNotice";

export function TripCertificateEditor({ token, requestId, onClose, onSaved }: {
  readonly token: string;
  readonly requestId: string;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const interfaceMessage = useInterfaceMessages();
  const [draft, setDraft] = useState<TripCertificateState>();
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const inFlight = useRef(false);
  const surface = useRef<HTMLDivElement>(null);
  const form = useId();

  useEffect(() => {
    const controller = new AbortController();
    void loadWorkspaceTripCertificate(token, requestId, controller.signal).then(
      value => { if (!controller.signal.aborted) setDraft(value); },
      (value: unknown) => {
        if (!controller.signal.aborted) {
          setError(value instanceof Error ? value.message : "Не удалось открыть удостоверение");
        }
      },
    );
    return () => controller.abort();
  }, [token, requestId, attempt]);

  const change = (index: number, field: keyof TripCertificateMark, value: string | null) => {
    setDraft(current => current && { ...current,
      marks: current.marks.map((mark, i) => i === index ? { ...mark, [field]: value } : mark),
    });
    setDirty(true);
  };
  const close = () => {
    if (inFlight.current) return;
    if (dirty) setDiscard(true); else onClose();
  };
  const submit = async () => {
    if (!draft || inFlight.current || !dirty) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await saveWorkspaceTripCertificate(token, requestId, draft);
      onSaved();
    } catch (value) {
      setError(value instanceof Error ? value.message : "Не удалось сохранить отметки");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return <WorkspaceDialog open onAfterOpen={() => focusWorkspaceDialog(surface.current)}
    onOpenChange={(_, data) => { if (!data.open) close(); }}>
    <DialogSurface className="trip-certificate-dialog" ref={surface}>
      <DialogBody>
        <DialogTitle>Отметки на обороте удостоверения</DialogTitle>
        <DialogContent>
          <p>Заполните фактические места и даты. Для печати можно оставить поля пустыми.</p>
          {error ? <WorkspaceNotice role="alert" tone="error" actions={!draft
            ? <Button onClick={() => { setError(""); setAttempt(value => value + 1); }}>Повторить</Button>
            : undefined}>{error}</WorkspaceNotice> : null}
          {!draft && !error ? <p role="status">Загружаем отметки…</p> : null}
          {draft ? <form className="trip-certificate-form" id={form}
            onSubmit={event => { event.preventDefault(); void submit(); }}>
            {draft.marks.map((mark, index) => <fieldset key={index} disabled={busy}>
              <legend>{interfaceMessage("Отметка {0}", [index + 1])}</legend>
              <Field label="Место выбытия"><Input value={mark.departurePlace} maxLength={100}
                onChange={(_, data) => change(index, "departurePlace", data.value)} /></Field>
              <Field label="Дата выбытия"><Input type="date" value={mark.departureDate ?? ""}
                onChange={(_, data) => change(index, "departureDate", data.value || null)} /></Field>
              <Field label="Место прибытия"><Input value={mark.arrivalPlace} maxLength={100}
                onChange={(_, data) => change(index, "arrivalPlace", data.value)} /></Field>
              <Field label="Дата прибытия"><Input type="date" value={mark.arrivalDate ?? ""}
                onChange={(_, data) => change(index, "arrivalDate", data.value || null)} /></Field>
            </fieldset>)}
          </form> : null}
          {discard ? <WorkspaceNotice tone="warning">Отметки ещё не сохранены.</WorkspaceNotice> : null}
        </DialogContent>
        <DialogActions>{discard ? <>
          <Button onClick={() => setDiscard(false)}>Продолжить редактирование</Button>
          <Button onClick={onClose}>Закрыть без сохранения</Button>
        </> : <>
          <Button disabled={busy} onClick={close}>Закрыть</Button>
          <Button form={form} type="submit" appearance="primary" disabled={!dirty || busy}>
            {busy ? "Сохраняем…" : "Сохранить отметки"}
          </Button>
        </>}</DialogActions>
      </DialogBody>
    </DialogSurface>
  </WorkspaceDialog>;
}
