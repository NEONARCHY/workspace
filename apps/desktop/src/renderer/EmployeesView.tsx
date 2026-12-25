import { AnimatePresence } from "framer-motion";
import { useInterfaceMessages } from "./useInterfaceLocale";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { WorkspaceSectionHeader } from "./WorkspaceSectionHeader";
import { useCallback, useEffect, useId, useMemo, useState } from "react";

import type {
  ChatSummary,
  CreateChatInput,
  DirectoryBootstrap,
  DirectoryEmployee,
  ModuleAccessRule,
  ModuleAccessSubject,
  ManagedEmployeeStatus,
  WorkspacePerson,
  WorkspaceDepartment,
  WorkspacePosition,
  WorkspaceRole,
  RecognitionSettings,
} from "@yuksalish/contracts";
import { Button, Checkbox, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, MenuItem, MenuList, MenuPopover, MenuTrigger, Switch, Textarea, useRestoreFocusTarget } from "@fluentui/react-components";
import { EmployeeAvatar as Avatar } from "./EmployeeAvatar";
import { Input } from "./WorkspaceInput";
import { Add24Regular, Chat24Regular, Delete24Regular, Dismiss20Regular, MoreHorizontal20Regular, PeopleTeam24Regular, PersonEdit24Regular, Search20Regular } from "@fluentui/react-icons";
import { EmployeeRecords, employeeRoleLabels, employeeStatusLabel } from "./EmployeeRecords";
import { DepartmentManagement } from "./DepartmentManagement";
import { DepartmentIcon } from "./DepartmentIcon";
import { ModuleAccessManagement } from "./ModuleAccessManagement";
import { SidebarVisibilityManagement } from "./SidebarVisibilityManagement";
import { WorkspaceDialog as Dialog } from "./WorkspaceDialog";
import { ConfirmActionDialog } from "./ConfirmActionDialog";
import { AdministrativeChatInspectionView } from "./AdministrativeChatInspection";
import { WorkspaceSelect as Select } from "./WorkspaceSelect";
import { EmployeeProfileLink } from "./EmployeeProfileLink";
import { EmployeeScopeSwitch } from "./EmployeeScopeSwitch";
import { employeeScope, type EmployeeScope } from "./employee-scope";
import { useAutoDismissFeedback } from "./useAutoDismissFeedback";

import {
  createPosition,
  deletePosition,
  loadDirectory,
  loadRecognitionSettings,
  updateRecognitionSettings,
  updateEmployeeAccess,
  updateEmployeeStatus,
  updateOwnSuperadminOrganization,
  updatePosition,
} from "./workspace-api";
import { Menu } from "./workspace-motion";

interface EmployeesViewProps {
  readonly token: string;
  readonly currentUser: WorkspacePerson;
  readonly allowAdministration?: boolean;
  readonly allowChatAdministration?: boolean;
  readonly onInvite?: () => void;
  readonly onCreateChat?: (input: CreateChatInput) => Promise<ChatSummary>;
  readonly onChatCreated?: (chatId: string) => void;
  readonly onDepartmentChanged?: (department: WorkspaceDepartment) => void;
  readonly onDepartmentDeleted?: (id: string) => void;
  readonly onEmployeeChanged?: (employee: DirectoryEmployee) => void;
}

function replaceEmployee(
  directory: DirectoryBootstrap,
  employee: DirectoryEmployee,
): DirectoryBootstrap {
  const previous = directory.employees.find((item) => item.id === employee.id);
  return {
    ...directory,
    employees: directory.employees.map((item) => (item.id === employee.id ? employee : item)),
    positions: directory.positions.map(position => ({
      ...position,
      assignedUsersCount: position.assignedUsersCount
        - (previous?.positionId === position.id && previous.status !== "archived" ? 1 : 0)
        + (employee.positionId === position.id && employee.status !== "archived" ? 1 : 0),
    })),
    departments: directory.departments.map((department) => ({
      ...department,
      assignedUsersCount: department.assignedUsersCount
        - (previous?.departmentId === department.id && previous.status !== "archived" ? 1 : 0)
        + (employee.departmentId === department.id && employee.status !== "archived" ? 1 : 0),
    })),
  };
}

function replacePosition(
  directory: DirectoryBootstrap,
  position: WorkspacePosition,
): DirectoryBootstrap {
  return {
    ...directory,
    positions: directory.positions.map((item) => (item.id === position.id ? position : item)),
    employees: directory.employees.map(employee => employee.positionId === position.id ? { ...employee, jobTitle: position.name } : employee),
  };
}

function replaceDepartment(
  directory: DirectoryBootstrap,
  department: WorkspaceDepartment,
): DirectoryBootstrap {
  const exists = directory.departments.some((item) => item.id === department.id);
  return {
    ...directory,
    departments: exists
      ? directory.departments.map((item) => item.id === department.id ? department : item)
      : [...directory.departments, department],
  };
}

export function EmployeesView({ token, currentUser, allowAdministration, allowChatAdministration, onInvite, onCreateChat, onChatCreated, onDepartmentChanged, onDepartmentDeleted, onEmployeeChanged }: EmployeesViewProps) {
  const interfaceMessage = useInterfaceMessages();
  const [directory, setDirectory] = useState<DirectoryBootstrap>();
  const [selectedEmployeeId, setSelectedEmployeeId] = useState("");
  const [employeeQuery, setEmployeeQuery] = useState("");
  const [employeeScopeFilter, setEmployeeScopeFilter] = useState<EmployeeScope>("central");
  const [selectedPositionId, setSelectedPositionId] = useState("");
  const [employeeRole, setEmployeeRole] = useState<Exclude<WorkspaceRole, "superadmin">>("employee");
  const [employeePositionId, setEmployeePositionId] = useState("");
  const [employeeDepartmentId, setEmployeeDepartmentId] = useState("");
  const [directManagerUserId, setDirectManagerUserId] = useState("");
  const [managerScope, setManagerScope] = useState<EmployeeScope>("central");
  const [positionName, setPositionName] = useState("");
  const [positionActive, setPositionActive] = useState(true);
  const [positionCanReopen, setPositionCanReopen] = useState(false);
  const [newPositionName, setNewPositionName] = useState("");
  const [feedback, setFeedback] = useState("");
  const [feedbackIsError, setFeedbackIsError] = useState(false);
  useAutoDismissFeedback(feedback, feedbackIsError, setFeedback);
  const showFeedback = useCallback((message: string, isError = false) => {
    setFeedbackIsError(isError);
    setFeedback(message);
  }, []);
  const [busy, setBusy] = useState(false);
  const [pendingPositionDelete, setPendingPositionDelete] = useState<WorkspacePosition>();
  const [roleFilter, setRoleFilter] = useState<WorkspaceRole | "all">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "invited" | "inactive">("all");
  const [showDismissed, setShowDismissed] = useState(false);
  const [panel, setPanel] = useState<"employee" | "positions" | null>(null);
  const [departmentsOpen, setDepartmentsOpen] = useState(false);
  const [accessOpen, setAccessOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [chatControlOpen, setChatControlOpen] = useState(false);
  const [employeeStatusAction, setEmployeeStatusAction] = useState<ManagedEmployeeStatus>();
  const [employeeStatusReason, setEmployeeStatusReason] = useState("");
  const [selectedEmployeeIds, setSelectedEmployeeIds] = useState<ReadonlySet<string>>(new Set());
  const [bulkPanel, setBulkPanel] = useState<"position" | "role" | "chat" | null>(null);
  const [bulkPositionId, setBulkPositionId] = useState("__choose__");
  const [bulkRole, setBulkRole] = useState<Exclude<WorkspaceRole, "superadmin"> | "">("");
  const [chatTitle, setChatTitle] = useState("");
  const positionFocusTarget = useRestoreFocusTarget();
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [recognitionSettings, setRecognitionSettings] = useState<RecognitionSettings>();
  const [recognitionSettingsBusy, setRecognitionSettingsBusy] = useState(false);
  const [managementOpen, setManagementOpen] = useState(false);
  const managementId = useId();
  const managementTrigger = <Button className="employees-management-trigger" icon={<MoreHorizontal20Regular />} aria-expanded={managementOpen}
    aria-controls={managementId} onClick={() => setManagementOpen(value => !value)}>Управление каталогом</Button>;
  const canManage = allowAdministration ?? ["admin", "superadmin"].includes(currentUser.role);
  const canTerminate = Boolean(directory?.canTerminateEmployees ?? canManage);
  const canManageSidebar = canManage && ["admin", "superadmin"].includes(currentUser.role);
  const canManageDepartments = canManage
    || currentUser.role === "manager"
    || (currentUser.jobTitle ?? "").toLocaleLowerCase("uz").includes("kadr")
    || (currentUser.jobTitle ?? "").includes("Yuksalish");

  const employees = directory?.employees;
  const departments = directory?.departments;
  const employeeIndex = useMemo(() => {
    const departmentNames = new Map(departments?.map(item => [item.id, item.name]));
    return (employees ?? []).map(employee => ({
      employee,
      scope: employeeScope(employee.departmentId, departments ?? []),
      searchText: `${employee.name} ${employee.username} ${employee.jobTitle ?? ""} ${departmentNames.get(employee.departmentId ?? "") ?? ""}`.toLocaleLowerCase("ru"),
    }));
  }, [employees, departments]);
  const search = employeeQuery.trim().toLocaleLowerCase("ru");
  const visibleEmployees = useMemo(() => employeeIndex.filter(({ employee, scope, searchText }) =>
    (showDismissed && canTerminate ? employee.status === "archived" : employee.status !== "archived")
      && scope === employeeScopeFilter && searchText.includes(search)
      && (roleFilter === "all" || employee.role === roleFilter)
      && (statusFilter === "all" || statusFilter === "active" && employee.status === "active"
        || statusFilter === "invited" && ["pending", "invited"].includes(employee.status)
        || statusFilter === "inactive" && !["active", "pending", "invited"].includes(employee.status)))
    .map(({ employee }) => employee), [employeeIndex, search, showDismissed, canTerminate, employeeScopeFilter, roleFilter, statusFilter]);

  useEffect(() => {
    if (!canManage) return;
    let active = true;
    void loadRecognitionSettings(token)
      .then((loaded) => { if (active) setRecognitionSettings(loaded); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [canManage, token]);

  useEffect(() => {
    let active = true;
    void loadDirectory(token)
      .then((loaded) => {
        if (!active) return;
        const normalized: DirectoryBootstrap = {
          ...loaded,
          departments: loaded.departments ?? [],
          modules: loaded.modules ?? [],
          accessRules: loaded.accessRules ?? [],
        };
        setDirectory(normalized);
        const firstEmployee = normalized.employees[0];
        const firstPosition = normalized.positions[0];
        setSelectedEmployeeId(firstEmployee?.id ?? "");
        if (firstEmployee !== undefined) {
          if (firstEmployee.role !== "superadmin") setEmployeeRole(firstEmployee.role);
          setEmployeePositionId(firstEmployee.positionId ?? "");
          setEmployeeDepartmentId(firstEmployee.departmentId ?? "");
          setDirectManagerUserId(firstEmployee.directManagerUserId ?? "");
          setManagerScope(employeeScope(normalized.employees.find((employee) => employee.id === firstEmployee.directManagerUserId)?.departmentId, normalized.departments));
        }
        setSelectedPositionId(firstPosition?.id ?? "");
        setPositionName(firstPosition?.name ?? "");
        setPositionActive(firstPosition?.isActive ?? true);
        setPositionCanReopen(firstPosition?.canReopenCompletedTasks === true);
      })
      .catch((error: unknown) => {
        if (active) showFeedback(error instanceof Error ? error.message : "Не удалось загрузить сотрудников", true);
      });
    return () => {
      active = false;
    };
  }, [token, loadAttempt, showFeedback]);

  const selectedEmployee = useMemo(
    () => directory?.employees.find((employee) => employee.id === selectedEmployeeId),
    [directory, selectedEmployeeId],
  );
  const canEditOwnSuperadminOrganization = canManage
    && currentUser.role === "superadmin"
    && selectedEmployee?.role === "superadmin"
    && selectedEmployee.id === currentUser.id;
  const selectedPosition = useMemo(
    () => directory?.positions.find((position) => position.id === selectedPositionId),
    [directory, selectedPositionId],
  );

  const selectedEmployees = useMemo(
    () => directory?.employees.filter((employee) => selectedEmployeeIds.has(employee.id)) ?? [],
    [directory, selectedEmployeeIds],
  );
  const selectedColleagues = selectedEmployees.filter((employee) => employee.id !== currentUser.id && employee.status === "active");
  const editableSelectedEmployees = selectedEmployees.filter((employee) => employee.role !== "superadmin");
  const roleEditableSelectedEmployees = editableSelectedEmployees.filter((employee) => employee.id !== currentUser.id);

  const selectEmployee = (employee: DirectoryEmployee) => {
    setSelectedEmployeeId(employee.id);
    if (employee.role !== "superadmin") setEmployeeRole(employee.role);
    setEmployeePositionId(employee.positionId ?? "");
    setEmployeeDepartmentId(employee.departmentId ?? "");
    setDirectManagerUserId(employee.directManagerUserId ?? "");
    setManagerScope(employeeScope(directory?.employees.find((item) => item.id === employee.directManagerUserId)?.departmentId, directory?.departments ?? []));
    setPanel("employee");
  };

  const toggleEmployee = (employeeId: string, selected: boolean) => {
    setSelectedEmployeeIds((current) => {
      const next = new Set(current);
      if (selected) next.add(employeeId); else next.delete(employeeId);
      return next;
    });
  };

  const toggleEmployees = (employeeIds: readonly string[], selected: boolean) => {
    setSelectedEmployeeIds((current) => {
      const next = new Set(current);
      employeeIds.forEach((employeeId) => selected ? next.add(employeeId) : next.delete(employeeId));
      return next;
    });
  };

  const selectPosition = (position: WorkspacePosition) => {
    setSelectedPositionId(position.id);
    setPositionName(position.name);
    setPositionActive(position.isActive);
    setPositionCanReopen(position.canReopenCompletedTasks === true);
  };

  const saveEmployee = async () => {
    if (busy || !canManage || directory === undefined || selectedEmployee === undefined
      || (selectedEmployee.role === "superadmin" && !canEditOwnSuperadminOrganization)) return;
    setBusy(true);
    try {
      const saved = canEditOwnSuperadminOrganization
        ? await updateOwnSuperadminOrganization(
          token, employeePositionId || undefined, employeeDepartmentId || undefined,
        )
        : await updateEmployeeAccess(
          token,
          selectedEmployee.id,
          employeeRole,
          employeePositionId || undefined,
          employeeDepartmentId || undefined,
          directManagerUserId || undefined,
        );
      setDirectory(replaceEmployee(directory, saved));
      onEmployeeChanged?.(saved);
      showFeedback(canEditOwnSuperadminOrganization
        ? "Ваша должность и подразделение сохранены. Роль суперадминистратора не изменилась."
        : "Роль, подразделение и должность сотрудника сохранены. Изменение записано в аудит.");
    } catch (error) {
      showFeedback(error instanceof Error ? error.message : "Не удалось сохранить сотрудника", true);
    } finally {
      setBusy(false);
    }
  };

  const saveEmployeeStatus = async () => {
    if (busy || !(canManage || canTerminate && employeeStatusAction === "archived") || directory === undefined || selectedEmployee === undefined || employeeStatusAction === undefined || employeeStatusReason.trim().length < 12) return;
    setBusy(true);
    try {
      const saved = await updateEmployeeStatus(
        token,
        selectedEmployee.id,
        employeeStatusAction,
        employeeStatusReason.trim(),
      );
      setDirectory(replaceEmployee(directory, saved));
      onEmployeeChanged?.(saved);
      setEmployeeStatusAction(undefined);
      setEmployeeStatusReason("");
      if (saved.status === "archived") {
        setPanel(null);
        setSelectedEmployeeIds(current => new Set([...current].filter(id => id !== saved.id)));
      }
      showFeedback(
        saved.status === "active"
          ? interfaceMessage("{0}: доступ восстановлен.", [saved.name])
          : interfaceMessage("{0}: статус «{1}» сохранён, активные сеансы отозваны.", [saved.name, employeeStatusLabel(saved.status)]),
      );
    } catch (error) {
      showFeedback(error instanceof Error ? error.message : "Не удалось изменить состояние сотрудника", true);
    } finally {
      setBusy(false);
    }
  };

  const savePosition = async () => {
    if (busy || !canManage || directory === undefined || selectedPosition === undefined || !positionName.trim()) return;
    setBusy(true);
    try {
      const saved = await updatePosition(token, selectedPosition.id, {
        name: positionName,
        isActive: positionActive,
        canReopenCompletedTasks: positionCanReopen,
      });
      setDirectory(replacePosition(directory, saved));
      showFeedback("Должность обновлена. Назначенные сотрудники сохранили связь со справочником.");
    } catch (error) {
      showFeedback(error instanceof Error ? error.message : "Не удалось сохранить должность", true);
    } finally {
      setBusy(false);
    }
  };

  const addPosition = async () => {
    if (busy || !canManage || directory === undefined || !newPositionName.trim()) return;
    setBusy(true);
    try {
      const created = await createPosition(token, newPositionName.trim(), directory.positions.length * 10);
      setDirectory({ ...directory, positions: [...directory.positions, created] });
      selectPosition(created);
      setNewPositionName("");
      showFeedback("Новая должность добавлена в справочник.");
    } catch (error) {
      showFeedback(error instanceof Error ? error.message : "Не удалось создать должность", true);
    } finally {
      setBusy(false);
    }
  };

  const removePosition = async () => {
    if (busy || !canManage || directory === undefined || selectedPosition === undefined) return;
    setPendingPositionDelete(selectedPosition);
  };

  const confirmPositionDelete = async () => {
    if (busy || !canManage || directory === undefined || pendingPositionDelete === undefined) return;
    setBusy(true);
    try {
      await deletePosition(token, pendingPositionDelete.id);
      const remaining = directory.positions.filter((position) => position.id !== pendingPositionDelete.id);
      setDirectory({
        ...directory,
        positions: remaining,
        employees: directory.employees.map((employee) => employee.positionId === pendingPositionDelete.id
          ? { ...employee, positionId: null, jobTitle: null }
          : employee),
      });
      const next = remaining[0];
      setSelectedPositionId(next?.id ?? "");
      setPositionName(next?.name ?? "");
      setPositionActive(next?.isActive ?? true);
      setPositionCanReopen(next?.canReopenCompletedTasks === true);
      setEmployeePositionId((current) => current === pendingPositionDelete.id ? "" : current);
      showFeedback(interfaceMessage("Должность «{0}» удалена. Связь с сотрудниками снята.", [pendingPositionDelete.name]));
      setPendingPositionDelete(undefined);
    } catch (error) {
      showFeedback(error instanceof Error ? error.message : "Не удалось удалить должность", true);
    } finally {
      setBusy(false);
    }
  };

  const saveBulkAccess = async (kind: "position" | "role") => {
    const targets = kind === "role" ? roleEditableSelectedEmployees : editableSelectedEmployees;
    if (busy || !canManage || directory === undefined || !targets.length
      || kind === "position" && bulkPositionId === "__choose__" || kind === "role" && !bulkRole) return;
    setBusy(true);
    const results = await Promise.allSettled(targets.map((employee) => updateEmployeeAccess(
      token,
      employee.id,
      kind === "role" ? bulkRole as Exclude<WorkspaceRole, "superadmin"> : employee.role as Exclude<WorkspaceRole, "superadmin">,
      kind === "position" ? bulkPositionId || undefined : employee.positionId ?? undefined,
      employee.departmentId ?? undefined,
    )));
    const saved = results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
    const failedIds = new Set(targets.filter((_, index) => results[index]?.status === "rejected").map((employee) => employee.id));
    setDirectory((current) => saved.reduce((next, employee) => replaceEmployee(next, employee), current ?? directory));
    for (const employee of saved) onEmployeeChanged?.(employee);
    setSelectedEmployeeIds((current) => new Set([...current].filter((id) => failedIds.has(id))));
    setBulkPanel(null);
    showFeedback(failedIds.size
      ? interfaceMessage("Обновлено: {0}. Не удалось обновить: {1}. Повторите операцию для оставшихся сотрудников.", [saved.length, failedIds.size])
      : interfaceMessage("{0} обновлена для {1} сотрудников.", [kind === "position" ? "Должность" : "Роль", saved.length]), failedIds.size > 0);
    setBusy(false);
  };

  const createSelectedChat = async () => {
    if (busy || onCreateChat === undefined || !selectedColleagues.length) return;
    if (selectedColleagues.length > 1 && !chatTitle.trim()) {
      setChatTitle(`Рабочая группа · ${selectedColleagues.slice(0, 2).map((employee) => employee.name.split(" ")[0]).join(", ")}`);
      setBulkPanel("chat");
      return;
    }
    setBusy(true);
    try {
      const input: CreateChatInput = selectedColleagues.length === 1
        ? { kind: "direct", title: "", description: "", memberIds: [selectedColleagues[0]!.id] }
        : { kind: "group", title: chatTitle.trim(), description: "Группа создана из списка сотрудников.", memberIds: selectedColleagues.map((employee) => employee.id) };
      const chat = await onCreateChat(input);
      setSelectedEmployeeIds(new Set());
      setBulkPanel(null);
      setChatTitle("");
      onChatCreated?.(chat.id);
    } catch (error) {
      showFeedback(error instanceof Error ? error.message : "Не удалось создать чат", true);
    } finally {
      setBusy(false);
    }
  };

  if (directory === undefined) {
    return (
      <section className="workspace-view workspace-queue employees-view" aria-label="Сотрудники">
        <WorkspaceSectionHeader motif="employees" className="section-toolbar"><div><h1>Сотрудники</h1><LoadingSkeleton layout="lines" rows={1} /></div>
          {canManage && onInvite && <Button className="ws-section-header-primary" appearance="primary" icon={<Add24Regular />} onClick={onInvite}>Пригласить сотрудника</Button>}
        </WorkspaceSectionHeader>
        <div className="employees-management" data-open={managementOpen}>
        {managementTrigger}
        <div id={managementId} className="employees-header-tools" role="group" aria-label="Управление сотрудниками">
          {canManage && recognitionSettings ? <Switch checked={recognitionSettings.activeTaskCountVisible} disabled label="Активные задачи в профилях" title="Управляет видимостью количества активных задач для всех сотрудников" /> : null}
          {canManageDepartments && <Button disabled>Отделы и подразделения</Button>}
          {canManage && <Button disabled>Права модулей</Button>}
          {canManageSidebar && <Button disabled>Меню сотрудника</Button>}
          {allowChatAdministration && <Button disabled>Контроль чатов</Button>}
          <Button icon={<PeopleTeam24Regular />} disabled>Должности</Button>
        </div>
        </div>
        <div className="record-list-controls">
          {canTerminate && <Button disabled>Уволенные</Button>}
          <EmployeeScopeSwitch value={employeeScopeFilter} onChange={setEmployeeScopeFilter} label="Показывать сотрудников" />
          <Input className="employee-search" contentBefore={<Search20Regular />} aria-label="Поиск сотрудников" placeholder="Имя, логин, должность или подразделение" value={employeeQuery} onChange={(_, data) => setEmployeeQuery(data.value)} />
          <label>Роль<Select aria-label="Фильтр по роли сотрудника" disabled><option value="Все роли">Все роли</option></Select></label>
          <label>Состояние<Select aria-label="Фильтр состояния сотрудников" disabled><option value="Все сотрудники">Все сотрудники</option></Select></label>
        </div>
        {!feedback && <EmployeeRecords loading token={token} employees={[]} departments={[]} filterKey="loading" selectedIds={selectedEmployeeIds} onOpen={selectEmployee} onToggle={toggleEmployee} onTogglePage={toggleEmployees} />}
        {feedback ? <WorkspaceNotice tone="error" className="directory-feedback" role="alert">{feedback}</WorkspaceNotice> : null}
        {feedback && <Button onClick={() => { setFeedback(""); setLoadAttempt(value => value + 1); }}>Повторить загрузку</Button>}
      </section>
    );
  }

  const selectedVisibleCount = visibleEmployees.filter((employee) => selectedEmployeeIds.has(employee.id)).length;
  const visibleSelection = selectedVisibleCount === 0 ? false : selectedVisibleCount === visibleEmployees.length ? true : "mixed";

  const mergeAccessRule = (rule: ModuleAccessRule) => {
    setDirectory((current) => current === undefined ? current : {
      ...current,
      accessRules: [
        ...current.accessRules.filter((item) => !(item.subjectType === rule.subjectType && item.subjectKey === rule.subjectKey && item.moduleKey === rule.moduleKey)),
        rule,
      ],
    });
  };

  const removeAccessRule = (subjectType: ModuleAccessSubject, subjectKey: string, moduleKey: string) => {
    setDirectory((current) => current === undefined ? current : {
      ...current,
      accessRules: current.accessRules.filter((item) => !(item.subjectType === subjectType && item.subjectKey === subjectKey && item.moduleKey === moduleKey)),
    });
  };

  return (
    <section className={`workspace-view workspace-queue employees-view${selectedEmployeeIds.size ? " has-selection" : ""}`} aria-label="Сотрудники">
      <WorkspaceSectionHeader motif="employees" className="section-toolbar">
        <div>
          <h1>{showDismissed ? "Уволенные сотрудники" : "Сотрудники"}</h1>
          <p>{showDismissed
            ? interfaceMessage("{0} уволенных сотрудников · рабочая история сохранена", [directory.employees.filter(employee => employee.status === "archived").length])
            : interfaceMessage("{0} учётных записей · {1} активных должностей", [directory.employees.filter(employee => employee.status !== "archived").length, directory.positions.filter(item => item.isActive).length])}</p>
        </div>
        {canManage && onInvite && !showDismissed && <Button className="ws-section-header-primary" appearance="primary" icon={<Add24Regular />} onClick={onInvite}>Пригласить сотрудника</Button>}
      </WorkspaceSectionHeader>
        <div className="employees-management" data-open={managementOpen}>
        {managementTrigger}
        <div id={managementId} className="employees-header-tools" role="group" aria-label="Управление сотрудниками">
          {canManage && recognitionSettings ? <Switch
            checked={recognitionSettings.activeTaskCountVisible}
            disabled={recognitionSettingsBusy}
            label="Активные задачи в профилях"
            title="Управляет видимостью количества активных задач для всех сотрудников"
            onChange={(_, data) => {
              setRecognitionSettingsBusy(true);
              setFeedback("");
              void updateRecognitionSettings(token, data.checked)
                .then(setRecognitionSettings)
                .catch((cause: unknown) => showFeedback(cause instanceof Error ? cause.message : "Не удалось изменить видимость", true))
                .finally(() => setRecognitionSettingsBusy(false));
            }}
          /> : null}
          {canManageDepartments ? <Button onClick={() => setDepartmentsOpen(true)}>Отделы и подразделения</Button> : null}
          {canManage ? <Button onClick={() => setAccessOpen(true)}>Права модулей</Button> : null}
          {canManageSidebar ? <Button onClick={() => setSidebarOpen(true)}>Меню сотрудника</Button> : null}
          {allowChatAdministration ? <Button onClick={() => setChatControlOpen(true)}>Контроль чатов</Button> : null}
          <Button {...positionFocusTarget} icon={<PeopleTeam24Regular />} onClick={() => setPanel("positions")}>Должности</Button>
        </div>
        </div>

      <div className="record-list-controls">
        {canTerminate ? <Button appearance={showDismissed ? "primary" : "secondary"} aria-pressed={showDismissed} onClick={() => { setShowDismissed(value => !value); setStatusFilter("all"); setSelectedEmployeeIds(new Set()); }}>Уволенные</Button> : null}
        <EmployeeScopeSwitch value={employeeScopeFilter} onChange={setEmployeeScopeFilter} label="Показывать сотрудников" />
        <Input className="employee-search" contentBefore={<Search20Regular />} aria-label="Поиск сотрудников" placeholder="Имя, логин, должность или подразделение" value={employeeQuery} onChange={(_, data) => setEmployeeQuery(data.value)} />
        <label>Роль<Select aria-label="Фильтр по роли сотрудника" value={roleFilter} onChange={event => setRoleFilter(event.target.value as typeof roleFilter)}><option value="all">Все роли</option>{Object.entries(employeeRoleLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></label>
        {!showDismissed ? <label>Состояние<Select aria-label="Фильтр состояния сотрудников" value={statusFilter} onChange={event => setStatusFilter(event.target.value as typeof statusFilter)}><option value="all">Все сотрудники</option><option value="active">Активные</option><option value="invited">Приглашённые</option><option value="inactive">Неактивные</option></Select></label> : null}
        {(search || roleFilter !== "all" || statusFilter !== "all") && <Button appearance="subtle" onClick={() => { setEmployeeQuery(""); setRoleFilter("all"); setStatusFilter("all"); }}>Сбросить фильтры</Button>}
      </div>
      <EmployeeRecords
        token={token}
        employees={visibleEmployees}
        departments={directory.departments}
        filterKey={`${employeeQuery}:${roleFilter}:${statusFilter}:${employeeScopeFilter}:${showDismissed}`}
        selectedIds={selectedEmployeeIds}
        onOpen={selectEmployee}
        onToggle={toggleEmployee}
        onTogglePage={toggleEmployees}
      />
      {selectedEmployeeIds.size ? (
        <aside className="employee-selection-bar" aria-label="Действия с выбранными сотрудниками">
          <div className="employee-selection-summary" role="status" aria-live="polite">
            <span>{selectedEmployeeIds.size}</span>
            <div><strong>Выбрано сотрудников</strong><small>Действия применятся только к отмеченным строкам</small></div>
          </div>
          <div className="employee-selection-actions">
            {canManage ? (
              <Button
                icon={<PersonEdit24Regular />}
                disabled={!editableSelectedEmployees.length || busy}
                onClick={() => { setBulkPositionId("__choose__"); setBulkPanel("position"); }}
              >
                Изменить должность
              </Button>
            ) : null}
            <Button
              appearance="primary"
              icon={<Chat24Regular />}
              disabled={!selectedColleagues.length || busy || onCreateChat === undefined}
              title={!selectedColleagues.length ? "Выберите хотя бы одного активного коллегу" : undefined}
              onClick={() => void createSelectedChat()}
            >
              {selectedColleagues.length === 1 ? "Открыть чат" : "Создать чат"}
            </Button>
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <Button icon={<MoreHorizontal20Regular />}>Действия</Button>
              </MenuTrigger>
              <MenuPopover>
                <MenuList>
                  {canManage ? <MenuItem disabled={!roleEditableSelectedEmployees.length} onClick={() => { setBulkRole(""); setBulkPanel("role"); }}>Изменить роль доступа</MenuItem> : null}
                  <MenuItem disabled={selectedEmployees.length !== 1} onClick={() => selectedEmployees[0] && selectEmployee(selectedEmployees[0])}>Открыть карточку сотрудника</MenuItem>
                  {canManage ? <MenuItem
                    icon={<Delete24Regular />}
                    disabled={selectedEmployees.length !== 1 || selectedEmployees[0]?.status !== "active" || selectedEmployees[0]?.id === currentUser.id || selectedEmployees[0]?.role === "superadmin"}
                    onClick={() => {
                      const employee = selectedEmployees[0];
                      if (!employee) return;
                      selectEmployee(employee);
                      setEmployeeStatusAction("archived");
                    }}
                  >Уволить сотрудника</MenuItem> : null}
                  <MenuItem icon={<Dismiss20Regular />} onClick={() => setSelectedEmployeeIds(new Set())}>Снять выделение</MenuItem>
                </MenuList>
              </MenuPopover>
            </Menu>
          </div>
          <div className="employee-selection-scope">
            <Checkbox
              checked={visibleSelection}
              disabled={!visibleEmployees.length}
              label={interfaceMessage("Выбрать всех ({0})", [visibleEmployees.length])}
              onChange={(_, data) => toggleEmployees(visibleEmployees.map((employee) => employee.id), data.checked === true)}
            />
            <small>{interfaceMessage("Показано: {0} из {1}", [selectedVisibleCount, visibleEmployees.length])}</small>
          </div>
        </aside>
      ) : null}
      <AnimatePresence>{panel ? <Dialog open onOpenChange={(_, data) => { if (!data.open && !busy && data.type === "escapeKeyDown") setPanel(null); }}>
        <DialogSurface className="directory-record-dialog" aria-label={panel === "employee" ? "Карточка сотрудника" : "Справочник должностей"}>
        <div className="record-dialog-close">
          <Button
            className="record-dialog-close-button"
            disabled={busy}
            appearance="subtle"
            icon={<Dismiss20Regular />}
            aria-label={panel === "employee" ? "Закрыть карточку сотрудника" : "Закрыть справочник должностей"}
            title="Закрыть"
            onClick={() => setPanel(null)}
          />
        </div>
        {feedback && <WorkspaceNotice tone={feedbackIsError ? "error" : "success"} className="directory-feedback" role={feedbackIsError ? "alert" : "status"}>{feedback}</WorkspaceNotice>}
        {panel === "employee" ? <div className="employee-detail">
          {selectedEmployee ? (
            <>
              <div className="directory-heading">
                <EmployeeProfileLink userId={selectedEmployee.id} personName={selectedEmployee.name}><Avatar name={selectedEmployee.name} size={56} color="colorful" /></EmployeeProfileLink>
                <EmployeeProfileLink userId={selectedEmployee.id} personName={selectedEmployee.name}>
                <div>
                  <span>Карточка сотрудника</span>
                  <h2>{selectedEmployee.name}</h2>
                  <p>@{selectedEmployee.username} · {employeeStatusLabel(selectedEmployee.status)}</p>
                </div>
                </EmployeeProfileLink>
              </div>
              <div className="directory-form-grid">
                <Field label="Роль доступа" hint={selectedEmployee.role === "superadmin"
                  ? "Роль суперадминистратора защищена и не меняется."
                  : "Влияет на разрешённые действия в системе."}>
                  <Select
                    disabled={busy || !canManage || selectedEmployee.role === "superadmin" || selectedEmployee.id === currentUser.id}
                    value={selectedEmployee.role === "superadmin" ? "superadmin" : employeeRole}
                    onChange={(event) => setEmployeeRole(event.target.value as typeof employeeRole)}
                  >
                    {selectedEmployee.role === "superadmin" && <option value="superadmin">Суперадминистратор</option>}
                    {directory.roles.map((role) => (
                      <option key={role.key} value={role.key}>{role.label}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Должность" hint="Выбирается из редактируемого справочника.">
                  <Select
                    disabled={busy || !canManage || (selectedEmployee.role === "superadmin" && !canEditOwnSuperadminOrganization)}
                    value={employeePositionId}
                    onChange={(event) => setEmployeePositionId(event.target.value)}
                  >
                    <option value="">Не назначена</option>
                    {directory.positions
                      .filter((position) => position.isActive || position.id === employeePositionId)
                      .map((position) => (
                        <option key={position.id} value={position.id}>{position.name}</option>
                      ))}
                  </Select>
                </Field>
                <Field label="Подразделение" hint="Определяет структуру команды и наследуемые права.">
                  <Select
                    aria-label="Подразделение"
                    disabled={busy || !canManage || (selectedEmployee.role === "superadmin" && !canEditOwnSuperadminOrganization)}
                    value={employeeDepartmentId}
                    onChange={(event) => setEmployeeDepartmentId(event.target.value)}
                  >
                    <option value="">Не назначено</option>
                    {directory.departments.map((department) => <option key={department.id} value={department.id}><DepartmentIcon iconKey={department.iconKey} /> {department.name}</option>)}
                  </Select>
                </Field>
                <Field label="Непосредственный руководитель" hint="Получает заявки на отпуск, отгул, опоздание и больничный.">
                  <div className="scoped-person-field">
                    <EmployeeScopeSwitch value={managerScope} onChange={(scope) => { setManagerScope(scope); setDirectManagerUserId(""); }} label="Группа руководителей" disabled={busy || !canManage || selectedEmployee.role === "superadmin"} />
                    <Select aria-label="Непосредственный руководитель" disabled={busy || !canManage || selectedEmployee.role === "superadmin"} value={directManagerUserId} onChange={(event) => setDirectManagerUserId(event.target.value)}>
                      <option value="">Не назначен</option>
                      {directory.employees.filter((employee) => employee.id !== selectedEmployee.id && employee.status === "active" && employeeScope(employee.departmentId, directory.departments) === managerScope).map((employee) => <option translate="no" key={employee.id} value={employee.id}>{employee.name}</option>)}
                    </Select>
                  </div>
                </Field>
              </div>
              {canManage || canTerminate ? (
                <div className="employee-admin-actions">
                  {canManage ? <>
                  <Button
                    appearance="primary"
                    disabled={busy || (selectedEmployee.role === "superadmin" && !canEditOwnSuperadminOrganization)}
                    onClick={() => void saveEmployee()}
                  >
                    {canEditOwnSuperadminOrganization ? "Сохранить должность и подразделение" : "Сохранить сотрудника"}
                  </Button>
                  </> : null}
                  {selectedEmployee.id !== currentUser.id
                    && (selectedEmployee.role !== "superadmin" || currentUser.role === "superadmin")
                    && (selectedEmployee.role !== "admin" || currentUser.role === "superadmin") ? <div className="employee-status-actions" aria-label="Управление состоянием сотрудника">
                      {canManage && (selectedEmployee.status === "blocked" || selectedEmployee.status === "archived") ? <Button disabled={busy} onClick={() => { setEmployeeStatusAction("active"); setEmployeeStatusReason(""); setFeedback(""); }}>Восстановить доступ</Button> : null}
                      {canManage && selectedEmployee.status === "active" ? <Button disabled={busy} onClick={() => { setEmployeeStatusAction("blocked"); setEmployeeStatusReason(""); setFeedback(""); }}>Заблокировать</Button> : null}
                      {canTerminate && selectedEmployee.status !== "archived" ? <Button className="employee-archive-button" disabled={busy} onClick={() => { setEmployeeStatusAction("archived"); setEmployeeStatusReason(""); setFeedback(""); }}>Уволить</Button> : null}
                    </div> : null}
                </div>
              ) : null}
            </>
          ) : null}
        </div> : <aside className="position-catalog" aria-label="Справочник должностей">
          <div className="position-title">
            <PeopleTeam24Regular />
            <div>
              <h2>Должности</h2>
              <p>Справочник для новых и действующих пользователей</p>
            </div>
          </div>
          {canManage ? (
            <div className="position-create">
              <Input
                aria-label="Название новой должности"
                placeholder="Yangi lavozim"
                value={newPositionName}
                disabled={busy}
                onChange={(_, data) => setNewPositionName(data.value)}
              />
              <Button
                appearance="primary"
                icon={<Add24Regular />}
                disabled={busy || !newPositionName.trim()}
                onClick={() => void addPosition()}
              >
                Добавить
              </Button>
            </div>
          ) : null}
          <div className="position-list">
            {directory.positions.map((position) => (
              <button
                key={position.id}
                type="button"
                className={position.id === selectedPositionId ? "selected" : ""}
                disabled={busy}
                onClick={() => selectPosition(position)}
              >
                <span>{position.name}</span>
                <small>{interfaceMessage("{0} назначено{1}", [position.assignedUsersCount, position.isActive ? "" : " · отключена"])}</small>
              </button>
            ))}
          </div>
          {canManage && selectedPosition ? (
            <div className="position-editor">
              <Field label="Название должности">
                <Input disabled={busy} value={positionName} onChange={(_, data) => setPositionName(data.value)} />
              </Field>
              <Checkbox
                checked={positionActive}
                disabled={busy}
                label="Доступна для новых назначений"
                onChange={(_, data) => setPositionActive(data.checked === true)}
              />
              <Checkbox
                checked={positionCanReopen}
                disabled={busy}
                label="Возвращать завершённые задачи в работу"
                onChange={(_, data) => setPositionCanReopen(data.checked === true)}
              />
              <small>Только для активной должности и задач, доступных сотруднику.</small>
              <div className="position-editor-actions">
                <Button disabled={busy || !positionName.trim()} onClick={() => void savePosition()}>
                  Сохранить должность
                </Button>
                <Button
                  appearance="subtle"
                  icon={<Delete24Regular />}
                  className="position-delete-button"
                  disabled={busy}
                  onClick={() => void removePosition()}
                >
                  Удалить должность
                </Button>
              </div>
            </div>
          ) : null}
        </aside>}
        </DialogSurface>
      </Dialog> : null}</AnimatePresence>
      <AnimatePresence>{departmentsOpen ? <Dialog open onOpenChange={(_, data) => { if (!data.open && data.type === "escapeKeyDown") setDepartmentsOpen(false); }}>
        <DialogSurface className="directory-management-dialog" aria-label="Подразделения">
          <div className="record-dialog-close"><Button appearance="subtle" icon={<Dismiss20Regular />} aria-label="Закрыть подразделения" onClick={() => setDepartmentsOpen(false)} /></div>
          <DepartmentManagement token={token} departments={directory.departments} employees={directory.employees} onDeleted={(departmentId) => {
            setDirectory((current) => current ? {
              ...current,
              departments: current.departments.filter((item) => item.id !== departmentId),
              accessRules: current.accessRules.filter((rule) => !(rule.subjectType === "department" && rule.subjectKey === departmentId)),
            } : current);
            onDepartmentDeleted?.(departmentId);
          }} onChanged={(department) => {
            setDirectory((current) => current ? {
              ...replaceDepartment(current, department),
              employees: department.memberIds ? current.employees.map((employee) => ({
                ...employee,
                departmentId: department.memberIds?.includes(employee.id)
                  ? department.id
                  : employee.departmentId === department.id ? null : employee.departmentId,
              })) : current.employees,
            } : current);
            onDepartmentChanged?.(department);
          }} />
        </DialogSurface>
      </Dialog> : null}</AnimatePresence>
      <AnimatePresence>{accessOpen ? <Dialog open onOpenChange={(_, data) => { if (!data.open && data.type === "escapeKeyDown") setAccessOpen(false); }}>
        <DialogSurface className="directory-management-dialog access-dialog" aria-label="Права модулей">
          <div className="record-dialog-close"><Button appearance="subtle" icon={<Dismiss20Regular />} aria-label="Закрыть права модулей" onClick={() => setAccessOpen(false)} /></div>
          <ModuleAccessManagement token={token} directory={directory} onRuleChanged={mergeAccessRule} onRuleDeleted={removeAccessRule} />
        </DialogSurface>
      </Dialog> : null}</AnimatePresence>
      <AnimatePresence>{sidebarOpen && canManageSidebar ? <SidebarVisibilityManagement token={token} directory={directory} currentUser={currentUser} initialUserId={selectedEmployeeId} onClose={() => setSidebarOpen(false)} /> : null}</AnimatePresence>
      <AnimatePresence>{chatControlOpen ? <Dialog open onOpenChange={(_, data) => { if (!data.open && data.type === "escapeKeyDown") setChatControlOpen(false); }}>
        <DialogSurface className="admin-chat-dialog" aria-label="Контроль чатов">
          <AdministrativeChatInspectionView token={token} onClose={() => setChatControlOpen(false)} />
        </DialogSurface>
      </Dialog> : null}</AnimatePresence>
      <AnimatePresence>{employeeStatusAction && selectedEmployee ? <Dialog open onOpenChange={(_, data) => { if (!data.open && !busy && data.type === "escapeKeyDown") setEmployeeStatusAction(undefined); }}>
        <DialogSurface className="employee-status-dialog" aria-label="Изменение состояния сотрудника">
          <DialogBody>
            <DialogTitle>{employeeStatusAction === "active" ? "Восстановить доступ" : employeeStatusAction === "blocked" ? "Заблокировать сотрудника" : "Уволить сотрудника"}</DialogTitle>
            <DialogContent>
              <p className="employee-status-lead">
                {employeeStatusAction === "active"
                  ? interfaceMessage("{0} снова сможет войти в Workspace. Исторические задачи и переписка останутся без изменений.", [selectedEmployee.name])
                  : employeeStatusAction === "blocked"
                    ? interfaceMessage("Доступ {0} будет остановлен немедленно, а все активные сеансы — отозваны. Учётная запись останется в списке.", [selectedEmployee.name])
                     : interfaceMessage("{0} потеряет доступ и исчезнет из общего списка. Запись останется в «Уволенные», задачи, согласования и история сохранятся.", [selectedEmployee.name])}
              </p>
              <Field label="Основание" required hint="Минимум 12 символов. Причина будет записана в аудит.">
                <Textarea aria-label="Основание изменения состояния сотрудника" resize="vertical" maxLength={500} value={employeeStatusReason} disabled={busy} onChange={(_, data) => setEmployeeStatusReason(data.value)} />
              </Field>
              {feedback ? <WorkspaceNotice tone="error" className="admin-chat-error" role="alert">{feedback}</WorkspaceNotice> : null}
            </DialogContent>
            <DialogActions>
              <Button appearance="primary" disabled={busy || employeeStatusReason.trim().length < 12} onClick={() => void saveEmployeeStatus()}>{busy ? "Сохраняем…" : "Подтвердить"}</Button>
              <Button disabled={busy} onClick={() => setEmployeeStatusAction(undefined)}>Отмена</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog> : null}</AnimatePresence>
      <AnimatePresence>{bulkPanel ? <Dialog open onOpenChange={(_, data) => { if (!data.open && !busy && data.type === "escapeKeyDown") setBulkPanel(null); }}>
        <DialogSurface className="employee-bulk-dialog" aria-label="Действие с выбранными сотрудниками">
          <DialogBody>
            <DialogTitle>
              {bulkPanel === "position" ? "Изменить должность" : bulkPanel === "role" ? "Изменить роль доступа" : "Создать группу"}
            </DialogTitle>
            <DialogContent>
              <p className="employee-bulk-lead">
                {bulkPanel === "chat"
                  ? interfaceMessage("В группу войдут {0} коллег и вы станете её владельцем.", [selectedColleagues.length])
                  : interfaceMessage("Изменение будет применено к {0} сотрудникам.", [bulkPanel === "role" ? roleEditableSelectedEmployees.length : editableSelectedEmployees.length])}
              </p>
              {bulkPanel === "position" ? (
                <Field label="Новая должность">
                  <Select aria-label="Новая должность для выбранных сотрудников" value={bulkPositionId} disabled={busy} onChange={(event) => setBulkPositionId(event.target.value)}>
                    <option value="__choose__" disabled>Выберите должность</option>
                    <option value="">Не назначена</option>
                    {directory.positions.filter((position) => position.isActive).map((position) => <option key={position.id} value={position.id}>{position.name}</option>)}
                  </Select>
                </Field>
              ) : null}
              {bulkPanel === "role" ? (
                <Field label="Новая роль">
                  <Select aria-label="Новая роль для выбранных сотрудников" value={bulkRole} disabled={busy} onChange={(event) => setBulkRole(event.target.value as typeof bulkRole)}>
                    <option value="" disabled>Выберите роль</option>
                    {directory.roles.map((role) => <option key={role.key} value={role.key}>{role.label}</option>)}
                  </Select>
                </Field>
              ) : null}
              {bulkPanel === "chat" ? (
                <Field label="Название группы" required>
                  <Input aria-label="Название новой группы" maxLength={240} value={chatTitle} disabled={busy} onChange={(_, data) => setChatTitle(data.value)} />
                </Field>
              ) : null}
            </DialogContent>
            <DialogActions>
              <Button
                appearance="primary"
                disabled={busy || bulkPanel === "chat" && !chatTitle.trim() || bulkPanel === "position" && bulkPositionId === "__choose__" || bulkPanel === "role" && !bulkRole}
                onClick={() => bulkPanel === "chat" ? void createSelectedChat() : bulkPanel && void saveBulkAccess(bulkPanel)}
              >
                {busy ? "Сохраняем…" : bulkPanel === "chat" ? "Создать и открыть" : "Применить"}
              </Button>
              <Button disabled={busy} onClick={() => setBulkPanel(null)}>Отмена</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog> : null}</AnimatePresence>
      {feedback && !panel ? <WorkspaceNotice tone={feedbackIsError ? "error" : "success"} className="directory-feedback" role={feedbackIsError ? "alert" : "status"}>{feedback}</WorkspaceNotice> : null}
      <ConfirmActionDialog
        open={pendingPositionDelete !== undefined}
        title="Удалить должность?"
        message={interfaceMessage("Должность «{0}» будет удалена.{1}", [pendingPositionDelete?.name ?? "", pendingPositionDelete?.assignedUsersCount ? interfaceMessage(" Она будет снята у {0} {1}.", [pendingPositionDelete.assignedUsersCount, pendingPositionDelete.assignedUsersCount === 1 ? "сотрудника" : "сотрудников"]) : ""])}
        busy={busy}
        onCancel={() => setPendingPositionDelete(undefined)}
        onConfirm={confirmPositionDelete}
      />
    </section>
  );
}
