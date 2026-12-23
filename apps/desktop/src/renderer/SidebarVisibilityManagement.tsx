import { useInterfaceMessages } from "./useInterfaceLocale";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DirectoryBootstrap, NavigationKey, SidebarVisibility, WorkspacePerson } from "@yuksalish/contracts";
import { Button, Checkbox, DialogSurface, Field } from "@fluentui/react-components";
import { Dismiss20Regular, Navigation24Regular, Search20Regular } from "@fluentui/react-icons";
import { Input } from "./WorkspaceInput";
import { useTabFocusMode } from "./useTabFocusMode";
import "./admin-management-iteration-14.css";
import { PersonPicker } from "./PersonPicker";
import { WorkspaceDialog as Dialog } from "./WorkspaceDialog";
import { fallbackModules } from "./module-catalog";
import { loadSidebarVisibility, saveSidebarVisibility } from "./workspace-api";

const sections: readonly { key: NavigationKey; label: string }[] = [
  ...fallbackModules.flatMap((item) => item.key === "assistant" || item.key === "projects" ? [] : [{ key: item.key, label: item.label.ru }]),
  { key: "notifications", label: "Уведомления" },
];

export function SidebarVisibilityManagement({ token, directory, currentUser, initialUserId, onClose }: {
  readonly token: string; readonly directory: DirectoryBootstrap; readonly currentUser: WorkspacePerson;
  readonly initialUserId?: string; readonly onClose: () => void;
}) {
  const interfaceMessage = useInterfaceMessages();
  useTabFocusMode();
  const people: WorkspacePerson[] = useMemo(() => directory.employees
    .filter((employee) => employee.role !== "superadmin" || currentUser.role === "superadmin")
    .map((employee) => ({ id: employee.id, username: employee.username, name: employee.name,
      role: employee.role, departmentId: employee.departmentId, jobTitle: employee.jobTitle,
      initials: employee.name.split(" ").map((part) => part[0]).slice(0, 2).join(""), color: "brand" })), [directory.employees, currentUser.role]);
  const [userId, setUserId] = useState(() => people.find((person) => person.id === initialUserId)?.id ?? people[0]?.id ?? "");
  const [saved, setSaved] = useState<SidebarVisibility>();
  const [hidden, setHidden] = useState<readonly NavigationKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const hiddenKeys = useMemo(() => new Set(hidden), [hidden]);
  const matchingSections = sections.filter((section) => section.label.toLocaleLowerCase("ru").includes(query.trim().toLocaleLowerCase("ru")));
  const formRef = useRef<HTMLFormElement>(null);
  const restoreSaveFocus = useRef(false);
  useEffect(() => {
    if (busy || !restoreSaveFocus.current) return;
    restoreSaveFocus.current = false;
    const selector = error ? 'button[type="submit"]' : 'button[data-close-menu-settings]';
    formRef.current?.querySelector<HTMLButtonElement>(selector)?.focus({ preventScroll: true });
  }, [busy, error, notice]);
  const selectEmployee = (id: string) => {
    setUserId(id); setSaved(undefined); setHidden([]); setError(""); setNotice(""); setLoading(!!id);
  };
  const reload = () => {
    setSaved(undefined); setLoading(true); setError(""); setNotice(""); setAttempt((value) => value + 1);
  };
  useEffect(() => {
    if (!userId) return;
    let active = true;
    void loadSidebarVisibility(token, userId).then((value) => {
      if (active) { setSaved(value); setHidden(value.hiddenKeys); }
    }).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : "Не удалось загрузить меню сотрудника");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, userId, attempt]);
  const changed = saved?.userId === userId && (hidden.length !== saved.hiddenKeys.length || hidden.some((key) => !saved.hiddenKeys.includes(key)));
  const save = async () => {
    if (!saved || busy || !changed) return;
    restoreSaveFocus.current = true;
    setBusy(true); setError(""); setNotice("");
    try {
      const value = await saveSidebarVisibility(token, userId, hidden, saved.revision);
      setSaved(value); setHidden(value.hiddenKeys); setNotice("Меню сохранено. Изменения применяются на устройствах сотрудника.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось сохранить меню. Повторите попытку.");
    } finally { setBusy(false); }
  };
  return <Dialog open onOpenChange={(_, data) => { if (!data.open && !busy && data.type === "escapeKeyDown") onClose(); }}><DialogSurface className="sidebar-visibility-dialog" aria-label="Настройка меню сотрудника"><form ref={formRef} className="sidebar-visibility-management" aria-label="Меню сотрудника" onSubmit={(event) => { event.preventDefault(); void save(); }} aria-busy={busy || loading}>
    <header><span className="sidebar-visibility-icon" aria-hidden="true"><Navigation24Regular /></span><div><h2>Меню сотрудника</h2><p>Оставьте в боковом меню только нужные разделы.</p></div><Button type="button" appearance="subtle" icon={<Dismiss20Regular />} aria-label="Закрыть настройку меню" data-close-menu-settings disabled={busy} onClick={onClose} /></header>
    <div className="sidebar-visibility-scroll">
      <Field label="Сотрудник"><PersonPicker token={token} people={people} departments={directory.departments} value={userId} label="Сотрудник для настройки меню" disabled={busy} onChange={selectEmployee} /></Field>
      <p className="sidebar-visibility-explanation">Скрытие кнопок не меняет права. Ограничения задаются в «Права модулей». Настройки профиля всегда доступны.</p>
      {loading && userId ? <LoadingSkeleton layout="rows" rows={6} label="Загружаем меню" /> : saved?.userId === userId ? <>
        <div className="sidebar-visibility-list-head"><strong>Показывать в меню</strong><Button type="button" appearance="subtle" disabled={busy || !hidden.length} onClick={() => { setHidden([]); setNotice(""); }}>Вернуть все кнопки</Button></div>
        <Input expandable={false} contentBefore={<Search20Regular />} aria-label="Найти раздел меню" placeholder="Найти раздел" value={query} onChange={(_, data) => setQuery(data.value)} />
        <div className="sidebar-visibility-list">{matchingSections.map((section) => <Checkbox key={section.key} label={section.label} checked={!hiddenKeys.has(section.key)} disabled={busy} onChange={(_, data) => { setHidden((current) => data.checked ? current.filter((key) => key !== section.key) : [...current, section.key]); setNotice(""); }} />)}</div>
        {!matchingSections.length ? <p className="directory-empty">Разделы не найдены. Попробуйте другое название.</p> : null}
      </> : !error ? <p>Выберите сотрудника, чтобы настроить его меню.</p> : null}
      {error ? <WorkspaceNotice tone="error" className="sidebar-visibility-error" role="alert" actions={<><Button type="button" disabled={busy || loading} onClick={reload}>Обновить настройки</Button></>}><span>{error}</span></WorkspaceNotice> : null}
      {notice ? <p className="sidebar-visibility-notice" role="status">{notice}</p> : null}
    </div>
    <footer><span>{saved ? interfaceMessage("{0} скрыто", [hidden.filter((key) => sections.some((section) => section.key === key)).length]) : "Изменения сохраняются только по кнопке"}</span><Button type="button" disabled={busy} onClick={onClose}>Закрыть</Button><Button type="submit" appearance="primary" disabled={busy || loading || !changed}>{busy ? "Сохраняем…" : "Сохранить меню"}</Button></footer>
  </form></DialogSurface></Dialog>;
}
