import { useInterfaceMessages } from "./useInterfaceLocale";
import { useEffect, useRef, useState } from "react";
import type { AIReferentRecipient, AIReferentRecipientRegistry } from "@yuksalish/contracts";
import { Briefcase20Regular, Building20Regular, Document20Regular, Globe20Regular, PeopleTeam20Regular } from "@fluentui/react-icons";
import { Input } from "./WorkspaceInput";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { loadAIReferentRecipients } from "./workspace-api";

const categories = [
  ["", "Все"],
  ["ministries", "Министерства"],
  ["agencies", "Агентства"],
  ["committees", "Комитеты"],
  ["international", "Международные"],
  ["other", "Другие"],
] as const;

const pageSize = 30;

function categoryIcon(categoryKey: string) {
  switch (categoryKey) {
    case "ministries": return <Building20Regular />;
    case "agencies": return <Briefcase20Regular />;
    case "committees": return <PeopleTeam20Regular />;
    case "international": return <Globe20Regular />;
    default: return <Document20Regular />;
  }
}

interface RecipientPickerProps {
  readonly token: string;
  readonly addedAddresses: ReadonlySet<string>;
  readonly disabled: boolean;
  readonly onAdd: (recipient: AIReferentRecipient, address: string) => void;
}

export function AIReferentRecipientPicker({ token, addedAddresses, disabled, onAdd }: RecipientPickerProps) {
  const interfaceMessage = useInterfaceMessages();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<AIReferentRecipientRegistry | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const pageRequested = useRef(false);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      pageRequested.current = true;
      setLoading(true);
      setError("");
      void loadAIReferentRecipients(token, { query, category, offset, limit: pageSize })
        .then((data) => {
          if (!active) return;
          setResult((current) => offset === 0 || !current ? data : {
            ...data,
            entries: [...current.entries, ...data.entries.filter((entry) => !current.entries.some((loaded) => loaded.id === entry.id))],
          });
        })
        .catch(() => {
          if (active) setError("Не удалось загрузить адресную книгу. Можно повторить или ввести адрес вручную.");
        })
        .finally(() => { if (active) { pageRequested.current = false; setLoading(false); } });
    }, query ? 180 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [token, query, category, offset, retry]);

  const changeQuery = (value: string) => { setQuery(value); setOffset(0); setResult(null); };
  const changeCategory = (value: string) => {
    if (value === category) return;
    setCategory(value);
    setOffset(0);
    setResult(null);
  };
  const loadNextPage = (element: HTMLDivElement) => {
    if (pageRequested.current || error || !result || result.entries.length >= result.totalCount) return;
    if (element.scrollHeight - element.scrollTop - element.clientHeight > 60) return;
    pageRequested.current = true;
    setOffset(result.entries.length);
  };

  return <section className="ai-referent-recipient-picker" aria-label="Адресная книга">
    <label className="ai-referent-picker-search">Поиск адресата
      <Input value={query} disabled={disabled} onChange={(_, data) => changeQuery(data.value)}
        autoComplete="off" placeholder="Организация или адрес" />
    </label>
    <div className="ai-referent-picker-categories" role="group" aria-label="Категории организаций">
      {categories.map(([key, label]) => (
        <button key={key} type="button" disabled={disabled} aria-pressed={category === key} onClick={() => changeCategory(key)}>{label}</button>
      ))}
    </div>
    <div className="ai-referent-picker-results" role="region" aria-label="Результаты поиска"
      aria-busy={loading} tabIndex={0} onScroll={(event) => loadNextPage(event.currentTarget)}>
      {!loading && error ? <div className="ai-referent-picker-message" role="alert">{error} <button type="button" disabled={disabled} onClick={() => setRetry((value) => value + 1)}>Повторить</button></div> : null}
      {!loading && !error && result?.updatedAt === null ? <div className="ai-referent-picker-message">Справочник ещё не синхронизирован с ПК референта.</div> : null}
      {!loading && !error && result?.updatedAt && !result.entries.length ? <div className="ai-referent-picker-message">По этому запросу адресатов нет.</div> : null}
      {result?.entries.flatMap((entry) => entry.addresses.length ? entry.addresses.map((address) => {
        const added = addedAddresses.has(address.trim().toLowerCase());
        return <button className="ai-referent-picker-result" type="button" key={JSON.stringify([entry.id, address])}
          disabled={disabled} aria-disabled={added || undefined}
          aria-label={added ? interfaceMessage("{0}, {1}, добавлен", [entry.name, address]) : interfaceMessage("Добавить {0}, {1}", [entry.name, address])}
          onClick={() => { if (!added) onAdd(entry, address); }}>
          <span className="ai-referent-picker-result-mark" aria-hidden="true">{categoryIcon(entry.categoryKey)}</span>
          <span className="ai-referent-picker-result-label"><strong>{entry.name}</strong><small>{address}</small></span>
          <em aria-hidden="true">{added ? "Добавлен" : "Добавить"}</em>
        </button>;
      }) : [
        <div className="ai-referent-picker-result" key={entry.id}>
          <span className="ai-referent-picker-result-mark" aria-hidden="true">{categoryIcon(entry.categoryKey)}</span>
          <span className="ai-referent-picker-result-label"><strong>{entry.name}</strong><small>Адрес пока не настроен</small></span>
        </div>,
      ])}
      {loading ? <LoadingSkeleton layout="rows" rows={3} label="Загружаем адресатов…" /> : null}
    </div>
    {result?.updatedAt ? <small className="ai-referent-picker-count">
      {interfaceMessage("{0} из {1}", [result.entries.length, result.totalCount])}
    </small> : null}
  </section>;
}
