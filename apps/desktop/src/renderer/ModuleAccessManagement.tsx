import { useInterfaceMessages } from "./useInterfaceLocale";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { useMemo, useState } from "react";

import type { DirectoryBootstrap, ModuleAccessRule, ModuleAccessSubject, ModulePermissionSet } from "@yuksalish/contracts";
import { Button, Checkbox } from "@fluentui/react-components";
import { LockClosed20Regular, Search20Regular } from "@fluentui/react-icons";
import { Input } from "./WorkspaceInput";
import { indexAccessRules, indexDepartmentLineage } from "./module-access-index";
import "./admin-management-iteration-14.css";
import { useTabFocusMode } from "./useTabFocusMode";
import { WorkspaceSelect as Select } from "./WorkspaceSelect";
import { useAutoDismissFeedback } from "./useAutoDismissFeedback";
import { isSaasBuild } from "./workspace-runtime";

import { deleteModuleAccessRule, setModuleAccessRule, setRegionalAssistantAccess } from "./workspace-api";

const actionLabels: { key: keyof ModulePermissionSet; label: string }[] = [
  { key: "view", label: "Просмотр" },
  { key: "create", label: "Создание" },
  { key: "edit", label: "Изменение" },
  { key: "approve", label: "Согласование" },
  { key: "admin", label: "Настройка" },
];

function defaults(role = "employee", moduleKey = ""): ModulePermissionSet {
  const admin = role === "admin" || role === "superadmin";
  if (moduleKey === "team_overview" && !admin) {
    return { view: false, create: false, edit: false, approve: false, admin: false };
  }
  if (moduleKey === "incoming_letters" && !admin && isSaasBuild()) {
    return { view: true, create: false, edit: false, approve: false, admin: false };
  }
  return { view: true, create: true, edit: true, approve: true, admin };
}

interface ModuleAccessManagementProps {
  readonly token: string;
  readonly directory: DirectoryBootstrap;
  readonly onRuleChanged: (rule: ModuleAccessRule) => void;
  readonly onRuleDeleted: (subjectType: ModuleAccessSubject, subjectKey: string, moduleKey: string) => void;
}

export function ModuleAccessManagement({ token, directory, onRuleChanged, onRuleDeleted }: ModuleAccessManagementProps) {
  const interfaceMessage = useInterfaceMessages();
  useTabFocusMode();
  const [subjectType, setSubjectType] = useState<ModuleAccessSubject>("role");
  const [subjectKey, setSubjectKey] = useState("employee");
  const [busyKey, setBusyKey] = useState("");
  const [feedback, setFeedback] = useState("");
  const [feedbackIsError, setFeedbackIsError] = useState(false);
  const [query, setQuery] = useState("");
  const matchingRule = useMemo(() => indexAccessRules(directory.accessRules), [directory.accessRules]);
  const departmentLineage = useMemo(() => indexDepartmentLineage(directory.departments), [directory.departments]);
  const employeesById = useMemo(() => new Map(directory.employees.map((item) => [item.id, item])), [directory.employees]);
  useAutoDismissFeedback(feedback, feedbackIsError, setFeedback);
  const subjects = useMemo(() => subjectType === "role"
    ? directory.roles.map((item) => ({ key: item.key, label: item.label }))
    : subjectType === "department"
      ? directory.departments.map((item) => ({ key: item.id, label: item.name }))
      : subjectType === "position"
        ? directory.positions.filter((item) => item.isActive).map((item) => ({ key: item.id, label: item.name }))
      : directory.employees.filter((item) => item.role !== "superadmin").map((item) => ({ key: item.id, label: item.name })), [directory.roles, directory.departments, directory.positions, directory.employees, subjectType]);
  const selectedKey = subjects.some((item) => item.key === subjectKey) ? subjectKey : subjects[0]?.key ?? "";
  const selectedEmployee = employeesById.get(selectedKey);
  const regionalDepartments = useMemo(() => directory.departments.filter((item) => item.scope === "regional"), [directory.departments]);
  const allRegionsEnabled = useMemo(() => regionalDepartments.length > 0 && regionalDepartments.every((item) =>
    departmentLineage(item.id).every((id) =>
      matchingRule("department", id, "assistant")?.permissions.view !== false)), [regionalDepartments, departmentLineage, matchingRule]);

  const selectType = (value: ModuleAccessSubject) => {
    setSubjectType(value);
    const next = value === "role" ? directory.roles[0]?.key
      : value === "department" ? directory.departments[0]?.id
      : value === "position" ? directory.positions.find((item) => item.isActive)?.id
      : directory.employees.find((item) => item.role !== "superadmin")?.id;
    setSubjectKey(next ?? "");
    setFeedback("");
  };

  const explicitRule = (moduleKey: string) => matchingRule(subjectType, selectedKey, moduleKey);
  const inherited = (moduleKey: string) => {
    if (subjectType === "role") return defaults(selectedKey, moduleKey);
    const role = subjectType === "user" ? selectedEmployee?.role ?? "employee" : "employee";
    let permissions = defaults(role, moduleKey);
    const roleRule = matchingRule("role", role, moduleKey);
    if (roleRule) permissions = roleRule.permissions;
    const departmentId = subjectType === "department" ? selectedKey : selectedEmployee?.departmentId ?? undefined;
    const lineage = departmentLineage(departmentId);
    const inheritedDepartments = subjectType === "department" ? lineage.filter((id) => id !== selectedKey) : lineage;
    for (const id of inheritedDepartments) {
      const rule = matchingRule("department", id, moduleKey);
      if (rule) permissions = rule.permissions;
    }
    if (subjectType === "user" && selectedEmployee?.positionId) {
      const positionRule = matchingRule("position", selectedEmployee.positionId, moduleKey);
      if (positionRule) permissions = positionRule.permissions;
    }
    return permissions;
  };

  const save = async (moduleKey: string, permissions: ModulePermissionSet) => {
    if (!selectedKey || busyKey) return;
    setBusyKey(moduleKey);
    setFeedback("");
    setFeedbackIsError(false);
    try {
      const saved = await setModuleAccessRule(token, subjectType, selectedKey, moduleKey, permissions);
      onRuleChanged(saved);
      setFeedback("Права сохранены и уже применяются сервером.");
    } catch (error) {
      setFeedbackIsError(true);
      setFeedback(error instanceof Error ? error.message : "Не удалось сохранить права");
    } finally {
      setBusyKey("");
    }
  };

  const reset = async (moduleKey: string) => {
    if (!selectedKey || busyKey) return;
    setBusyKey(moduleKey);
    setFeedback("");
    setFeedbackIsError(false);
    try {
      await deleteModuleAccessRule(token, subjectType, selectedKey, moduleKey);
      onRuleDeleted(subjectType, selectedKey, moduleKey);
      setFeedback("Собственное правило удалено: снова действует наследование.");
    } catch (error) {
      setFeedbackIsError(true);
      setFeedback(error instanceof Error ? error.message : "Не удалось вернуть наследование");
    } finally {
      setBusyKey("");
    }
  };

  const assistantDeniedByDepartment = subjectType === "user" && departmentLineage(
    selectedEmployee?.departmentId ?? undefined,
  ).some((id) => matchingRule("department", id, "assistant")?.permissions.view === false);
  const assistantAllowedForSelectedUser = subjectType === "user" && !assistantDeniedByDepartment
    && (explicitRule("assistant")?.permissions ?? inherited("assistant")).view;
  const toggleUserAssistant = () => {
    if (!selectedKey || assistantDeniedByDepartment) return;
    const next: ModulePermissionSet = {
      view: !assistantAllowedForSelectedUser,
      create: false, edit: false, approve: false, admin: false,
    };
    void save("assistant", next);
  };

  const toggleRegionalAssistant = async () => {
    if (!regionalDepartments.length || busyKey) return;
    setBusyKey("assistant-regions");
    setFeedback("");
    setFeedbackIsError(false);
    try {
      const rules = await setRegionalAssistantAccess(token, !allRegionsEnabled);
      for (const rule of rules) onRuleChanged(rule);
      setFeedback(interfaceMessage("{0} региональных подразделений: доступ к ИИ-ассистенту {1}.", [rules.length, allRegionsEnabled ? "отключён" : "включён"]));
    } catch (error) {
      setFeedbackIsError(true);
      setFeedback(error instanceof Error ? error.message : "Не удалось изменить доступ регионов");
    } finally {
      setBusyKey("");
    }
  };

  return <section className="module-access-management" aria-label="Модульные разрешения">
    <header className="directory-subheading"><LockClosed20Regular /><div><h2>Права модулей</h2><p>Роль → подразделение → должность → сотрудник</p></div></header>
    <div className="assistant-regional-access" role="group" aria-label="Доступ регионов к ИИ-ассистенту">
      <span><strong>ИИ-ассистент для регионов</strong><small>{regionalDepartments.length
        ? interfaceMessage("{0} региональных подразделений · {1}", [regionalDepartments.length, allRegionsEnabled ? "доступ включён" : "доступ отключён или различается"])
        : "Сначала проверьте типы подразделений: ЦА или регион."}</small></span>
      <Button disabled={Boolean(busyKey) || !regionalDepartments.length}
        aria-pressed={allRegionsEnabled} onClick={() => void toggleRegionalAssistant()}>
        {allRegionsEnabled ? "Отключить всем регионам" : "Разрешить всем регионам"}
      </Button>
    </div>
    <div className="access-module-tools"><Input expandable={false} contentBefore={<Search20Regular />} aria-label="Поиск модулей" placeholder="Найти модуль" value={query} onChange={(_, data) => setQuery(data.value)} /><span>Изменения сохраняются сразу</span></div>
    <div className="access-subject-controls">
      <label>Уровень<Select aria-label="Уровень правила доступа" value={subjectType} disabled={!!busyKey} onChange={(event) => selectType(event.target.value as ModuleAccessSubject)}><option value="role">Роль</option><option value="department">Подразделение</option><option value="position">Должность</option><option value="user">Сотрудник</option></Select></label>
      <label>Кому<Select aria-label="Получатель правила доступа" value={selectedKey} disabled={!!busyKey || !subjects.length} onChange={(event) => setSubjectKey(event.target.value)}>{subjects.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</Select></label>
    </div>
    {subjectType === "user" && selectedEmployee ? <div className="assistant-regional-access" role="group" aria-label="Доступ сотрудника к ИИ-ассистенту">
      <span><strong>{interfaceMessage("ИИ-ассистент · {0}", [selectedEmployee.name])}</strong><small>{assistantDeniedByDepartment
        ? "Отключён для подразделения. Сначала измените правило подразделения."
        : assistantAllowedForSelectedUser ? "Ассистент доступен сотруднику" : "Ассистент скрыт и его запросы запрещены сервером"}</small></span>
      <Button disabled={Boolean(busyKey) || assistantDeniedByDepartment}
        aria-pressed={assistantAllowedForSelectedUser} onClick={toggleUserAssistant}>
        {assistantAllowedForSelectedUser ? "Отключить сотруднику" : "Включить сотруднику"}
      </Button>
    </div> : null}
    {feedback ? <WorkspaceNotice tone={feedbackIsError ? "error" : "success"} className="directory-feedback" role={feedbackIsError ? "alert" : "status"}>{feedback}</WorkspaceNotice> : null}
    {!subjects.length ? <div className="directory-empty">Для этого уровня пока нет записей.</div> : <div className="access-matrix" role="table" aria-label="Матрица разрешений">
      <div className="access-matrix-row access-matrix-head" role="row"><span role="columnheader">Модуль</span>{actionLabels.map((action) => <span role="columnheader" key={action.key}>{action.label}</span>)}<span role="columnheader">Источник</span></div>
      {directory.modules.filter((module) => `${module.label} ${module.key}`.toLocaleLowerCase("ru").includes(query.trim().toLocaleLowerCase("ru"))).map((module) => {
        const rule = explicitRule(module.key);
        const permissions = rule?.permissions ?? inherited(module.key);
        return <div className="access-matrix-row" role="row" key={module.key}>
          <span role="cell" className="access-module-name" title={module.key}><strong>{module.label}</strong>{module.status === "placeholder" ? <small>Пока не используется</small> : null}</span>
          {actionLabels.map((action) => <span role="cell" key={action.key} className="access-permission"><Checkbox label={<span className="access-action-label">{action.label}</span>} aria-label={`${module.label}: ${action.label}`} checked={permissions[action.key]} disabled={Boolean(busyKey)} onChange={(_, data) => void save(module.key,
            module.key === "assistant" && action.key === "view" && data.checked !== true
              ? { view: false, create: false, edit: false, approve: false, admin: false }
              : { ...permissions, [action.key]: data.checked === true },
          )} /></span>)}
          <span role="cell" className="access-rule-source">{rule ? <Button size="small" appearance="subtle" disabled={Boolean(busyKey)} onClick={() => void reset(module.key)}>{busyKey === module.key ? "Сохраняем…" : "Своё · сбросить"}</Button> : <Button size="small" appearance="subtle" disabled={Boolean(busyKey)} onClick={() => void save(module.key, permissions)}>{busyKey === module.key ? "Сохраняем…" : "Наследуется"}</Button>}</span>
        </div>;
      })}
    </div>}
    <p className="access-help">«Просмотр» скрывает страницу и блокирует её API. «Создание», «Изменение», «Согласование» и «Настройка» задают доступные действия; должность применяется после подразделения, а персональное правило остаётся самым приоритетным. Объектные ограничения — например, участие в задаче или назначение согласующим — продолжают действовать дополнительно.</p>
  </section>;
}
