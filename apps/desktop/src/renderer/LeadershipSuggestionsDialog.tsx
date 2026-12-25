import { useInterfaceMessages } from "./useInterfaceLocale";
import { Button, Checkbox, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Spinner, Textarea } from "@fluentui/react-components";
import { ArrowLeft20Regular, Dismiss20Regular, Search20Regular, Send20Regular } from "@fluentui/react-icons";
import { useEffect, useState } from "react";
import type { LeadershipSuggestion, LeadershipSuggestionAccess, LeadershipSuggestionPage, WorkspacePerson } from "@yuksalish/contracts";
import { formatRussianDateTime } from "./date-time-format";
import { SlidingSegmented } from "./SlidingSegmented";
import { WorkspaceNotice } from "./WorkspaceNotice";
import {
  loadLeadershipSuggestion, loadLeadershipSuggestionAccess, loadLeadershipSuggestions,
  saveLeadershipSuggestionRecipients, sendLeadershipSuggestion,
} from "./workspace-api";
import { WorkspaceDialog as Dialog } from "./WorkspaceDialog";
import "./leadership-suggestions.css";

type View = "compose" | "inbox" | "recipients";

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function SuggestionSender({ token, canSend }: { readonly token: string; readonly canSend: boolean }) {
  const [body, setBody] = useState("");
  const [anonymous, setAnonymous] = useState(true);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; text: string }>();

  const submit = async () => {
    setPending(true);
    setFeedback(undefined);
    try {
      await sendLeadershipSuggestion(token, body.trim(), anonymous);
      setBody("");
      setAnonymous(true);
      setFeedback({ tone: "success", text: "Предложение отправлено." });
    } catch (error) {
      setFeedback({ tone: "error", text: errorMessage(error, "Не удалось отправить предложение.") });
    } finally {
      setPending(false);
    }
  };

  return <form className="suggestions-form" onSubmit={(event) => {
    event.preventDefault();
    if (canSend && body.trim() && !pending) void submit();
  }}>
    {!canSend && <WorkspaceNotice tone="info">Администратор ещё не назначил получателей.</WorkspaceNotice>}
    <Field label="Сообщение">
      <Textarea value={body} onChange={(_, data) => setBody(data.value)} maxLength={4000} rows={6}
        disabled={pending} placeholder="Что вы хотите предложить руководству?" />
    </Field>
    <Checkbox label="Отправить анонимно" checked={anonymous} disabled={pending}
      onChange={(_, data) => setAnonymous(data.checked === true)} />
    <p className="suggestions-muted">{anonymous
      ? "Ваше имя и должность не сохраняются. Если хотите сохранить анонимность, не указывайте их в сообщении."
      : "Получатели увидят ваше имя и должность."}</p>
    {feedback && <WorkspaceNotice tone={feedback.tone} role={feedback.tone === "error" ? "alert" : "status"}>
      {feedback.text}
    </WorkspaceNotice>}
    <div className="suggestions-actions">
      <Button type="submit" appearance="primary" icon={<Send20Regular />} disabled={!canSend || !body.trim() || pending}>
        {pending ? "Отправляем…" : "Отправить"}
      </Button>
    </div>
  </form>;
}

function SuggestionInbox({ token, initialId }: { readonly token: string; readonly initialId?: string }) {
  const [selected, setSelected] = useState(initialId);
  const [detail, setDetail] = useState<LeadershipSuggestion>();
  const [page, setPage] = useState<LeadershipSuggestionPage>();
  const [before, setBefore] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    if (selected) {
      void loadLeadershipSuggestion(token, selected, controller.signal)
        .then(setDetail)
        .catch((reason: unknown) => {
          if (!controller.signal.aborted) setError(errorMessage(reason, "Не удалось открыть предложение."));
        });
    } else {
      void loadLeadershipSuggestions(token, before, controller.signal)
        .then(setPage)
        .catch((reason: unknown) => {
          if (!controller.signal.aborted) setError(errorMessage(reason, "Не удалось загрузить предложения."));
        });
    }
    return () => controller.abort();
  }, [token, selected, before, revision]);

  function show(id?: string) {
    setError("");
    setDetail(undefined);
    setSelected(id);
  }

  function showPage(cursor?: string) {
    setBefore(cursor);
    setPage(undefined);
    setError("");
  }

  return <div className="suggestions-form">
    {selected && <Button className="suggestions-back" appearance="subtle" icon={<ArrowLeft20Regular />}
      onClick={() => show()}>К предложениям</Button>}
    {error ? <WorkspaceNotice tone="error" role="alert" actions={
      <Button onClick={() => { setError(""); setRevision((current) => current + 1); }}>Повторить</Button>
    }>{error}</WorkspaceNotice> : selected ? (
      detail ? <article className="suggestion-detail">
        <SuggestionMeta suggestion={detail} />
        <p className="suggestion-body">{detail.body}</p>
      </article> : <Spinner label="Открываем предложение…" />
    ) : page ? <>
      {page.items.length ? <ul className="suggestion-list">{page.items.map((suggestion) =>
        <li key={suggestion.id}>
          <button type="button" className="suggestion-row" onClick={() => show(suggestion.id)}>
            <SuggestionMeta suggestion={suggestion} />
            <span className="suggestion-preview">{suggestion.body}</span>
          </button>
        </li>
      )}</ul> : <p className="suggestions-muted">Входящих предложений пока нет.</p>}
      {(before || page.nextBefore) && <div className="suggestions-actions">
        {before && <Button onClick={() => showPage()}>К новым</Button>}
        {page.nextBefore && <Button onClick={() => showPage(page.nextBefore ?? undefined)}>Ранее</Button>}
      </div>}
    </> : <Spinner label="Загружаем предложения…" />}
  </div>;
}

function SuggestionMeta({ suggestion }: { readonly suggestion: LeadershipSuggestion }) {
  return <span className="suggestion-meta">
    <span><strong>{suggestion.authorName ?? "Анонимно"}</strong>
      {suggestion.authorPosition && <small>{suggestion.authorPosition}</small>}</span>
    <time dateTime={suggestion.createdAt}>{formatRussianDateTime(new Date(suggestion.createdAt), {
      day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
    })}</time>
  </span>;
}

function RecipientSettings({ token, people, recipientIds, onSaved }: {
  readonly token: string;
  readonly people: readonly WorkspacePerson[];
  readonly recipientIds: readonly string[];
  readonly onSaved: (ids: readonly string[]) => void;
}) {
  const interfaceMessage = useInterfaceMessages();
  const [selected, setSelected] = useState(() => new Set(recipientIds));
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(30);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; text: string }>();
  const needle = query.trim().toLocaleLowerCase();
  const choices = people.filter((person) => (person.status == null || person.status === "active")
    && `${person.name} ${person.jobTitle ?? ""}`.toLocaleLowerCase().includes(needle));
  const changed = selected.size !== recipientIds.length || recipientIds.some((id) => !selected.has(id));

  const save = async () => {
    setPending(true);
    setFeedback(undefined);
    try {
      const ids = await saveLeadershipSuggestionRecipients(token, [...selected]);
      onSaved(ids);
      setFeedback({ tone: "success", text: "Получатели сохранены." });
    } catch (error) {
      setFeedback({ tone: "error", text: errorMessage(error, "Не удалось сохранить получателей.") });
    } finally {
      setPending(false);
    }
  };

  return <div className="suggestions-form">
    <p className="suggestions-muted">Выбранные сотрудники будут получать новые предложения. Уже доставленные сообщения останутся у прежних получателей.</p>
    <Input aria-label="Найти сотрудника" contentBefore={<Search20Regular />} placeholder="Имя или должность"
      value={query} onChange={(_, data) => { setQuery(data.value); setVisibleCount(30); }} />
    <p className="suggestions-muted">{interfaceMessage("Выбрано {0}", [selected.size])}</p>
    {choices.length === 0 && <p className="suggestions-muted">Сотрудники не найдены.</p>}
    <div className="suggestions-people">{choices.slice(0, visibleCount).map((person) =>
      <Checkbox key={person.id} disabled={pending} checked={selected.has(person.id)}
        label={<span>{person.name}{person.jobTitle && <small>{person.jobTitle}</small>}</span>}
        onChange={(_, data) => {
          setSelected((current) => {
            const next = new Set(current);
            if (data.checked) next.add(person.id);
            else next.delete(person.id);
            return next;
          });
          setFeedback(undefined);
        }} />,
    )}</div>
    {choices.length > visibleCount && <Button className="suggestions-back" onClick={() => setVisibleCount((count) => count + 30)}>Показать ещё</Button>}
    {feedback && <WorkspaceNotice tone={feedback.tone} role={feedback.tone === "error" ? "alert" : "status"}>
      {feedback.text}
    </WorkspaceNotice>}
    <div className="suggestions-actions">
      <Button appearance="primary" disabled={!changed || pending} onClick={() => void save()}>
        {pending ? "Сохраняем…" : "Сохранить получателей"}
      </Button>
    </div>
  </div>;
}

export default function LeadershipSuggestionsDialog({ token, people, initialId, onClose }: {
  readonly token: string;
  readonly people: readonly WorkspacePerson[];
  readonly initialId?: string;
  readonly onClose: () => void;
}) {
  const [view, setView] = useState<View>(initialId ? "inbox" : "compose");
  const [access, setAccess] = useState<LeadershipSuggestionAccess>();
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void loadLeadershipSuggestionAccess(token, controller.signal)
      .then(setAccess)
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(reason, "Не удалось открыть раздел."));
      });
    return () => controller.abort();
  }, [token, revision]);
  const tabs: { id: View; label: string }[] = [{ id: "compose", label: "Написать" }];
  if (access?.canReadInbox) tabs.push({ id: "inbox", label: "Входящие" });
  if (access?.recipientIds) tabs.push({ id: "recipients", label: "Получатели" });
  const active = tabs.some((tab) => tab.id === view) ? view : "compose";

  return <Dialog open onOpenChange={(_, data) => { if (!data.open) onClose(); }}>
    <DialogSurface className="leadership-suggestions">
      <DialogBody>
        <DialogTitle action={<Button aria-label="Закрыть" appearance="subtle" icon={<Dismiss20Regular />} onClick={onClose} />}>
          Предложения руководству
        </DialogTitle>
        <DialogContent className="suggestions-content">
          {error ? <WorkspaceNotice tone="error" role="alert" actions={
            <Button onClick={() => { setError(""); setRevision((current) => current + 1); }}>Повторить</Button>
          }>{error}</WorkspaceNotice> : access ? <>
            {tabs.length > 1 && <SlidingSegmented className="suggestions-tabs" role="group" aria-label="Предложения руководству">
              {tabs.map((tab) => <button key={tab.id} type="button" className={tab.id === active ? "active" : ""}
                aria-pressed={tab.id === active} onClick={() => setView(tab.id)}>{tab.label}</button>)}
            </SlidingSegmented>}
            {active === "compose" && <SuggestionSender token={token} canSend={access.canSend} />}
            {active === "inbox" && <SuggestionInbox token={token} initialId={initialId} />}
            {active === "recipients" && access.recipientIds && <RecipientSettings token={token} people={people}
              recipientIds={access.recipientIds} onSaved={(ids) => {
                setAccess({ ...access, canSend: ids.length > 0, recipientIds: ids });
                setRevision((current) => current + 1);
              }} />}
          </> : <Spinner label="Загружаем раздел…" />}
        </DialogContent>
      </DialogBody>
    </DialogSurface>
  </Dialog>;
}
