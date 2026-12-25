import { AnimatePresence } from "framer-motion";
import { useInterfaceMessages } from "./useInterfaceLocale";
import { useEffect, useId, useRef, useState } from "react";
import type {
  TalentCandidateDetail, TalentCandidateFields, TalentCandidatePage, TalentCandidateStatus,
} from "@yuksalish/contracts";
import {
  Badge, Button, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field,
  Select, Textarea,
} from "@fluentui/react-components";
import {
  Add20Regular, ArrowDownload20Regular, ChevronLeft20Regular, ChevronRight20Regular,
  DocumentArrowUp24Regular,
} from "@fluentui/react-icons";
import { saveReferentBlob } from "./AIReferentFiles";
import { russianDateTimeFormatter } from "./date-time-format";
import { focusWorkspaceDialog, WorkspaceDialog } from "./WorkspaceDialog";
import { WorkspaceFileDropzone } from "./WorkspaceFileDropzone";
import { Input } from "./WorkspaceInput";
import { WorkspaceNotice } from "./WorkspaceNotice";
import {
  downloadTalentCandidateResume, loadTalentCandidate, saveTalentCandidate, searchTalentCandidates,
} from "./workspace-api";
import "./hr-talent-pool.css";

const statuses: Record<TalentCandidateStatus, string> = {
  reserve: "В резерве", contacted: "Связались", archived: "В архиве",
};
const date = russianDateTimeFormatter({ dateStyle: "medium", timeZone: "Asia/Tashkent" });
const officeDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tashkent" });

export function HrTalentPool({ token }: { readonly token: string }) {
  const interfaceMessage = useInterfaceMessages();
  const [query, setQuery] = useState("");
  const [direction, setDirection] = useState("");
  const [status, setStatus] = useState<TalentCandidateStatus | null>(null);
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<TalentCandidatePage>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const [selection, setSelection] = useState<{ id: string; isNew: boolean }>();
  const reset = () => { setOffset(0); setNotice(""); setLoading(true); };

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError("");
      void searchTalentCandidates(token, { query, direction, status, offset }, controller.signal)
        .then(result => { if (!controller.signal.aborted) setPage(result); })
        .catch((value: unknown) => {
          if (controller.signal.aborted) return;
          setPage(undefined);
          setError(value instanceof Error ? value.message : "Не удалось загрузить кадровый резерв");
        }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, query ? 210 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [token, query, direction, status, offset, revision]);

  return <section className="dossiers-workspace talent-pool" aria-label="Кадровый резерв">
    <header className="dossier-workspace-heading">
      <div><h2>Кадровый резерв</h2><p>Кандидаты, приславшие резюме.</p></div>
      {page?.canEdit ? <Button appearance="primary" icon={<Add20Regular />}
        onClick={() => setSelection({ id: crypto.randomUUID(), isNew: true })}>
        Добавить кандидата
      </Button> : null}
    </header>
    <div className="dossier-filters">
      <Field label="Поиск кандидата"><Input type="search" value={query} maxLength={160}
        placeholder="ФИО, направление или контакт" onChange={(_, value) => {
          setQuery(value.value); reset();
        }} /></Field>
      <Field label="Направление"><Select value={direction} onChange={(_, value) => {
        setDirection(value.value); reset();
      }}><option value="">Все направления</option>{page?.directions.map(item =>
        <option key={item} value={item}>{item}</option>)}</Select></Field>
      <Field label="Статус"><Select value={status ?? ""} onChange={(_, value) => {
        setStatus((value.value || null) as TalentCandidateStatus | null); reset();
      }}><option value="">Все статусы</option>{Object.entries(statuses).map(([key, label]) =>
        <option key={key} value={key}>{label}</option>)}</Select></Field>
    </div>
    {notice ? <WorkspaceNotice tone="success" role="status">{notice}</WorkspaceNotice> : null}
    {error ? <WorkspaceNotice tone="error" role="alert" actions={<Button
      onClick={() => setRevision(value => value + 1)}>Повторить</Button>}>{error}</WorkspaceNotice> : null}
    {loading ? <p role="status">Загружаем кандидатов…</p> : null}
    {!loading && page && !error ? <div className="record-table-frame">
      {page.items.length ? <div className="record-table-scroll talent-pool-scroll" role="region"
        aria-label="Кандидаты" tabIndex={0}>
        <table className="record-table dossier-table"><thead><tr>
          <th scope="col">ФИО</th><th scope="col">Направление</th>
          <th scope="col">Резюме получено</th><th scope="col">Статус</th>
        </tr></thead><tbody>{page.items.map(row => <tr key={row.id}>
          <td><Button appearance="subtle" className="talent-candidate-name"
            onClick={() => setSelection({ id: row.id, isNew: false })}>{row.fullName}</Button></td>
          <td>{row.direction}</td><td>{date.format(new Date(row.receivedOn))}</td>
          <td><Badge appearance="tint" color={row.status === "archived" ? "subtle" : "brand"}>
            {statuses[row.status]}
          </Badge></td>
        </tr>)}</tbody></table>
      </div> : <div className="record-empty">{query || direction || status
        ? "По этим условиям кандидатов нет." : "В кадровом резерве пока нет кандидатов."}</div>}
      {page.total > 0 ? <footer className="record-table-footer">
        <span role="status">{interfaceMessage("{0}–{1} из {2}", [page.offset + 1, page.offset + page.items.length, page.total])}</span>
        {page.total > page.limit ? <div className="record-page-controls">
          <Button shape="circular" className="ws-navigation-arrow" icon={<ChevronLeft20Regular />}
            aria-label="Предыдущая страница кандидатов" disabled={page.offset === 0}
            onClick={() => { setLoading(true); setOffset(page.offset - page.limit); }} />
          <Button shape="circular" className="ws-navigation-arrow" icon={<ChevronRight20Regular />}
            aria-label="Следующая страница кандидатов" disabled={page.offset + page.limit >= page.total}
            onClick={() => { setLoading(true); setOffset(page.offset + page.limit); }} />
        </div> : null}
      </footer> : null}
    </div> : null}
    <AnimatePresence>{selection ? <CandidateEditor key={selection.id} token={token} {...selection}
      canEdit={Boolean(page?.canEdit)} onClose={() => setSelection(undefined)}
      onSaved={() => {
        setSelection(undefined); setRevision(value => value + 1); setNotice("Карточка сохранена.");
      }} /> : null}</AnimatePresence>
  </section>;
}

function CandidateEditor({ token, id, isNew, canEdit, onClose, onSaved }: {
  readonly token: string;
  readonly id: string;
  readonly isNew: boolean;
  readonly canEdit: boolean;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const interfaceMessage = useInterfaceMessages();
  const [record, setRecord] = useState<TalentCandidateDetail>();
  const [fields, setFields] = useState<TalentCandidateFields | undefined>(() => isNew ? ({
    fullName: "", direction: "", contact: "", notes: "", status: "reserve",
    receivedOn: officeDay.format(new Date()),
  }) : undefined);
  const [resume, setResume] = useState<File>();
  const [dirty, setDirty] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const surface = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  const formId = useId();

  useEffect(() => {
    if (isNew) return;
    const controller = new AbortController();
    void loadTalentCandidate(token, id, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      setRecord(value);
      setFields(value);
    }).catch((value: unknown) => {
      if (!controller.signal.aborted) setError(value instanceof Error ? value.message : "Не удалось открыть карточку");
    });
    return () => controller.abort();
  }, [token, id, isNew, retry]);

  useEffect(() => {
    if (!busy && restoreFocus.current) {
      restoreFocus.current = false;
      focusWorkspaceDialog(surface.current);
    }
  }, [busy]);

  const change = <K extends keyof TalentCandidateFields>(key: K, value: TalentCandidateFields[K]) => {
    setFields(current => current && { ...current, [key]: value }); setDirty(true);
  };
  const close = () => {
    if (pending.current) return;
    if (dirty) setDiscard(true); else onClose();
  };
  const run = async (operation: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError("");
    try { await operation(); }
    catch (value) { setError(value instanceof Error ? value.message : "Операция не выполнена"); }
    finally { pending.current = false; setBusy(false); }
  };
  const save = () => {
    if (!canEdit || !fields || (!resume && isNew)) return;
    const { fullName, direction, contact, notes, status, receivedOn } = fields;
    void run(async () => {
      await saveTalentCandidate(token, id, record?.revision ?? 0, {
        fullName, direction, contact, notes, status, receivedOn,
      }, resume);
      onSaved();
    });
  };

  return <WorkspaceDialog open onAfterOpen={() => focusWorkspaceDialog(surface.current)}
    onOpenChange={(_, value) => { if (!value.open) close(); }}>
    <DialogSurface ref={surface} className="talent-candidate-dialog">
      <DialogBody>
        <DialogTitle>{isNew ? "Новый кандидат" : "Карточка кандидата"}</DialogTitle>
        <DialogContent>
          {error ? <WorkspaceNotice tone="error" role="alert" actions={!fields ? <Button
            onClick={() => { setError(""); setRetry(value => value + 1); }}>Повторить</Button> : undefined}>
            {error}
          </WorkspaceNotice> : null}
          {!fields && !error ? <p role="status">Загружаем карточку…</p> : null}
          {fields ? <form id={formId} onSubmit={event => { event.preventDefault(); save(); }}>
            <fieldset className="talent-candidate-fields" disabled={busy || !canEdit}>
              <Field label="ФИО" required><Input value={fields.fullName} maxLength={200} required
                onChange={(_, value) => change("fullName", value.value)} /></Field>
              <Field label="Направление" required><Input value={fields.direction} maxLength={160} required
                placeholder="Например, проектное управление"
                onChange={(_, value) => change("direction", value.value)} /></Field>
              <Field label="Контакт"><Input value={fields.contact} maxLength={250}
                placeholder="Телефон или почта" onChange={(_, value) => change("contact", value.value)} /></Field>
              <Field label="Резюме получено" required><Input type="date" required value={fields.receivedOn}
                onChange={(_, value) => change("receivedOn", value.value)} /></Field>
              <Field label="Статус"><Select value={fields.status}
                onChange={(_, value) => change("status", value.value as TalentCandidateStatus)}>
                {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </Select></Field>
              <Field label="Заметки" className="talent-candidate-wide"><Textarea value={fields.notes}
                maxLength={4000} resize="vertical" onChange={(_, value) => change("notes", value.value)} /></Field>
              {canEdit ? <div className="talent-candidate-wide">
                <WorkspaceFileDropzone label={resume?.name ?? (isNew ? "Резюме кандидата" : "Заменить резюме")}
                  hint="Перетащите PDF или DOCX до 10 МиБ."
                  actionLabel="Выбрать файл" ariaLabel="Выбрать резюме" accept=".pdf,.docx"
                  icon={<DocumentArrowUp24Regular aria-hidden="true" />} disabled={busy}
                  onFiles={files => {
                    const [file] = files;
                    if (!file) return;
                    if (file.size > 10 * 1024 * 1024 || !/\.(pdf|docx)$/i.test(file.name)) {
                      setError("Выберите файл PDF или DOCX до 10 МиБ."); return;
                    }
                    setResume(file); setDirty(true); setError("");
                  }} />
              </div> : null}
            </fieldset>
          </form> : null}
          {record ? <Button appearance="subtle" icon={<ArrowDownload20Regular />} disabledFocusable={busy}
            onClick={() => void run(async () => {
              try {
                const file = await downloadTalentCandidateResume(token, id, record.revision);
                saveReferentBlob(file, record.resumeName);
              } finally { restoreFocus.current = true; }
            })}>{interfaceMessage("Скачать резюме · {0}", [record.resumeName])}</Button> : null}
          {discard ? <WorkspaceNotice tone="warning">В карточке есть несохранённые изменения.</WorkspaceNotice> : null}
        </DialogContent>
        <DialogActions>
          {discard ? <>
            <Button onClick={() => setDiscard(false)}>Продолжить редактирование</Button>
            <Button appearance="primary" onClick={onClose}>Закрыть без сохранения</Button>
          </> : <>
            <Button disabled={busy} onClick={close}>Закрыть</Button>
            {canEdit && fields ? <Button appearance="primary" type="submit" form={formId}
              disabled={busy || !dirty || (isNew && !resume)}>{busy ? "Подождите…" : "Сохранить"}</Button> : null}
          </>}
        </DialogActions>
      </DialogBody>
    </DialogSurface>
  </WorkspaceDialog>;
}
