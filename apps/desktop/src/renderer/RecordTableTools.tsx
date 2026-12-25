import { useInterfaceMessages } from "./useInterfaceLocale";
import { Menu } from "./workspace-motion";
import { useState, type ReactNode } from "react";
import { MenuItem, MenuList, MenuPopover, MenuTrigger } from "@fluentui/react-components";
import { ArrowSort20Regular, ChevronDown16Regular, ChevronLeft20Regular, ChevronRight20Regular } from "@fluentui/react-icons";

export type TableSort = { key: string; descending: boolean };
export const tableCollator = new Intl.Collator("ru", { numeric: true, sensitivity: "base" });

export function SortHeading({ column, children, sort, onSort }: {
  column: string; children: ReactNode; sort: TableSort; onSort: (key: string) => void;
}) {
  const selected = sort.key === column;
  return <th role="columnheader" scope="col" aria-sort={selected ? sort.descending ? "descending" : "ascending" : undefined}>
    <button type="button" onClick={() => onSort(column)}>{children}<span aria-hidden="true">{selected ? sort.descending ? "↓" : "↑" : "↕"}</span></button>
  </th>;
}

/** Compact access to every sort column when table rows become cards. */
export function RecordCompactTools({ columns, sort, onSort, label, children, iconOnly = false }: {
  columns: readonly (readonly [string, string])[]; sort: TableSort; onSort: (key: string) => void; label: string; children?: ReactNode; iconOnly?: boolean;
}) {
  const interfaceMessage = useInterfaceMessages();
  const active = columns.find(([key]) => key === sort.key);
  return <div className="record-compact-tools">
    {children}
    <Menu positioning="below-end"><MenuTrigger disableButtonEnhancement>
      <button type="button" className="record-compact-sort" data-icon-only={iconOnly || undefined} aria-label={interfaceMessage("Сортировка: {0}", [label])} title={active ? `${active[1]} ${sort.descending ? "↓" : "↑"}` : "Сортировка"} data-active={Boolean(active) || undefined}>
        {iconOnly ? <ArrowSort20Regular aria-hidden="true" /> : <>{active ? `${active[1]} ${sort.descending ? "↓" : "↑"}` : "Сортировка"}<ChevronDown16Regular aria-hidden="true" /></>}
      </button>
    </MenuTrigger><MenuPopover><MenuList>{columns.map(([key, text]) =>
      <MenuItem key={key} aria-current={sort.key === key ? "true" : undefined} onClick={() => onSort(key)}>{text}{sort.key === key ? sort.descending ? " ↓" : " ↑" : ""}</MenuItem>
    )}</MenuList></MenuPopover></Menu>
  </div>;
}

/** Clamp after removals and reset on changed filters without a state-setting effect. */
export function useTablePage(total: number, resetKey: string) {
  const [size, setSize] = useState(25);
  const [position, setPosition] = useState({ key: resetKey, page: 0 });
  const safeSize = Number.isFinite(size) && size > 0 ? size : 25;
  const pages = Math.max(1, Math.ceil(total / safeSize));
  const page = position.key === resetKey ? Math.min(position.page, pages - 1) : 0;
  // Remember the reset, so returning to a previous filter cannot resurrect its old page.
  if (position.key !== resetKey || position.page !== page) setPosition({ key: resetKey, page });
  return { size: safeSize, page, pages, start: page * safeSize,
    setPage: (next: number) => setPosition({ key: resetKey, page: Math.max(0, Math.min(next, pages - 1)) }),
    setSize: (next: number) => { setSize(Number.isFinite(next) && next > 0 ? next : 25); setPosition({ key: resetKey, page: 0 }); },
  };
}

export function RecordTablePager({ total, paging, label }: {
  total: number; paging: ReturnType<typeof useTablePage>; label: string;
}) {
  const interfaceMessage = useInterfaceMessages();
  const start = total ? paging.start + 1 : 0, end = Math.min(total, paging.start + paging.size);
  return <footer className="record-table-footer">
    <span role="status">{total ? interfaceMessage("{0}–{1} из {2}", [paging.start + 1, Math.min(total, paging.start + paging.size), total]) : "Найдено: 0"}</span>
    <div className="record-table-paging">
      <span className="record-page-size"><span className="record-page-size-label">Показывать по</span><Menu positioning="above-end">
        <MenuTrigger disableButtonEnhancement>
          <button type="button" className="record-page-size-trigger" aria-label={interfaceMessage("Количество строк на странице: {0}. {1}", [paging.size, label])} aria-haspopup="menu">
            <span className="record-page-size-value">{paging.size}</span><span className="record-mobile-range" aria-hidden="true">{start}–{end} / {total}</span><ChevronDown16Regular aria-hidden="true" />
          </button>
        </MenuTrigger>
        <MenuPopover className="record-page-size-popover">
          <MenuList>{[10, 25, 50].map(value => <MenuItem key={value} aria-current={paging.size === value ? "true" : undefined} onClick={() => paging.setSize(value)}>{value}</MenuItem>)}</MenuList>
        </MenuPopover>
      </Menu></span>
      {paging.pages > 1 ? <div className="record-page-controls">
        <button type="button" className="record-page-nav" aria-label={interfaceMessage("Предыдущая страница: {0}", [label])} disabled={paging.page === 0} onClick={() => paging.setPage(paging.page - 1)}><ChevronLeft20Regular /></button>
        <span className="record-page-position" aria-label={interfaceMessage("Страница {0} из {1}", [paging.page + 1, paging.pages])}><span className="record-page-position-full">{interfaceMessage("Страница {0} из {1}", [paging.page + 1, paging.pages])}</span><span className="record-mobile-page-position" aria-hidden="true">{paging.page + 1}/{paging.pages}</span></span>
        <button type="button" className="record-page-nav" aria-label={interfaceMessage("Следующая страница: {0}", [label])} disabled={paging.page === paging.pages - 1} onClick={() => paging.setPage(paging.page + 1)}><ChevronRight20Regular /></button>
      </div> : null}
    </div>
  </footer>;
}

/** Labels for the compact layout; native column headings remain available. */
export function RecordMobileLabel({ children }: { children: ReactNode }) {
  return <span className="record-mobile-label">{children}</span>;
}
