import { useInterfaceMessages } from "./useInterfaceLocale";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { LoadingSkeleton, SkeletonBlock } from "./LoadingSkeleton";
import { Input } from "./WorkspaceInput";
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type {
  DocumentRegistryDirection, EdoIncomingDetail, EdoIncomingFilter, EdoIncomingLetter, EdoIncomingPage,
  WorkspaceDepartment, WorkspacePerson,
} from "@yuksalish/contracts";
import {
  addEdoIncomingAssignment, completeEdoIncomingLetter, downloadEdoIncomingAttachment,
  loadEdoIncomingLetter, loadEdoIncomingLetters, loadEdoIncomingOfficePreview,
} from "./workspace-api";
import "./incoming-letters.css";
import { Tab, TabList } from "@fluentui/react-components";
import { IncomingDocumentsView } from "./IncomingDocumentsView";
import { EdoIncomingAccess, edoVisibilityLabels } from "./EdoIncomingAccess";
import { WorkspaceSelect } from "./WorkspaceSelect";
import { WorkspaceSectionHeader } from "./WorkspaceSectionHeader";
import type { FileViewerSource } from "./FileViewer";
import { fileViewerKind } from "./file-viewer-kind";

const ExternalFileViewer = lazy(() => import("./FileViewer").then(module => ({ default: module.ExternalFileViewer })));

type StatusFilter = "all" | EdoIncomingFilter;

const statusNames: Record<Exclude<EdoIncomingLetter["status"], null>, string> = {
  1: "В работе",
  2: "Выполнено исполнителем",
  3: "Подтверждено",
};

function statusName(status: EdoIncomingLetter["status"]): string {
  return status === null ? "Не просмотрено" : statusNames[status] ?? "Статус не определён";
}

function dateLabel(raw: string | null): string {
  if (!raw) return "Не указан";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : raw;
}

function safeFileName(name: string): string {
  return [...name].map((character) =>
    character === "/" || character === "\\" || character.charCodeAt(0) < 32 ? "_" : character,
  ).join("").slice(0, 180) || "document";
}

interface IncomingLettersViewProps {
  readonly token: string;
  readonly people: readonly WorkspacePerson[];
  readonly departments?: readonly WorkspaceDepartment[];
  readonly currentUserId: string;
  readonly canEdit: boolean;
  readonly focusLetterId?: number;
  readonly canManageAccess?: boolean;
  readonly manualRegistry?: boolean;
  readonly canRegister?: boolean;
  readonly onOpenTask?: (taskId: string) => Promise<void>;
}

export function IncomingLettersView(props: IncomingLettersViewProps) {
  const [source, setSource] = useState<"workspace" | "edo">(() => props.focusLetterId ? "edo" : "workspace");
  const [direction, setDirection] = useState<DocumentRegistryDirection>("incoming");
  const registryId = useId();
  if (props.manualRegistry) return <div className="incoming-workspace incoming-workspace--manual">
    <TabList className="incoming-workspace-tabs" aria-label="Журналы документооборота" selectedValue={direction}
      onTabSelect={(_, data) => setDirection(data.value === "outgoing" ? "outgoing" : "incoming")}>
      <Tab id={`${registryId}-incoming-tab`} aria-controls={`${registryId}-incoming-panel`} value="incoming">Входящие</Tab>
      <Tab id={`${registryId}-outgoing-tab`} aria-controls={`${registryId}-outgoing-panel`} value="outgoing">Исходящие</Tab>
    </TabList>
    {(["incoming", "outgoing"] as const).map(tab =>
      <div className="incoming-workspace-panel" key={tab} id={`${registryId}-${tab}-panel`} role="tabpanel"
        aria-labelledby={`${registryId}-${tab}-tab`} hidden={direction !== tab}>
        {direction === tab ? <IncomingDocumentsView token={props.token} people={props.people} departments={props.departments}
          onOpenTask={props.onOpenTask} direction={tab} canRegister={props.canRegister} /> : null}
      </div>
    )}
  </div>;
  return <div className="incoming-workspace">
    <TabList className="incoming-workspace-tabs" aria-label="Источник входящих писем" selectedValue={source}
      onTabSelect={(_, data) => setSource(data.value === "edo" ? "edo" : "workspace")}>
      <Tab value="workspace">Документооборот</Tab><Tab value="edo">Письма из ЭДО</Tab>
    </TabList>
    {source === "workspace" ? <IncomingDocumentsView token={props.token} people={props.people} departments={props.departments} onOpenTask={props.onOpenTask} />
      : <LegacyIncomingLettersView {...props} />}
  </div>;
}

export function LegacyIncomingLettersView({ token, people, currentUserId, canEdit, focusLetterId, canManageAccess = false }: IncomingLettersViewProps) {
  const interfaceMessage = useInterfaceMessages();
  const [managingAccess, setManagingAccess] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [page, setPage] = useState(1);
  const [registry, setRegistry] = useState<EdoIncomingPage>();
  const [selectedId, setSelectedId] = useState<number | undefined>(() =>
    focusLetterId && Number.isSafeInteger(focusLetterId) && focusLetterId > 0 ? focusLetterId : undefined);
  const [detail, setDetail] = useState<EdoIncomingDetail>();
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [actionError, setActionError] = useState("");
  const [needsReconcile, setNeedsReconcile] = useState(false);
  const [targetId, setTargetId] = useState("");
  const [result, setResult] = useState("");
  const [confirmComplete, setConfirmComplete] = useState(false);
  const [preview, setPreview] = useState<{ readonly letterId: number; readonly file: FileViewerSource }>();
  const listSequence = useRef(0);
  const detailSequence = useRef(0);

  const peopleById = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);
  const letter = detail?.data;
  const assignedIds = useMemo(
    () => new Set(letter?.assignments.map((assignment) => assignment.employee_id) ?? []),
    [letter],
  );
  const candidates = people.filter((person) => person.status === "active" && !assignedIds.has(person.id));
  const canAct = Boolean(canEdit && letter && (letter.status === null || letter.status === 1)
    && assignedIds.has(currentUserId) && !busy && !needsReconcile);

  const refreshList = useCallback(async () => {
    const sequence = ++listSequence.current;
    setLoading(true);
    setError("");
    try {
      const next = await loadEdoIncomingLetters(token, {
        page, q: query, status: filter === "all" ? undefined : filter,
      });
      if (sequence === listSequence.current) setRegistry(next);
    } catch (reason) {
      if (sequence === listSequence.current) {
        setRegistry(undefined);
        setError(reason instanceof Error ? reason.message : "Не удалось загрузить письма.");
      }
    } finally {
      if (sequence === listSequence.current) setLoading(false);
    }
  }, [token, page, query, filter]);

  const refreshDetail = useCallback(async (id: number) => {
    const sequence = ++detailSequence.current;
    setDetailLoading(true);
    setDetailError("");
    try {
      const next = await loadEdoIncomingLetter(token, id);
      if (sequence === detailSequence.current) {
        setDetail(next);
        setNeedsReconcile(false);
        setActionError("");
      }
    } catch (reason) {
      if (sequence === detailSequence.current) {
        setDetail(undefined);
        setDetailError(reason instanceof Error ? reason.message : "Не удалось открыть письмо.");
      }
    } finally {
      if (sequence === detailSequence.current) setDetailLoading(false);
    }
  }, [token]);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(searchInput.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);
  useEffect(() => {
    const timer = window.setTimeout(() => void refreshList(), 0);
    return () => { window.clearTimeout(timer); listSequence.current += 1; };
  }, [refreshList]);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (selectedId !== undefined) void refreshDetail(selectedId);
    }, 0);
    return () => { window.clearTimeout(timer); detailSequence.current += 1; };
  }, [selectedId, refreshDetail]);

  const selectLetter = (id: number) => {
    if (selectedId !== id) {
      setSelectedId(id);
      setDetail(undefined);
      setDetailError("");
      setTargetId("");
      setResult("");
      setConfirmComplete(false);
      setPreview(undefined);
      setNeedsReconcile(false);
      setActionError("");
    }
  };

  const applyAction = async (kind: "assign" | "complete") => {
    if (!letter || !canAct) return;
    setBusy(true);
    setActionError("");
    const key = crypto.randomUUID();
    try {
      const next = kind === "assign"
        ? await addEdoIncomingAssignment(token, letter.id, letter.version, targetId, key)
        : await completeEdoIncomingLetter(token, letter.id, letter.version, key,
          result.trim() ? result.trim() : undefined);
      setDetail(next);
      setTargetId("");
      setResult("");
      setConfirmComplete(false);
      void refreshList();
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "Действие не выполнено.");
      // A timeout or transport failure can hide a successful remote write.
      // Never issue another mutation until a fresh read reconciles its outcome.
      setNeedsReconcile(true);
    } finally {
      setBusy(false);
    }
  };

  const loadPreview = useCallback((file: FileViewerSource, signal?: AbortSignal) => {
    if (!preview) return Promise.reject(new Error("Сначала выберите документ"));
    return downloadEdoIncomingAttachment(token, preview.letterId, file.id, signal);
  }, [token, preview]);
  const loadOfficePreview = useCallback((file: FileViewerSource, sheet: number, offset: number, signal?: AbortSignal) => {
    if (!preview) return Promise.reject(new Error("Сначала выберите документ"));
    return loadEdoIncomingOfficePreview(token, preview.letterId, file.id, sheet, offset, signal);
  }, [token, preview]);
  const saveAttachment = useCallback(async (letterId: number, file: FileViewerSource) => {
    const blob = await downloadEdoIncomingAttachment(token, letterId, file.id);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = safeFileName(file.fileName);
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }, [token]);
  const downloadPreview = useCallback((file: FileViewerSource) => {
    if (!preview) return Promise.reject(new Error("Сначала выберите документ"));
    return saveAttachment(preview.letterId, file);
  }, [preview, saveAttachment]);
  const openAttachment = async (attachment: { readonly id: string; readonly name: string; readonly size: number }, view: boolean) => {
    if (!letter) return;
    const file: FileViewerSource = { id: attachment.id, fileName: attachment.name, byteSize: attachment.size, contentType: "" };
    if (view) { setPreview({ letterId: letter.id, file }); return; }
    setActionError("");
    try { await saveAttachment(letter.id, file); }
    catch (reason) { setActionError(reason instanceof Error ? reason.message : "Не удалось скачать документ."); }
  };

  const totalPages = registry ? Math.max(1, Math.ceil(registry.meta.total / registry.meta.limit)) : 1;
  const overdueOnPage = registry?.data.filter((item) => item.overdue === true).length ?? 0;

  if (managingAccess && canManageAccess) return <section className="workspace-view edo-incoming edo-incoming-access" aria-label="Входящие письма">
    <header className="edo-incoming-header"><h1>Доступ к письмам</h1>
      <button type="button" className="edo-incoming-secondary" onClick={() => setManagingAccess(false)}>Вернуться к письмам</button>
    </header>
    <EdoIncomingAccess token={token} people={people} />
  </section>;

  return <section className="workspace-view workspace-queue edo-incoming" aria-label="Входящие письма">
    <WorkspaceSectionHeader motif="messages" className="edo-incoming-header">
      <div><h1>Входящие письма</h1>
        <p>{interfaceMessage("{0}. Выполнение передаётся обратно в ЭДО.", [edoVisibilityLabels[registry?.visibility ?? "assigned"]])}</p></div>
      <div className="edo-access-actions">
      {canManageAccess ? <button type="button" className="edo-incoming-secondary" onClick={() => setManagingAccess(true)}>Доступ к письмам</button> : null}
      <button type="button" className="edo-incoming-secondary" onClick={() => {
        void refreshList(); if (selectedId !== undefined) void refreshDetail(selectedId);
      }} disabled={loading || detailLoading}>Обновить</button>
      </div>
    </WorkspaceSectionHeader>
    <div className="edo-incoming-summary" aria-live="polite">
      <span><strong>{registry?.meta.total ?? "—"}</strong> найдено писем</span>
      <span><strong>{registry?.deadline_timezone_verified ? overdueOnPage : "—"}</strong> просрочено на этой странице</span>
      {!registry?.deadline_timezone_verified ? <span className="edo-incoming-caution">Расчёт просрочки ожидает сверки часового пояса ЭДО</span> : null}
    </div>
    <div className="edo-incoming-controls">
      <label>Поиск по номеру или краткому описанию
        <Input aria-label="Поиск входящих писем" type="search" value={searchInput} maxLength={100} onChange={(event) => {
          setSearchInput(event.target.value); setPage(1);
        }} placeholder="Номер или слова из описания" />
      </label>
      <label>Состояние
        <WorkspaceSelect aria-label="Состояние" value={filter} onChange={(event) => { setFilter(event.target.value as StatusFilter); setPage(1); }}>
          <option value="all">Все состояния</option><option value="unread">Не просмотрено</option>
          <option value="in_progress">В работе</option><option value="completed">Выполнено</option>
          <option value="confirmed">Подтверждено</option>
        </WorkspaceSelect>
      </label>
    </div>
    <div className="edo-incoming-layout">
      <div className="edo-incoming-list" aria-label="Список входящих писем">
        {error ? <WorkspaceNotice tone="error" role="alert" className="edo-incoming-error" actions={<><button type="button" onClick={() => void refreshList()}>Повторить</button></>}>{error}</WorkspaceNotice> : null}
        {loading && !registry ? <LoadingSkeleton layout="custom" label="Загружаем письма…">
          {Array.from({ length: 5 }, (_, index) => <div className="edo-incoming-row" key={index}>
            <span className="edo-incoming-row-head"><SkeletonBlock width="36%" /><SkeletonBlock width="80px" height="22px" /></span>
            <span className="edo-incoming-row-org"><SkeletonBlock width="75%" /></span>
            <span className="edo-incoming-row-desc"><SkeletonBlock width="90%" /></span>
            <span className="edo-incoming-row-foot"><SkeletonBlock width="65%" height="12px" /></span>
          </div>)}
        </LoadingSkeleton> : null}
        {!error && registry?.data.length === 0 ? <p className="edo-incoming-empty">Письма по выбранным условиям не найдены.</p> : null}
        {!error && registry?.data.map((item) => <button type="button" key={item.id}
          className={`edo-incoming-row${selectedId === item.id ? " is-selected" : ""}`}
          data-status={item.status ?? "new"}
          aria-pressed={selectedId === item.id} onClick={() => selectLetter(item.id)}>
          <span className="edo-incoming-row-head"><strong>{item.in_num || interfaceMessage("Письмо № {0}", [item.id])}</strong>
            <span className={`edo-incoming-status status-${item.status ?? "new"}`}>{statusName(item.status)}</span></span>
          <span className="edo-incoming-row-org" title={item.organization || "Организация не указана"}>{item.organization || "Организация не указана"}</span>
          <span className="edo-incoming-row-desc">{item.description || "Краткое описание отсутствует"}</span>
          <span className="edo-incoming-row-foot">{interfaceMessage("Зарегистрировано: {0} · Срок: {1}", [dateLabel(item.in_date), dateLabel(item.deadline)])}
            {item.overdue === true ? <em>Просрочено</em> : null}</span>
        </button>)}
        {registry && !loading && !error ? <nav className="edo-incoming-pages" aria-label="Страницы писем">
          <button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Назад</button>
          <span>{interfaceMessage("Страница {0} из {1}", [page, totalPages])}</span>
          <button type="button" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)}>Далее</button>
        </nav> : null}
      </div>
      <div className="edo-incoming-detail" aria-label="Карточка письма">
        {selectedId === undefined ? <div className="edo-incoming-empty">Выберите письмо, чтобы увидеть содержание и документы.</div> : null}
        {detailLoading ? <LoadingSkeleton layout="form" label="Открываем письмо…" /> : null}
        {detailError ? <WorkspaceNotice tone="error" role="alert" className="edo-incoming-error" actions={<><button type="button" onClick={() => selectedId !== undefined && void refreshDetail(selectedId)}>Повторить</button></>}>{detailError}
          </WorkspaceNotice> : null}
        {letter && !detailLoading ? <>
          <div className="edo-incoming-detail-title"><div><p className="edo-incoming-eyebrow">{interfaceMessage("Входящий № {0}", [letter.in_num || letter.id])}</p>
            <h2>{letter.organization || "Входящее письмо"}</h2></div>
            <span className={`edo-incoming-status status-${letter.status ?? "new"}`}>{statusName(letter.status)}</span></div>
          <dl className="edo-incoming-facts">
            <div><dt>Дата регистрации</dt><dd>{dateLabel(letter.in_date)}</dd></div>
            <div><dt>Исходящий №</dt><dd>{letter.out_num || "Не указан"}</dd></div>
            <div><dt>Регион</dt><dd>{letter.region || "Не указан"}</dd></div>
            <div><dt>Срок</dt><dd>{dateLabel(letter.deadline)}{letter.overdue ? <strong className="edo-incoming-late"> · Просрочено</strong> : null}</dd></div>
            {letter.deadline2 ? <div><dt>Дополнительный срок</dt><dd>{dateLabel(letter.deadline2)}</dd></div> : null}
            {letter.type ? <div><dt>Тип</dt><dd>{letter.type}</dd></div> : null}
          </dl>
          <div className="edo-incoming-section"><h3>Краткая информация</h3><p>{letter.description || "Описание отсутствует."}</p>
            <small>Полный текст хранится в оригинальном документе ниже.</small></div>
          {letter.comment ? <div className="edo-incoming-section"><h3>Примечание ЭДО</h3><p>{letter.comment}</p></div> : null}
          <div className="edo-incoming-section"><h3>Исполнители</h3>
            {letter.assignments.length ? <ol className="edo-incoming-people">{[...letter.assignments].sort((a, b) => a.queue - b.queue).map((assignment) =>
              <li key={assignment.user_id}>{assignment.employee_id
                ? peopleById.get(assignment.employee_id)?.name ?? "Сотрудник Workspace"
                : "Исполнитель ЭДО без привязки к Workspace"}</li>)}</ol>
              : <p>Исполнители не указаны.</p>}</div>
          <div className="edo-incoming-section"><h3>Оригинал и вложения</h3>
            {letter.attachments.length ? <ul className="edo-incoming-files">{letter.attachments.map((attachment) => <li key={attachment.id}>
              <span translate="no">{attachment.name}</span><div>
                {fileViewerKind({fileName: attachment.name, contentType: ""}) !== "unsupported" ? <button type="button" onClick={() => void openAttachment(attachment, true)}>Просмотреть</button> : null}
                <button type="button" onClick={() => void openAttachment(attachment, false)}>Скачать</button>
              </div></li>)}</ul> : <p>Файлов пока нет.</p>}
            </div>
          {letter.result !== null || letter.result_time ? <div className="edo-incoming-section"><h3>Результат выполнения</h3>
            <p>{letter.result || "Без текста результата"}</p><small>{letter.result_time ? interfaceMessage("Отмечено: {0}", [dateLabel(letter.result_time)]) : ""}</small></div> : null}
          {canEdit && (letter.status === null || letter.status === 1) ? <div className="edo-incoming-actions">
            <h3>Действия по письму</h3>
            {assignedIds.has(currentUserId) ? <>
              <label>Передать следующему исполнителю
                <WorkspaceSelect aria-label="Передать следующему исполнителю" value={targetId} disabled={!canAct} onChange={(event) => setTargetId(event.target.value)}>
                  <option value="">Выберите сотрудника</option>
                  {candidates.map((person) => <option translate="no" key={person.id} value={person.id}>{person.name}</option>)}
                </WorkspaceSelect></label>
              <button type="button" className="edo-incoming-secondary" disabled={!canAct || !targetId}
                onClick={() => void applyAction("assign")}>Добавить исполнителя</button>
              <div className="edo-incoming-complete"><label>Результат (необязательно, до 255 символов)
                <textarea value={result} maxLength={255} disabled={!canAct} onChange={(event) => setResult(event.target.value)}
                  placeholder="Кратко опишите выполненную работу" /></label>
                {!confirmComplete ? <button type="button" className="edo-incoming-primary" disabled={!canAct}
                  onClick={() => setConfirmComplete(true)}>Отметить выполненным</button>
                  : <div className="edo-incoming-confirm" role="group" aria-label="Подтверждение выполнения">
                    <p>Выполнение завершит всё письмо для всех исполнителей. Подтверждение руководителем остаётся отдельным этапом.</p>
                    <button type="button" className="edo-incoming-primary" disabled={!canAct}
                      onClick={() => void applyAction("complete")}>Подтвердить выполнение</button>
                    <button type="button" className="edo-incoming-secondary" onClick={() => setConfirmComplete(false)}>Отмена</button>
                  </div>}
              </div>
            </> : <p>Действия доступны только назначенному исполнителю.</p>}
          </div> : null}
          {actionError ? <WorkspaceNotice tone="error" role="alert" className="edo-incoming-error">{actionError}
            {needsReconcile ? <button type="button" onClick={() => void refreshDetail(letter.id)}>Проверить состояние письма</button> : null}</WorkspaceNotice> : null}
        </> : null}
      </div>
    </div>
    {preview && <Suspense fallback={<span role="status">Открываем просмотрщик…</span>}>
      <ExternalFileViewer key={`${preview.letterId}:${preview.file.id}`} attachment={preview.file} onClose={() => setPreview(undefined)}
        images={letter?.id === preview.letterId ? letter.attachments.map((file) => ({ attachment: { id: file.id, fileName: file.name, contentType: "", byteSize: file.size }, caption: letter.description ?? undefined })).filter((item) => fileViewerKind(item.attachment) === "image") : undefined}
        onLoad={loadPreview} onLoadOffice={loadOfficePreview} onDownload={downloadPreview} />
    </Suspense>}
  </section>;
}
