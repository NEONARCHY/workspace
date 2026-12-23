import { useInterfaceMessages } from "./useInterfaceLocale";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { SkeletonBlock, SkeletonTableRows } from "./LoadingSkeleton";
import { memo, useCallback, useEffect, useRef, useState, type RefObject } from "react";

import type {
  AIReferentIncomingLetter,
  AIReferentIncomingRegistry,
} from "@yuksalish/contracts";
import { Button } from "@fluentui/react-components";
import {
  ArrowClockwise20Regular,
  ArrowDownload20Regular,
  MailInbox20Regular,
  Warning20Regular,
} from "@fluentui/react-icons";

import {
  downloadAIReferentJournal,
  loadAIReferentIncomingRegistry,
} from "./workspace-api";
import { AIReferentFiles } from "./AIReferentFiles";
import { AIReferentGooeySearch } from "./AIReferentGooeySearch";
import { AIReferentPagination } from "./AIReferentPagination";
import { AIReferentToolbarActions } from "./AIReferentToolbarActions";

interface AIReferentIncomingRegisterProps {
  readonly token: string;
  readonly focusLetterId?: string;
  readonly toolbarTarget?: HTMLElement | null;
}

type IncomingFilter = "all" | "registered" | "attention" | "attachments";

const attentionStatuses = new Set(["failed", "completed_with_errors", "needs_review"]);

function statusLabel(letter: AIReferentIncomingLetter): string {
  const labels: Readonly<Record<string, string>> = {
    platform_submitted: "Зарегистрировано",
    submitted: "Зарегистрировано",
    completed: "Завершено",
    dry_run_completed: "Обработано без платформы",
    needs_review: "Нужна проверка",
    duplicate: "Дубликат",
    failed: "Ошибка",
    completed_with_errors: "Есть ошибки",
  };
  return labels[letter.status] ?? letter.status;
}

const dateTimeFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});

function dateTime(value?: string | null): string {
  if (!value) return "—";
  return dateTimeFormatter.format(new Date(value));
}

function isAttention(letter: AIReferentIncomingLetter): boolean {
  return attentionStatuses.has(letter.status) || Boolean(letter.errorMessage);
}

function fileCountLabel(count: number): string {
  const end = count % 10;
  const teen = count % 100 >= 11 && count % 100 <= 14;
  return `${count} ${!teen && end === 1 ? "файл" : !teen && end >= 2 && end <= 4 ? "файла" : "файлов"}`;
}

export function AIReferentIncomingRegister({ token, focusLetterId, toolbarTarget }: AIReferentIncomingRegisterProps) {
  const interfaceMessage = useInterfaceMessages();
  const [registry, setRegistry] = useState<AIReferentIncomingRegistry>();
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<IncomingFilter>("all");
  const [page, setPage] = useState(0);
  const requestSequence = useRef(0);
  const pendingRead = useRef<{ key: string; controller: AbortController; promise: Promise<void> } | undefined>(undefined);
  const focusedRow = useRef<HTMLTableRowElement>(null);
  const hasFocused = useRef(false);
  useEffect(() => {
    if (!loading && focusedRow.current && !hasFocused.current) {
      hasFocused.current = true;
      focusedRow.current.scrollIntoView?.({ block: "center" });
      focusedRow.current.focus({ preventScroll: true });
    }
  }, [loading, registry]);
  const selectFilter = (next: IncomingFilter) => { setPage(0); setFilter(next); };

  const refresh = useCallback(async (search = "", quiet = false) => {
    const key = JSON.stringify([token, search, filter, page]);
    if (quiet && pendingRead.current?.key === key) return pendingRead.current.promise;
    pendingRead.current?.controller.abort();
    const controller = new AbortController();
    const sequence = ++requestSequence.current;
    const entry = { key, controller, promise: Promise.resolve() }; pendingRead.current = entry;
    if (!quiet) { setLoading(true); setError(""); }
    entry.promise = (async () => { try {
      const next = await loadAIReferentIncomingRegistry(token, { query: search, category: filter, offset: page * 100 }, controller.signal);
      if (sequence === requestSequence.current) { setError(""); setRegistry(previous => {
        // Poll/search responses contain fresh objects even when every row is unchanged.
        // Compare all fields, not only revision: resolved employee names can change too.
        const sameRows = previous?.letters.length === next.letters.length && previous.letters.every((letter, index) => {
          const candidate = next.letters[index]!;
          return Object.keys(letter).length === Object.keys(candidate).length
            && Object.entries(letter).every(([key, value]) => Object.is(candidate[key as keyof AIReferentIncomingLetter], value));
        });
        return sameRows ? { ...next, letters: previous.letters } : next;
      }); }
    } catch (reason) {
      if (!controller.signal.aborted && sequence === requestSequence.current) {
        setError(reason instanceof Error ? reason.message : "Не удалось загрузить входящие письма.");
      }
    } finally {
      if (pendingRead.current === entry) pendingRead.current = undefined;
      if (sequence === requestSequence.current) setLoading(false);
    } })();
    return entry.promise;
  }, [token, filter, page]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh(query); }, query ? 250 : 0);
    const poll = window.setInterval(() => { if (!document.hidden) void refresh(query, true); }, 15000);
    const visibility = () => { if (!document.hidden) void refresh(query, true); else { pendingRead.current?.controller.abort(); pendingRead.current = undefined; requestSequence.current += 1; } };
    document.addEventListener("visibilitychange", visibility);
    return () => { window.clearTimeout(timer); window.clearInterval(poll); requestSequence.current += 1; pendingRead.current?.controller.abort(); pendingRead.current = undefined; document.removeEventListener("visibilitychange", visibility); };
  }, [query, refresh]);

  const letters = registry?.letters ?? [];
  const syncLabel = registry?.lastSyncAt
    ? interfaceMessage("Последняя синхронизация: {0}{1}", [dateTime(registry.lastSyncAt), registry.journal.updatedAt ? ` · Excel: ${dateTime(registry.journal.updatedAt)}` : ""])
    : "Робот ещё не синхронизировался с Workspace";

  const downloadJournal = async () => {
    if (!registry?.journal.available || downloading) return;
    setDownloading(true);
    setError("");
    try {
      const blob = await downloadAIReferentJournal(token);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = registry.journal.fileName ?? "register.xlsx";
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось скачать Excel-журнал.");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="ai-incoming-register ai-referent-page">
      <section className="ai-referent-summary" aria-label="Сводка входящих писем">
        <button type="button" className="primary" aria-pressed={filter === "registered"} onClick={() => selectFilter("registered")}>
          <span>Зарегистрировано</span><strong>{registry ? registry.registeredCount : <SkeletonBlock width="32px" height="1em" />}</strong>
          <small>Письма, внесённые роботом в платформу</small>
        </button>
        <button type="button" aria-pressed={filter === "all"} onClick={() => selectFilter("all")}>
          <strong>{registry ? registry.totalCount : <SkeletonBlock width="32px" height="1em" />}</strong><span>всего входящих</span>
        </button>
        <button type="button" aria-pressed={filter === "attention"} onClick={() => selectFilter("attention")}>
          <strong>{registry ? registry.attentionCount : <SkeletonBlock width="32px" height="1em" />}</strong><span>требуют внимания</span>
        </button>
        <button type="button" aria-pressed={filter === "attachments"} onClick={() => selectFilter("attachments")}>
          <strong>{registry ? registry.withAttachmentsCount : <SkeletonBlock width="32px" height="1em" />}</strong><span>с вложениями</span>
        </button>
      </section>

      <div className="ai-referent-toolbar ai-incoming-toolbar">
        <AIReferentGooeySearch
          ariaLabel="Поиск входящих писем"
          placeholder="Номер, организация, тема или ответственный"
          value={query}
          onValueChange={(value) => { setPage(0); setQuery(value); }}
        />
        <AIReferentToolbarActions target={toolbarTarget}>
          <Button
            appearance="secondary"
            icon={<ArrowDownload20Regular />}
            title="Скачать Excel-журнал"
            disabled={!registry?.journal.available || downloading}
            onClick={() => void downloadJournal()}
          >
            {downloading ? "Скачиваем…" : "Excel-журнал"}
          </Button>
          <Button
            appearance="subtle"
            icon={<ArrowClockwise20Regular />}
            title="Обновить входящие письма"
            disabled={loading}
            onClick={() => void refresh(query)}
          >
            Обновить
          </Button>
        </AIReferentToolbarActions>
      </div>

      <div className="ai-referent-list-bar">
        <div className="ai-incoming-sync-line" aria-live="polite" title={syncLabel}>
          <span className={registry?.lastSyncAt ? "online" : "offline"} aria-hidden="true" />
          {syncLabel}
        </div>
        <AIReferentPagination label="Страницы входящих писем" page={page} found={registry?.filteredCount ?? 0}
          loading={loading} hasNext={(page + 1) * 100 < (registry?.filteredCount ?? 0)} onPageChange={setPage} />
      </div>

      {error ? <WorkspaceNotice tone="error" className="ai-referent-feedback" role="alert">{error}</WorkspaceNotice> : null}
      {registry && !error && letters.length === 0 ? (
        <div className="ai-referent-empty">
          <MailInbox20Regular />
          <h2>{query || filter !== "all" ? "По этому запросу писем нет" : "Входящих писем пока нет"}</h2>
          <p>{query || filter !== "all" ? "Попробуйте изменить поиск или фильтр." : "После синхронизации записи робота появятся здесь автоматически."}</p>
        </div>
      ) : null}
      {letters.length > 0 || loading && !registry ? (
        <div className="ai-incoming-table-wrap" role="region" aria-label="Реестр входящих писем" tabIndex={0} aria-busy={loading} data-skeleton-frame={loading && !registry || undefined}>
          <table className="ai-incoming-table">
            <thead>
              <tr>
                <th scope="col">Входящий №</th>
                <th scope="col">Отправитель и тема</th>
                <th scope="col">Документы</th>
                <th scope="col">Статус</th>
              </tr>
            </thead>
            {loading && !registry ? <SkeletonTableRows columns={4} rows={7} label="Загружаем входящие письма" /> : <IncomingLetterRows
              letters={letters} token={token} focusLetterId={focusLetterId} focusedRow={focusedRow} />}
          </table>
        </div>
      ) : null}
    </div>
  );
}

// Search text, loading and toolbar focus must not rebuild the loaded file dialogs/rows.
const IncomingLetterRows = memo(function IncomingLetterRows({ letters, token, focusLetterId, focusedRow }: {
  readonly letters: readonly AIReferentIncomingLetter[];
  readonly token: string;
  readonly focusLetterId?: string;
  readonly focusedRow: RefObject<HTMLTableRowElement | null>;
}) {
  const interfaceMessage = useInterfaceMessages();
  return <tbody>
    {letters.map((letter) => (
      <tr key={letter.id} ref={letter.id === focusLetterId ? focusedRow : undefined}
        tabIndex={letter.id === focusLetterId ? -1 : undefined}
        aria-label={letter.id === focusLetterId ? "Выбранное входящее письмо" : undefined}
        className={`${isAttention(letter) ? "needs-attention" : ""} ${letter.id === focusLetterId ? "is-focused" : ""}`}>
        <td>
          <strong>{letter.platformIncomingNumber || `№ ${letter.sequenceNumber}`}</strong>
          <small>{dateTime(letter.receivedAt)} · {letter.source === "webmail" ? "Webmail" : "E-XAT"}</small>
          {letter.senderLetterNumber ? <small title={letter.senderLetterNumber}>{interfaceMessage("Исх. {0}", [letter.senderLetterNumber])}</small> : null}
        </td>
        <td className="ai-incoming-subject">
          <strong>{letter.subject || "Без темы"}</strong>
          <small>{interfaceMessage("{0} · Ответственный: {1}", [letter.senderOrganization || letter.senderPerson || "Отправитель не определён", letter.responsibleUserName ?? (letter.responsibleDisplayName || "не назначен")])}</small>
        </td>
        <td>
          <AIReferentFiles token={token} kind="incoming" ownerId={letter.id}
            triggerLabel={fileCountLabel(letter.attachmentsCount)}
            letterLabel={`${letter.platformIncomingNumber || letter.sequenceNumber} — ${letter.subject || "Без темы"}`} />
          {letter.mainDocumentFilename ? <small title={letter.mainDocumentFilename}>{letter.mainDocumentFilename}</small> : null}
        </td>
        <td>
          <span className={`ai-incoming-status status-${isAttention(letter) ? "attention" : "ok"}`}>
            {isAttention(letter) ? <Warning20Regular /> : null}{statusLabel(letter)}
          </span>
          {letter.errorMessage ? <small title={letter.errorMessage}>{letter.errorMessage}</small> : null}
        </td>
      </tr>
    ))}
  </tbody>;
});
