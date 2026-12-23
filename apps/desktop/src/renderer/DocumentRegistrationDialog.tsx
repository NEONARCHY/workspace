import { useInterfaceMessages } from "./useInterfaceLocale";
import { useId, useRef, useState, type FormEvent } from "react";
import { Button, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field } from "@fluentui/react-components";
import { Attach20Regular } from "@fluentui/react-icons";
import type { DocumentRegistryDirection, IncomingDocumentDetail } from "@yuksalish/contracts";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { Input } from "./WorkspaceInput";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { registerDocument } from "./workspace-api";

const MAX_FILES = 10;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024;

export function DocumentRegistrationDialog({ token, direction, canRegister, onClose, onRegistered }: {
  readonly token: string;
  readonly direction: DocumentRegistryDirection;
  readonly canRegister: boolean;
  readonly onClose: () => void;
  readonly onRegistered: (detail: IncomingDocumentDetail) => void;
}) {
  const interfaceMessage = useInterfaceMessages();
  const formId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const numberInput = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const operationId = useRef<string | null>(null);
  const [files, setFiles] = useState<readonly File[]>([]);
  const [fileError, setFileError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const outgoing = direction === "outgoing";

  const edit = () => {
    operationId.current = null;
    setError("");
  };

  const changeFiles = (next: readonly File[]) => {
    if (next.some(file => file.size === 0)) {
      setFileError("Пустые файлы нельзя прикрепить.");
      return;
    }
    if (next.length > MAX_FILES || next.reduce((total, file) => total + file.size, 0) > MAX_TOTAL_BYTES) {
      setFileError("Можно прикрепить до 10 файлов общим размером до 25 МБ.");
      return;
    }
    setFiles(next);
    setFileError("");
    edit();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canRegister || submitting.current) return;
    const values = new FormData(event.currentTarget);
    const number = String(values.get("number") ?? "").trim();
    const subject = String(values.get("subject") ?? "").trim();
    const counterparty = String(values.get("counterparty") ?? "").trim();
    const registrationDate = String(values.get("registrationDate") ?? "");
    if (!number || !subject || !counterparty || !registrationDate) {
      setError("Заполните номер, тему, дату и название организации.");
      return;
    }

    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      operationId.current ??= crypto.randomUUID();
      onRegistered(await registerDocument(token, {
        operationId: operationId.current, direction, number, subject, counterparty, registrationDate,
      }, files));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось зарегистрировать письмо.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  return <WorkspaceDialog open onAfterOpen={() => numberInput.current?.focus()}
    onOpenChange={(_, data) => { if (!data.open && !submitting.current) onClose(); }}>
    <DialogSurface className="incoming-registration-dialog">
      <DialogBody>
        <DialogTitle>{outgoing ? "Зарегистрировать исходящее" : "Зарегистрировать входящее"}</DialogTitle>
        <DialogContent className="incoming-registration-content">
          <form id={formId} className="incoming-registration-form" onSubmit={event => void submit(event)}>
            <div className="incoming-registration-fields">
              <Field label={outgoing ? "Исходящий номер" : "Входящий номер"} required>
                <Input name="number" maxLength={80} required disabled={busy} ref={numberInput} onChange={edit} />
              </Field>
              <Field label="Дата регистрации" required>
                <Input type="date" name="registrationDate" required disabled={busy} onChange={edit} />
              </Field>
            </div>
            <Field label="Тема письма" required>
              <Input name="subject" maxLength={500} required disabled={busy} onChange={edit} />
            </Field>
            <Field label={outgoing ? "Организация-получатель" : "Организация-отправитель"} required>
              <Input name="counterparty" maxLength={300} required disabled={busy} onChange={edit} />
            </Field>
            <div className="incoming-registration-files">
              <div className="incoming-registration-upload">
                <Button type="button" icon={<Attach20Regular />} disabled={busy || files.length >= MAX_FILES}
                  onClick={() => fileInput.current?.click()}>Добавить файлы</Button>
                <span>До 10 файлов, до 25 МБ суммарно</span>
              </div>
              <input type="file" multiple hidden ref={fileInput} disabled={busy} onChange={event => {
                const added = Array.from(event.currentTarget.files ?? []);
                if (added.length) changeFiles([...files, ...added]);
                event.currentTarget.value = "";
              }} />
              {fileError ? <WorkspaceNotice tone="error">{fileError}</WorkspaceNotice> : null}
              {files.length ? <ul aria-label="Прикреплённые файлы">{files.map((file, index) => (
                <li key={index}>
                  <span translate="no">{file.name}</span>
                  <Button type="button" appearance="subtle" size="small" disabled={busy} aria-label={interfaceMessage("Убрать файл {0}", [file.name])}
                    onClick={() => changeFiles(files.filter((_, position) => position !== index))}>Убрать</Button>
                </li>
              ))}</ul> : null}
            </div>
            {error ? <WorkspaceNotice tone="error">{error}</WorkspaceNotice> : null}
            {!canRegister && !error ? <WorkspaceNotice tone="warning">Регистрация сейчас недоступна.</WorkspaceNotice> : null}
          </form>
        </DialogContent>
        <DialogActions>
          <Button type="button" disabled={busy} onClick={onClose}>Отмена</Button>
          <Button appearance="primary" form={formId} type="submit" disabled={busy || !canRegister}>
            {busy ? "Сохраняем…" : "Зарегистрировать"}
          </Button>
        </DialogActions>
      </DialogBody>
    </DialogSurface>
  </WorkspaceDialog>;
}
