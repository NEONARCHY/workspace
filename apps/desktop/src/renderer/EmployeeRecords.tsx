import { useInterfaceMessages } from "./useInterfaceLocale";
import { useMemo, useState } from "react";
import { Badge, Checkbox, useRestoreFocusTarget } from "@fluentui/react-components";
import { Warning16Regular } from "@fluentui/react-icons";
import type { DirectoryEmployee, WorkspaceDepartment, WorkspaceRole } from "@yuksalish/contracts";
import { RecordCompactTools, RecordMobileLabel, RecordTablePager, SortHeading, tableCollator, useTablePage, type TableSort } from "./RecordTableTools";
import { EmployeeProfileLink } from "./EmployeeProfileLink";
import { ProfileAvatar } from "./ProfileAvatar";
import { DepartmentIcon } from "./DepartmentIcon";
import { SkeletonTableRows } from "./LoadingSkeleton";

export const employeeRoleLabels: Record<WorkspaceRole, string> = { superadmin: "Суперадминистратор", admin: "Администратор", manager: "Руководитель", employee: "Сотрудник" };
export const employeeStatusLabel = (status: string) => ({ active: "Активен", pending: "Ожидает активации", invited: "Приглашён", disabled: "Отключён", blocked: "Заблокирован", archived: "Уволен" })[status] ?? status;
const columns = [["name", "Сотрудник"], ["position", "Должность"], ["department", "Подразделение"], ["username", "Логин"], ["role", "Роль"], ["status", "Состояние"]] as const;

export function EmployeeRecords({ token, employees, departments, filterKey, selectedIds, onOpen, onToggle, onTogglePage, loading = false }: {
  readonly loading?: boolean;
  token: string;
  employees: readonly DirectoryEmployee[];
  departments: readonly WorkspaceDepartment[];
  filterKey: string;
  selectedIds: ReadonlySet<string>;
  onOpen: (employee: DirectoryEmployee) => void;
  onToggle: (employeeId: string, selected: boolean) => void;
  onTogglePage: (employeeIds: readonly string[], selected: boolean) => void;
}) {
  const interfaceMessage = useInterfaceMessages();
  const [sort, setSort] = useState<TableSort>({ key: "name", descending: false });
  const restoreFocusTarget = useRestoreFocusTarget();
  const departmentNames = useMemo(() => new Map(departments.map((department) => [department.id, department.name])), [departments]);
  const departmentById = useMemo(() => new Map(departments.map((department) => [department.id, department])), [departments]);
  const sorted = useMemo(() => [...employees].sort((a, b) => {
    const value = (employee: DirectoryEmployee) => sort.key === "position" ? employee.jobTitle ?? ""
      : sort.key === "department" ? departmentNames.get(employee.departmentId ?? "") ?? ""
      : sort.key === "username" ? employee.username : sort.key === "role" ? employeeRoleLabels[employee.role]
      : sort.key === "status" ? employeeStatusLabel(employee.status) : employee.name;
    return tableCollator.compare(value(a), value(b)) * (sort.descending ? -1 : 1);
  }), [departmentNames, employees, sort]);
  const paging = useTablePage(sorted.length, `${filterKey}:${sort.key}:${sort.descending}`);
  const onSort = (key: string) => setSort({ key, descending: sort.key === key && !sort.descending });
  const pageEmployees = sorted.slice(paging.start, paging.start + paging.size);
  const selectedOnPage = pageEmployees.filter((employee) => selectedIds.has(employee.id)).length;
  const pageSelection = selectedOnPage === 0 ? false : selectedOnPage === pageEmployees.length ? true : "mixed";
  return <div className="record-table-frame employee-records">
    <RecordCompactTools columns={columns} sort={sort} onSort={onSort} label="сотрудники">
      <Checkbox aria-label="Выбрать видимую страницу сотрудников" checked={pageSelection} disabled={!pageEmployees.length}
        onChange={(_, data) => onTogglePage(pageEmployees.map(employee => employee.id), data.checked === true)} />
    </RecordCompactTools>
    <div className="record-table-scroll" role="region" aria-label="Список сотрудников" tabIndex={0} aria-busy={loading}>
      <table role="table" className="record-table employee-record-table" aria-label="Сотрудники">
        <thead role="rowgroup"><tr role="row">
          <th role="columnheader" className="record-selection-heading" scope="col">
            <Checkbox
              aria-label="Выбрать сотрудников на странице"
              checked={pageSelection}
              disabled={!pageEmployees.length}
              onChange={(_, data) => onTogglePage(pageEmployees.map((employee) => employee.id), data.checked === true)}
            />
          </th>
          {columns.map(([column, label]) => <SortHeading key={column} column={column} sort={sort} onSort={onSort}>{label}</SortHeading>)}
        </tr></thead>
        {loading ? <SkeletonTableRows columns={7} rows={7} label="Загружаем сотрудников и должности" rowClassName="record-row employee-row" selectionColumn={0} personColumn={1} /> : <tbody role="rowgroup">{pageEmployees.map(employee => <tr role="row"
          className={`record-row employee-row${selectedIds.has(employee.id) ? " selected" : ""}`}
          aria-selected={selectedIds.has(employee.id)}
          key={employee.id}
          onClick={event => {
            if ((event.target as HTMLElement).closest("button, input, select, a")) return;
            onToggle(employee.id, !selectedIds.has(employee.id));
          }}
        >
          <td role="cell" className="record-selection-cell"><span className="list-row-hover-wash" aria-hidden="true" /><Checkbox aria-label={interfaceMessage("Выбрать сотрудника: {0}", [employee.name])} checked={selectedIds.has(employee.id)} onChange={(_, data) => onToggle(employee.id, data.checked === true)} /></td>
          <td role="cell"><span className="record-person employee-person"><EmployeeProfileLink userId={employee.id} personName={employee.name} className="employee-record-profile"><ProfileAvatar person={employee} token={token} size={36} aria-hidden={true} /><span><strong translate="no">{employee.name}</strong><small>@{employee.username}</small></span></EmployeeProfileLink><button {...restoreFocusTarget} type="button" className="employee-record-manage" aria-haspopup="dialog" aria-label={interfaceMessage("Управление сотрудником: {0}", [employee.name])} onClick={() => onOpen(employee)}>Управление</button></span></td>
          <td role="cell" className="employee-position"><RecordMobileLabel>Должность</RecordMobileLabel>
            {employee.jobTitle ? employee.jobTitle : (
              <span className="employee-position-missing" title="Должность не назначена">
                <Warning16Regular aria-hidden="true" />
                <span>Не назначена</span>
              </span>
            )}
          </td>
          <td role="cell" className="employee-department"><RecordMobileLabel>Подразделение</RecordMobileLabel>{departmentById.get(employee.departmentId ?? "") ? <span className="employee-department-name"><DepartmentIcon iconKey={departmentById.get(employee.departmentId ?? "")?.iconKey} />{departmentNames.get(employee.departmentId ?? "")}</span> : "Не назначено"}</td>
          <td role="cell" className="record-username"><RecordMobileLabel>Логин</RecordMobileLabel>@{employee.username}</td>
          <td role="cell"><RecordMobileLabel>Роль</RecordMobileLabel><span className={`role-mark role-${employee.role}`}>{employeeRoleLabels[employee.role]}</span></td>
          <td role="cell"><RecordMobileLabel>Состояние</RecordMobileLabel><Badge appearance="tint" color={employee.status === "active" ? "success" : employee.status === "invited" ? "brand" : employee.status === "archived" ? "subtle" : "warning"}>{employeeStatusLabel(employee.status)}</Badge></td>
        </tr>)}</tbody>}
      </table>
      {!loading && !employees.length && <div className="record-table-empty"><strong>Сотрудники не найдены</strong><span>Измените поисковый запрос или фильтры.</span></div>}
    </div>
    {!loading && <RecordTablePager total={sorted.length} paging={paging} label="сотрудники" />}
  </div>;
}
