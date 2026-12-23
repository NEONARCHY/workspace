import { useInterfaceMessages } from "./useInterfaceLocale";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { LoadingSkeleton, SkeletonBlock } from "./LoadingSkeleton";
import { Input } from "./WorkspaceInput";
import { WorkspaceSectionHeader } from "./WorkspaceSectionHeader";
import { WorkspaceSelect } from "./WorkspaceSelect";
import { employeeDisplayName, employeeInitials } from "./employee-display-name";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  TelegramAccessPerson,
  TelegramAccessRegistry,
  TelegramBotDescriptor,
  TelegramBotKey,
  WorkspaceDepartment,
} from "@yuksalish/contracts";

import { loadTelegramAccess, saveTelegramAccess } from "./workspace-api";
import { EmployeeScopeSwitch } from "./EmployeeScopeSwitch";
import { employeeScope, type EmployeeScope } from "./employee-scope";

const regions = [
  "Андижон вилояти", "Бухоро вилояти", "Фарғона вилояти", "Жиззах вилояти",
  "Наманган вилояти", "Навоий вилояти", "Қашқадарё вилояти",
  "Қорақалпоғистон Республикаси", "Самарқанд вилояти", "Сирдарё вилояти",
  "Сурхондарё вилояти", "Тошкент шаҳри", "Тошкент вилояти", "Хоразм вилояти",
] as const;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Не удалось выполнить действие. Попробуйте ещё раз.";
}

const PersonAccessRow = memo(function PersonAccessRow({
  person, bots, token, departments, onSaved,
}: {
  readonly person: TelegramAccessPerson;
  readonly bots: readonly TelegramBotDescriptor[];
  readonly token: string;
  readonly departments?: readonly WorkspaceDepartment[];
  readonly onSaved: (person: TelegramAccessPerson) => void;
}) {
  const interfaceMessage = useInterfaceMessages();
  const [telegramId, setTelegramId] = useState(person.telegramId ?? "");
  const [selected, setSelected] = useState<readonly TelegramBotKey[]>(person.botKeys);
  const [hisobotScope, setHisobotScope] = useState<"central" | "hudud">(person.hisobotScope ?? "central");
  const [hisobotRegion, setHisobotRegion] = useState(person.hisobotRegion ?? regions[0]);
  const [reportRequired, setReportRequired] = useState(person.hisobotReportRequired);
  const [managementAccess, setManagementAccess] = useState(person.hisobotManager);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const managedDepartment = departments?.find((department) => department.id === person.departmentId);
  const dirty = telegramId !== (person.telegramId ?? "") ||
    selected.length !== person.botKeys.length ||
    selected.some((key) => !person.botKeys.includes(key)) ||
    (selected.includes("hisobot") && (
      hisobotScope !== (person.hisobotScope ?? "central") ||
      (hisobotScope === "hudud" && hisobotRegion !== person.hisobotRegion) ||
      reportRequired !== person.hisobotReportRequired ||
      managementAccess !== person.hisobotManager
    ));

  const toggle = (key: TelegramBotKey) => {
    setSelected((current) => current.includes(key)
      ? current.filter((item) => item !== key)
      : [...current, key]);
    setError("");
    setNotice("");
  };

  const save = async () => {
    const id = telegramId.trim();
    if (selected.length && !id) {
      setError("Сначала укажите Telegram ID, затем выдайте доступ к ботам.");
      return;
    }
    if (id && !/^[1-9][0-9]{0,15}$/.test(id)) {
      setError("Telegram ID должен содержать от 1 до 16 цифр и не начинаться с нуля.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await saveTelegramAccess(token, person.userId, {
        telegramId: id || null,
        botKeys: selected,
        hisobotScope: selected.includes("hisobot") ? hisobotScope : null,
        hisobotRegion: selected.includes("hisobot") && hisobotScope === "hudud" ? hisobotRegion : null,
        hisobotReportRequired: reportRequired,
        hisobotManager: managementAccess,
        expectedRevision: person.revision,
      });
      setHisobotScope(saved.hisobotScope ?? "central");
      setHisobotRegion(saved.hisobotRegion ?? regions[0]);
      onSaved(saved);
      setNotice(saved.telegramId
        ? "Сохранено. Доступ к подключённым ботам действует сразу."
        : "Telegram ID и доступы удалены.");
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  };

  const initials = employeeInitials(person.fullName);
  return (
    <article className="telegram-access-row" aria-label={`${employeeDisplayName(person.fullName)}, @${person.username}`}>
      <div className="telegram-access-person">
        <span className="telegram-access-avatar" aria-hidden="true">{initials}</span>
        <div className="telegram-access-person-copy">
          <strong>{employeeDisplayName(person.fullName)}</strong>
          <span>@{person.username}{person.jobTitle ? ` · ${person.jobTitle}` : ""}</span>
        </div>
      </div>
      <div className="telegram-access-editor">
        <label className="telegram-access-id-field">
          <span>Telegram ID</span>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={telegramId}
            onChange={(event) => { setTelegramId(event.target.value.trim()); setError(""); setNotice(""); }}
            placeholder="Например, 123456789"
            disabled={busy}
            aria-describedby={`telegram-status-${person.userId}`}
          />
        </label>
        <span
          className={`telegram-access-status ${person.verified ? "is-verified" : ""}`}
          id={`telegram-status-${person.userId}`}
        >
          {person.verified ? "ID действует" : person.telegramId ? "Сохраните ID повторно" : "ID не указан"}
        </span>
      </div>
      <fieldset className="telegram-access-bots" disabled={busy}>
        <legend>Доступ к ботам</legend>
        <div className="telegram-access-bot-grid">
          {bots.map((bot) => (
            <label className="telegram-access-bot" key={bot.key}>
              <input
                type="checkbox"
                checked={selected.includes(bot.key)}
                onChange={() => toggle(bot.key)}
                aria-label={`${bot.label}${bot.connected ? "" : ", интеграция ещё не подключена"}`}
              />
              <span className="telegram-access-bot-mark" aria-hidden="true">✓</span>
              <span>{bot.label}<small>{bot.key === "workspace_notifications" ? "Отдельное разрешение · ЦА и регионы" : bot.connected ? "Подключён" : "Ожидает интеграции"}</small></span>
            </label>
          ))}
        </div>
      </fieldset>
      {selected.includes("workspace_notifications") ? <p>Уведомления Workspace, включая текст личных сообщений, приходят через AI Hisobot со ссылкой на нужный раздел. Рабочая отправка включается отдельно; разрешение не обязывает сдавать отчёты. Сотруднику нужно нажать «Старт» в боте.</p> : null}
      {selected.includes("hisobot") ? <div className="telegram-access-hisobot" aria-label="Настройки AI Hisobot">
        <label>Контур отчётности
          <WorkspaceSelect value={hisobotScope} onChange={(event) => setHisobotScope(event.target.value as "central" | "hudud")} disabled={busy || Boolean(managedDepartment)}>
            <option value="central">Центральный аппарат</option>
            <option value="hudud">Территориальное подразделение</option>
          </WorkspaceSelect>
        </label>
        {managedDepartment ? <p className="telegram-access-scope-note">{interfaceMessage("Контур определяется подразделением «{0}» и обновляется автоматически. Для региона без узнаваемого названия выберите регион ниже.", [managedDepartment.name])}</p> : null}
        {hisobotScope === "hudud" ? <label>Регион
          <WorkspaceSelect value={hisobotRegion} onChange={(event) => setHisobotRegion(event.target.value)} disabled={busy}>
            {regions.map((region) => <option key={region} value={region}>{region}</option>)}
          </WorkspaceSelect>
        </label> : null}
        <label className="telegram-access-hisobot-check"><input type="checkbox" checked={reportRequired} onChange={(event) => setReportRequired(event.target.checked)} disabled={busy} /> Сдаёт ежедневный отчёт</label>
        <label className="telegram-access-hisobot-check"><input type="checkbox" checked={managementAccess} onChange={(event) => setManagementAccess(event.target.checked)} disabled={busy} /> Видит все отчёты</label>
      </div> : null}
      <div className="telegram-access-row-footer">
        <div className="telegram-access-messages" aria-live="polite">
          {error ? <span className="telegram-access-error" role="alert">{error}</span> : null}
          {!error && notice ? <span>{notice}</span> : null}
        </div>
        <div className="telegram-access-actions">
          <button type="button" className="telegram-access-primary" onClick={() => void save()} disabled={!dirty || busy}>
            {busy ? "Подождите…" : "Сохранить"}
          </button>
        </div>
      </div>
    </article>
  );
});

export function TelegramAccessView({ token, departments }: { readonly token: string; readonly departments?: readonly WorkspaceDepartment[] }) {
  const [registry, setRegistry] = useState<TelegramAccessRegistry>();
  const [refreshEpoch, setRefreshEpoch] = useState(0);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<EmployeeScope>("central");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    setLoading(true);
    setError("");
    try {
      const next = await loadTelegramAccess(token, controller.signal);
      if (controller.signal.aborted) return;
      setRegistry(next);
      setRefreshEpoch((current) => current + 1);
    } catch (caught) {
      if (!controller.signal.aborted) setError(errorText(caught));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [token]);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) void refresh(); });
    return () => { active = false; request.current?.abort(); };
  }, [refresh]);
  const index = useMemo(() => (registry?.people ?? []).map(person => ({ person,
    scope: departments ? employeeScope(person.departmentId, departments) : undefined,
    text: `${person.fullName} ${person.username} ${person.jobTitle ?? ""}`.toLocaleLowerCase("ru-RU"),
  })), [registry?.people, departments]);
  const people = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("ru-RU");
    return index.filter(item => (!departments || item.scope === scope) && item.text.includes(needle)).map(item => item.person);
  }, [index, query, departments, scope]);
  const { verified, referentAccess } = useMemo(() => (registry?.people ?? []).reduce((counts, person) => ({
    verified: counts.verified + Number(person.verified),
    referentAccess: counts.referentAccess + Number(person.verified && person.botKeys.includes("ai_referent")),
  }), { verified: 0, referentAccess: 0 }), [registry?.people]);
  const onSaved = useCallback((saved: TelegramAccessPerson) => setRegistry(current => current ? {
    ...current, people: current.people.map(item => item.userId === saved.userId ? saved : item),
  } : current), []);
  return <section className="workspace-view workspace-queue telegram-access-view" aria-labelledby="telegram-access-title">
    <WorkspaceSectionHeader motif="telegram" className="telegram-access-header">
      <div>
        <h1 id="telegram-access-title">Доступ к Telegram-ботам</h1>
        <p>Один Telegram ID сотрудника, отдельное разрешение для каждого бота.</p>
      </div>
      <button type="button" className="telegram-access-secondary" onClick={() => void refresh()} disabled={loading}>
        Обновить список
      </button>
    </WorkspaceSectionHeader>
    {registry ? <div className="telegram-access-overview" aria-label="Состояние привязок">
      <span><strong>{registry.people.length}</strong> действующих сотрудников</span>
      <span><strong>{verified}</strong> с действующим ID</span>
      <span><strong>{referentAccess}</strong> с доступом к AI Referent</span>
    </div> : null}
    <details className="telegram-access-guide"><summary>Как настроить доступ к ботам</summary>
      <p>Укажите Telegram ID и доступ к ботам. Контур AI Hisobot наследуется из подразделения; для сотрудника без подразделения выберите его вручную. Для руководства снимите обязанность сдавать отчёт. Чтобы получать сообщения, сотруднику нужно открыть чат с ботом и нажать «Старт».</p>
    </details>
    <div className="telegram-access-controls">
    <label className="telegram-access-search">
      <span>Найти сотрудника</span>
      <Input aria-label="Поиск сотрудников для Telegram" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Имя, логин или должность" />
    </label>
    {departments ? <EmployeeScopeSwitch value={scope} onChange={setScope} label="Сотрудники с доступом к Telegram-ботам" /> : null}
    </div>
    {error ? <WorkspaceNotice tone="error" className="telegram-access-page-error" role="alert" actions={<><button type="button" onClick={() => void refresh()}>Повторить</button></>}>{error} </WorkspaceNotice> : null}
    {loading && !registry ? <LoadingSkeleton layout="custom" label="Загружаем сотрудников…"><div className="telegram-access-list">
      {Array.from({ length: 4 }, (_, index) => <article className="telegram-access-row" key={index}>
        <div className="telegram-access-person"><SkeletonBlock width="42px" height="42px" circle /><div className="telegram-access-person-copy ws-skeleton-copy"><SkeletonBlock width="85%" /><SkeletonBlock width="65%" height="12px" /></div></div>
        <div className="telegram-access-editor ws-skeleton-copy"><SkeletonBlock width="90px" /><SkeletonBlock height="38px" /><SkeletonBlock width="80px" height="20px" /></div>
        <div className="telegram-access-bots"><SkeletonBlock width="110px" /><div className="telegram-access-bot-grid">{Array.from({ length: 2 }, (_, bot) => <div className="telegram-access-bot" key={bot}><SkeletonBlock width="24px" height="24px" /><div className="ws-skeleton-copy"><SkeletonBlock width="90%" /><SkeletonBlock width="60%" height="12px" /></div></div>)}</div></div>
        <div className="telegram-access-row-footer"><span /><SkeletonBlock width="110px" height="34px" /></div>
      </article>)}
    </div></LoadingSkeleton> : null}
    {registry ? <div className="telegram-access-list" aria-label="Сотрудники и доступ к ботам">
      {people.length ? people.map((person) => <PersonAccessRow
        key={`${person.userId}:${refreshEpoch}`}
        person={person}
        bots={registry.bots}
        token={token}
        departments={departments}
        onSaved={onSaved}
      />) : <p className="telegram-access-empty">По этому запросу сотрудников нет.</p>}
    </div> : null}
  </section>;
}
