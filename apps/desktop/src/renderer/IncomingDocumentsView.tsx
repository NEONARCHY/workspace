import { AnimatePresence } from "framer-motion";
import { useInterfaceMessages } from "./useInterfaceLocale";
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Combobox, DialogBody, DialogContent, DialogSurface, DialogTitle, Option, useRestoreFocusTarget } from "@fluentui/react-components";
import { Add20Regular, Document20Regular } from "@fluentui/react-icons";
import type {
  DocumentRegistryDirection, IncomingDocument, IncomingDocumentDetail, IncomingDocumentFile, IncomingDocumentFilter,
  IncomingDocumentPage, WorkspaceDepartment, WorkspacePerson,
} from "@yuksalish/contracts";
import { Input } from "./WorkspaceInput";
import { WorkspaceSelect } from "./WorkspaceSelect";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { WorkspaceSectionHeader } from "./WorkspaceSectionHeader";
import { russianDateTimeFormatter } from "./date-time-format";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { PersonPicker } from "./PersonPicker";
import { WorkspaceDateTimePicker } from "./WorkspaceDateTimePicker";
import { assignIncomingDocument, downloadIncomingDocumentFile, loadIncomingDocument, loadIncomingDocuments, previewIncomingDocumentFile } from "./workspace-api";
import { saveReferentBlob } from "./AIReferentFiles";
import { IncomingDocumentExecution, IncomingDocumentStatus } from "./IncomingDocumentExecution";
import { ProfileAvatar } from "./ProfileAvatar";
import { IncomingDocumentActivity } from "./IncomingDocumentActivity";
import { isTaskOverdue } from "./task-deadline";
import { useTaskDeadlineClock } from "./useTaskDeadlineClock";
import { focusWorkspaceDialog, WorkspaceDialog } from "./WorkspaceDialog";
import { DocumentRegistrationDialog } from "./DocumentRegistrationDialog";
import { runtimeReadOnly } from "./workspace-runtime";
import { useWorkspaceRuntime } from "./workspace-runtime-provider";
import "./incoming-documents.css";

const ExternalFileViewer = lazy(() => import("./FileViewer").then(module => ({ default: module.ExternalFileViewer })));
const filters: Readonly<Record<IncomingDocumentFilter, string>> = {
  all: "Все письма", unassigned: "Без поручения", active: "На исполнении", review: "На проверке",
  completed: "Исполненные", overdue: "Просроченные",
};
const assignmentInstructions = ["Ижро учун", "Маълумот учун", "Таклиф киритиш учун", "Умумлаштириш учун", "Кўриб чиқиш учун", "Иштирок этиш учун"] as const;

function DocumentPerson({ id, name, people, token }: {
  readonly id: string; readonly name: string; readonly people: readonly WorkspacePerson[]; readonly token: string;
}) {
  const person = people.find(item => item.id === id) ?? { id, name };
  return <span className="incoming-document-person">
    <ProfileAvatar person={person} token={token} size={28} aria-hidden />
    <span translate="no">{person.name}</span>
  </span>;
}

function dateLabel(value: string | null | undefined) {
  if (!value) return "Не указан";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Invalid Date" : russianDateTimeFormatter({ dateStyle: "short", timeStyle: "short" }).format(date);
}

function registryDateLabel(date: string) {
  const [year, month, day] = date.split("-");
  return `${day}.${month}.${year}`;
}

const IncomingDocumentRows = memo(function IncomingDocumentRows({ documents, selectedId, people, token, now, onSelect }: {
  readonly documents: readonly IncomingDocument[]; readonly selectedId?: string;
  readonly people: readonly WorkspacePerson[]; readonly token: string; readonly now: number;
  readonly onSelect: (document: IncomingDocument) => void;
}) {
  return documents.map(document => {
    const outgoing = document.direction === "outgoing";
    return <button type="button" className="incoming-document-row"
      key={document.id} aria-pressed={document.id === selectedId} onClick={() => onSelect(document)}>
      <span className="incoming-document-row-meta"><strong>№ {document.number}</strong>
        {!outgoing ? <IncomingDocumentStatus status={document.execution?.status} /> : null}</span>
      <strong translate="no">{document.subject}</strong>
      <span>{document.sender || (outgoing ? "Получатель не указан" : "Отправитель не указан")}</span>
      <span className="incoming-document-row-date">
        {document.registrationDate ? <time dateTime={document.registrationDate}>{registryDateLabel(document.registrationDate)}</time>
          : <>В Workspace: {document.addedAt ? <time dateTime={document.addedAt}>{dateLabel(document.addedAt)}</time> : "Дата не передана"}</>}
      </span>
      {document.execution ? <span className="incoming-document-row-execution">
        <DocumentPerson id={document.execution.assigneeId} name={document.execution.assigneeName} people={people} token={token} />
        <small data-overdue={isTaskOverdue(document.execution, now)}>{dateLabel(document.execution.dueAt)}{isTaskOverdue(document.execution, now) ? " · Срок истёк" : ""}</small>
      </span> : null}
    </button>;
  });
});

function errorLabel(error: unknown) {
  return error instanceof Error ? error.message : "Не удалось загрузить данные.";
}

function DocumentViewer({ token, documentId, file, onClose }: {
  readonly token: string; readonly documentId: string; readonly file: IncomingDocumentFile; readonly onClose: () => void;
}) {
  const [text, setText] = useState<string>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const surface = useRef<HTMLDivElement>(null);
  const plainText = /\.txt$/i.test(file.name);
  const tooLarge = file.byteSize > 1024 * 1024;
  const previewError = tooLarge ? "Текстовый файл больше 1 МБ. Скачайте его для просмотра." : error;
  useEffect(() => {
    if (!plainText || tooLarge) return;
    const controller = new AbortController();
    let active = true;
    void downloadIncomingDocumentFile(token, documentId, file.id, controller.signal)
      .then(blob => blob.text()).then(value => { if (active) setText(value); })
      .catch(cause => { if (active) setError(errorLabel(cause)); });
    return () => { active = false; controller.abort(); };
  }, [token, documentId, file.id, plainText, tooLarge]);
  const attachment = { id: file.id, fileName: file.name.split("/").at(-1) || file.name,
    byteSize: file.byteSize, contentType: "application/octet-stream" };
  if (plainText) return <WorkspaceDialog open onAfterOpen={() => focusWorkspaceDialog(surface.current)}
    onOpenChange={(_, data) => { if (!data.open) onClose(); }}>
    <DialogSurface ref={surface} className="incoming-text-preview"><DialogBody>
      <DialogTitle action={<Button onClick={onClose}>Закрыть</Button>}>{attachment.fileName}</DialogTitle>
      <DialogContent>{previewError ? <WorkspaceNotice tone="error">{previewError}</WorkspaceNotice> : text === undefined
        ? <LoadingSkeleton layout="rows" rows={3} label="Читаем текст письма" /> : <pre>{text}</pre>}
        <Button disabled={saving} onClick={() => {
          setSaving(true);
          void downloadIncomingDocumentFile(token, documentId, file.id).then(blob => saveReferentBlob(blob, attachment.fileName))
            .catch(cause => setError(errorLabel(cause))).finally(() => setSaving(false));
        }}>Скачать</Button>
      </DialogContent>
    </DialogBody></DialogSurface>
  </WorkspaceDialog>;
  return <Suspense fallback={<LoadingSkeleton layout="rows" rows={3} label="Открываем документ" />}>
    <ExternalFileViewer attachment={attachment} onClose={onClose}
      onLoad={(_file, signal) => downloadIncomingDocumentFile(token, documentId, file.id, signal)}
      onLoadOffice={(_file, sheet, offset, signal) => previewIncomingDocumentFile(token, documentId, file.id, sheet, offset, signal)}
      onDownload={async () => saveReferentBlob(await downloadIncomingDocumentFile(token, documentId, file.id), attachment.fileName)} />
  </Suspense>;
}

function AssignmentForm({ token, detail, people, departments, onSaved, onRefreshed, onCancel }: {
  readonly token: string; readonly detail: IncomingDocumentDetail; readonly people: readonly WorkspacePerson[];
  readonly onSaved: (detail: IncomingDocumentDetail) => void; readonly onCancel: () => void;
  readonly onRefreshed: (detail: IncomingDocumentDetail) => void;
  readonly departments?: readonly WorkspaceDepartment[];
}) {
  const interfaceMessage = useInterfaceMessages();
  const [instruction, setInstruction] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [coAssigneeIds, setCoAssigneeIds] = useState<readonly string[]>([]);
  const [dueAt, setDueAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [reconcile, setReconcile] = useState(false);
  const [error, setError] = useState("");
  const operationId = useRef<string | null>(null);
  const submitting = useRef(false);
  const locked = busy || reconcile || !detail.document.canAssign;
  const available = people.filter(person => person.status === "active");
  const hasInstruction = instruction.trim().length > 0 && instruction.trim().length <= 10_000;
  const customInstruction = instruction.trim() && !assignmentInstructions.some(value => value === instruction);
  const checkState = async () => {
    setBusy(true);
    try {
      const current = await loadIncomingDocument(token, detail.document.id);
      if (current.document.execution) {
        onSaved(current);
      } else {
        onRefreshed(current);
        setReconcile(false); setError(""); operationId.current = null;
      }
    } catch (reason) { setError(errorLabel(reason)); }
    finally { setBusy(false); }
  };
  const submit = async () => {
    if (submitting.current || locked || !hasInstruction || !assigneeId || !dueAt) return;
    submitting.current = true; setBusy(true); setError("");
    operationId.current ??= crypto.randomUUID();
    try {
      onSaved(await assignIncomingDocument(token, detail.document.id, {
        operationId: operationId.current, expectedRevision: detail.document.revision,
        instruction: instruction.trim(), assigneeId, coAssigneeIds, fileIds: detail.files.map(file => file.id),
        dueAt: new Date(dueAt).toISOString(),
      }));
    } catch (reason) { setError(errorLabel(reason)); setReconcile(true); }
    finally { submitting.current = false; setBusy(false); }
  };
  return <form className="incoming-document-assignment" aria-label="Назначение исполнения"
    onSubmit={event => { event.preventDefault(); void submit(); }}>
    <header className="incoming-assignment-heading"><h3>Поручение по письму</h3>
      <p className="incoming-document-help">Выберите тип исполнения или введите свой, назначьте ответственного и срок.</p></header>
    <div className="incoming-document-field">
      <label htmlFor="incoming-instruction">Тип исполнения</label>
      <Combobox id="incoming-instruction" className="incoming-instruction-combobox" aria-label="Тип исполнения"
        placeholder="Выберите или введите свой вариант" freeform value={instruction} disabled={locked} required maxLength={10_000}
        selectedOptions={assignmentInstructions.filter(value => value === instruction)}
        onChange={event => setInstruction(event.target.value)}
        onOptionSelect={(_, data) => { if (data.optionValue !== undefined) setInstruction(data.optionValue); }}>
        {customInstruction ? <Option value={instruction} text={instruction}>{interfaceMessage("Свой вариант: {0}", [instruction])}</Option> : null}
        {assignmentInstructions.map(value => <Option value={value} key={value}>{value}</Option>)}
      </Combobox>
    </div>
    <div className="incoming-assignment-fields">
    <div className="incoming-document-field"><span>Основной исполнитель</span>
      <PersonPicker people={available} departments={departments} token={token} value={assigneeId} label="Основной исполнитель" disabled={locked}
        onChange={id => { setAssigneeId(id); setCoAssigneeIds(current => current.filter(value => value !== id)); }} />
    </div>
    <div className="incoming-document-field"><span>Срок исполнения</span>
      <WorkspaceDateTimePicker value={dueAt} onChange={setDueAt} ariaLabel="Срок исполнения" required disabled={locked} />
    </div>
    </div>
    <section className="incoming-assignment-team" aria-label="Команда исполнения">
    <div className="incoming-section-heading"><span>Соисполнители</span><small>Необязательно</small></div>
    <PersonPicker departments={departments} people={available.filter(person => person.id !== assigneeId && !coAssigneeIds.includes(person.id))}
      token={token} value="" label="Добавить соисполнителя" emptyLabel="Добавить соисполнителя" disabled={locked}
      onChange={id => setCoAssigneeIds(current => [...current, id])} />
    {coAssigneeIds.length ? <ul className="incoming-document-participants" aria-label="Соисполнители">
      {coAssigneeIds.map(id => <li key={id}>
        <DocumentPerson id={id} name="Сотрудник" people={people} token={token} />
        <Button appearance="subtle" disabled={locked} aria-label={interfaceMessage("Убрать соисполнителя {0}", [people.find(person => person.id === id)?.name ?? "Сотрудник"])}
          onClick={() => setCoAssigneeIds(current => current.filter(value => value !== id))}>Убрать</Button></li>)}
    </ul> : null}
    </section>
    <p className="incoming-document-help">После подтверждения будет создано поручение. Перечисленные выше документы скопируются в его карточку.</p>
    {!detail.document.canAssign ? <WorkspaceNotice tone="warning">Назначение этого письма больше недоступно. Выбранные настройки сохранены в форме.</WorkspaceNotice> : null}
    {error ? <WorkspaceNotice tone="error" actions={reconcile ? <Button disabled={busy} onClick={() => void checkState()}>Проверить состояние</Button> : undefined}>{error}</WorkspaceNotice> : null}
    <div className="incoming-document-actions">
      <Button appearance="primary" type="submit" disabled={locked || !hasInstruction || !assigneeId || !dueAt}>Создать поручение</Button>
      <Button disabled={busy || reconcile} onClick={onCancel}>Отмена</Button>
    </div>
  </form>;
}

const DocumentCard = memo(function DocumentCard({ token, detail, people, departments, now, onSaved, onOpenTask, readOnly }: {
  readonly token: string; readonly detail: IncomingDocumentDetail; readonly people: readonly WorkspacePerson[];
  readonly onSaved: (detail: IncomingDocumentDetail) => void; readonly onOpenTask?: (taskId: string) => Promise<void>;
  readonly now: number;
  readonly departments?: readonly WorkspaceDepartment[];
  readonly readOnly: boolean;
}) {
  const interfaceMessage = useInterfaceMessages();
  const [assigning, setAssigning] = useState(false);
  const [preview, setPreview] = useState<IncomingDocumentFile>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const document = detail.document;
  const outgoing = document.direction === "outgoing";
  const restoreFocusTarget = useRestoreFocusTarget();
  const execution = document.execution;
  const openTask = async () => {
    if (!execution || !onOpenTask) return;
    setBusy(true); setError("");
    try { await onOpenTask(execution.taskId); }
    catch (reason) { setError(errorLabel(reason)); }
    finally { setBusy(false); }
  };
  return <article className="incoming-document-card" aria-label={interfaceMessage("Письмо № {0}", [document.number])}>
    <div className="incoming-section-heading">
      <span className="incoming-document-eyebrow">{outgoing ? "Исходящее" : "Входящее"} № {document.number}</span>
      {!outgoing ? <IncomingDocumentStatus status={execution?.status} /> : null}
    </div>
    <h2 translate="no">{document.subject}</h2>
    {document.registrationDate ? <dl>
      <div><dt>{outgoing ? "Получатель" : "Отправитель"}</dt><dd>{document.sender}</dd></div>
      <div><dt>Дата регистрации</dt><dd><time dateTime={document.registrationDate}>{registryDateLabel(document.registrationDate)}</time></dd></div>
    </dl> : <>
      <p>{document.sender || "Отправитель не указан"}</p>
      <dl><div><dt>Получено</dt><dd>{dateLabel(document.receivedAt)}</dd></div>
        <div><dt>Добавлено в Workspace</dt><dd>{dateLabel(document.addedAt)}</dd></div>
        {document.registeredAt ? <div><dt>Регистрация в источнике</dt><dd>{dateLabel(document.registeredAt)}</dd></div> : null}
        <div><dt>Канал</dt><dd>{document.source === "exat" ? "E-XAT" : document.source === "webmail" ? "Электронная почта" : "Импорт"}</dd></div>
      </dl>
    </>}
    {execution ? <IncomingDocumentExecution token={token} detail={detail} people={people} now={now} onSaved={onSaved} readOnly={readOnly} /> : null}
    <details className="incoming-originals" open={!execution}>
    <summary>Документы письма <span>{detail.files.length}</span></summary>
    {detail.files.length ? <ul className="incoming-document-files">{detail.files.map(file => <li key={file.id}>
      <span className="incoming-original-file-icon" aria-hidden="true"><Document20Regular /></span>
      <span className="incoming-original-file-copy">{file.name.split("/").at(-1)}<small>{interfaceMessage("{0} КБ", [Math.max(1, Math.round(file.byteSize / 1024))])}</small></span>
      <Button {...restoreFocusTarget} onClick={() => setPreview(file)} aria-label={interfaceMessage("Открыть {0}", [file.name.split("/").at(-1)])}>Открыть</Button>
    </li>)}</ul> : <WorkspaceNotice tone={document.filesExpected ? "warning" : "info"}>
      {document.filesExpected ? "Оригиналы ещё не переданы референтом. Обновите карточку после загрузки файлов." : "Вложения к этому письму не переданы."}
    </WorkspaceNotice>}
    </details>
    {!outgoing ? <>
      {execution ? <>
        {document.canOpenTask && onOpenTask ? <div className="incoming-advanced-action"><Button appearance="subtle" disabled={busy} onClick={() => void openTask()}>Открыть поручение</Button></div> : null}
      </> : assigning && !readOnly ? <AssignmentForm token={token} detail={detail} people={people} departments={departments}
        onSaved={next => { setAssigning(false); onSaved(next); }} onRefreshed={onSaved} onCancel={() => setAssigning(false)} />
        : <section className="incoming-document-execution"><h3>Исполнение пока не назначено</h3>
          {!readOnly && document.canAssign ? <Button appearance="primary" disabled={document.filesExpected && !detail.files.length}
            onClick={() => setAssigning(true)}>Назначить исполнение</Button>
            : !readOnly ? <p className="incoming-document-help">Назначение доступно сотруднику с правами на это письмо и создание поручений.</p> : null}
        </section>}
      <IncomingDocumentActivity token={token} detail={detail} />
    </> : null}
    {error ? <WorkspaceNotice tone="error">{error}</WorkspaceNotice> : null}
    <AnimatePresence>{preview ? <DocumentViewer token={token} documentId={document.id} file={preview} onClose={() => setPreview(undefined)} /> : null}</AnimatePresence>
  </article>;
});

export function IncomingDocumentsView({
  token, people, departments, onOpenTask, personal = false, refreshKey, direction, canRegister = false,
}: {
  readonly token: string; readonly people: readonly WorkspacePerson[]; readonly onOpenTask?: (taskId: string) => Promise<void>;
  readonly personal?: boolean; readonly refreshKey?: string;
  readonly departments?: readonly WorkspaceDepartment[];
  readonly direction?: DocumentRegistryDirection;
  readonly canRegister?: boolean;
}) {
  const interfaceMessage = useInterfaceMessages();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<IncomingDocumentFilter>("all");
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<IncomingDocumentPage>();
  const [selectedId, setSelectedId] = useState<string>();
  const [detail, setDetail] = useState<IncomingDocumentDetail>();
  const [error, setError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const [detailRevision, setDetailRevision] = useState(0);
  const [registering, setRegistering] = useState(false);
  const restoreFocusTarget = useRestoreFocusTarget();
  const outgoing = direction === "outgoing";
  const readOnly = runtimeReadOnly(useWorkspaceRuntime());
  const registrationAllowed = Boolean(direction && canRegister && !personal && !readOnly && page?.canRegister);
  const executions = useMemo(() => page?.documents.flatMap(document => document.execution ? [document.execution] : []) ?? [], [page]);
  const now = useTaskDeadlineClock(executions);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (search.trim() !== query) { setLoading(true); setQuery(search.trim()); setOffset(0); }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search, query]);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    void loadIncomingDocuments(token, query, filter, offset, controller.signal, personal, direction)
      .then(next => { if (active) { setPage(next); setError(""); } })
      .catch(reason => { if (active) { setPage(undefined); setError(errorLabel(reason)); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [token, query, filter, offset, revision, personal, refreshKey, direction]);
  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    let active = true;
    void loadIncomingDocument(token, selectedId, controller.signal)
      .then(next => { if (active) { setDetail(next); setDetailError(""); } })
      .catch(reason => { if (active) setDetailError(errorLabel(reason)); })
      .finally(() => { if (active) setDetailLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [token, selectedId, detailRevision, refreshKey]);
  const refresh = useCallback(() => {
    setLoading(true); setRevision(current => current + 1);
    if (selectedId) { setDetailLoading(true); setDetailRevision(current => current + 1); }
  }, [selectedId]);
  const select = useCallback((document: IncomingDocument) => {
    if (document.id === selectedId) return;
    setDetail(undefined); setDetailError(""); setDetailLoading(true); setSelectedId(document.id);
  }, [selectedId]);
  const acceptDetail = useCallback((next: IncomingDocumentDetail) => { setDetail(next); setRevision(current => current + 1); }, []);
  const acceptRegistration = (next: IncomingDocumentDetail) => {
    setRegistering(false);
    setSearch("");
    setQuery("");
    setFilter("all");
    setOffset(0);
    setLoading(true);
    setDetailError("");
    setSelectedId(next.document.id);
    acceptDetail(next);
  };
  const title = personal ? "Мои письма" : outgoing ? "Исходящие письма" : "Входящие письма";
  return <section className="workspace-view workspace-queue incoming-documents" data-registry={direction}
    aria-label={direction ? title : "Документооборот Workspace"}>
    <WorkspaceSectionHeader motif="messages" className="incoming-documents-header"><div>
      <h1>{title}</h1>
      {personal ? <p>Поручения по письмам с вашим участием — сроки, документы и результаты.</p>
        : outgoing ? <p>Регистрационные данные и файлы исходящих писем.</p>
          : <p>{direction ? "Регистрация писем, поручения и контроль сроков." : "Письма референта, исполнители и контроль сроков."}</p>}
    </div>
      <div className="incoming-documents-header-actions">
        <Button disabled={loading || detailLoading} onClick={refresh}>Обновить</Button>
        {registrationAllowed ? <Button {...restoreFocusTarget} className="ws-section-header-primary" appearance="primary" icon={<Add20Regular />}
          onClick={() => setRegistering(true)}>Зарегистрировать письмо</Button> : null}
      </div>
    </WorkspaceSectionHeader>
    <div className="incoming-documents-controls">
      <label>Поиск по письмам<Input value={search} placeholder={outgoing ? "Номер, тема или получатель" : "Номер, тема или отправитель"}
        onChange={event => setSearch(event.target.value)} /></label>
      {!outgoing ? <label>Исполнение<WorkspaceSelect value={filter} onChange={event => { setFilter(event.target.value as IncomingDocumentFilter); setOffset(0); setLoading(true); }}>
        {Object.entries(filters).filter(([value]) => !personal || value !== "unassigned")
          .map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </WorkspaceSelect></label> : null}
      <span className="incoming-document-count" aria-live="polite">{page ? interfaceMessage("Найдено: {0}", [page.total]) : "—"}</span>
    </div>
    <div className="incoming-documents-body">
      <div className="incoming-documents-list" aria-busy={loading}>
        {loading ? <LoadingSkeleton layout="rows" rows={5} label="Загружаем письма" />
          : error ? <WorkspaceNotice tone="error" actions={<Button onClick={refresh}>Повторить</Button>}>{error}</WorkspaceNotice>
            : page?.documents.length ? <IncomingDocumentRows documents={page.documents} selectedId={selectedId} people={people} token={token} now={now} onSelect={select} /> : <p className="incoming-document-empty">Писем по выбранным условиям нет.</p>}
        {page && page.total > page.limit ? <nav className="incoming-document-actions" aria-label="Страницы журнала">
          <Button disabled={loading || offset === 0} onClick={() => { setLoading(true); setOffset(current => Math.max(0, current - page.limit)); }}>Назад</Button>
          <span>{Math.floor(offset / page.limit) + 1} / {Math.max(1, Math.ceil(page.total / page.limit))}</span>
          <Button disabled={loading || offset + page.limit >= page.total} onClick={() => { setLoading(true); setOffset(current => current + page.limit); }}>Далее</Button>
        </nav> : null}
      </div>
      <div className="incoming-documents-detail" aria-busy={detailLoading}>
        {detailError ? <WorkspaceNotice tone="error" actions={<Button onClick={refresh}>Повторить</Button>}>{detailError}</WorkspaceNotice> : null}
        {detailLoading && !detail ? <LoadingSkeleton layout="rows" rows={6} label="Открываем письмо" />
          : detail ? <DocumentCard key={detail.document.id} token={token} detail={detail} people={people} departments={departments} now={now} onOpenTask={onOpenTask} readOnly={readOnly}
              onSaved={acceptDetail} />
              : !detailError ? <p className="incoming-document-empty">{outgoing ? "Выберите письмо, чтобы открыть документы." : "Выберите письмо, чтобы открыть документы и исполнение."}</p> : null}
      </div>
    </div>
    <AnimatePresence>{registering && direction ? <DocumentRegistrationDialog token={token} direction={direction} canRegister={registrationAllowed}
      onClose={() => setRegistering(false)} onRegistered={acceptRegistration} /> : null}</AnimatePresence>
  </section>;
}
