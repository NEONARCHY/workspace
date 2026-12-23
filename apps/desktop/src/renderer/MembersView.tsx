import { useInterfaceMessages } from "./useInterfaceLocale";
import { workspaceDateTimeFormatter } from "./date-time-format";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { LoadingSkeleton, SkeletonBlock, SkeletonTableRows } from "./LoadingSkeleton";
import { WorkspaceSectionHeader } from "./WorkspaceSectionHeader";
import { memo, useEffect, useId, useMemo, useRef, useState } from "react";

import type { MemberDirectoryItem, MembersRegistry } from "@yuksalish/contracts";
import { Avatar, Badge, Button } from "@fluentui/react-components";
import { Input } from "./WorkspaceInput";
import { ArrowClockwise20Regular, Search20Regular } from "@fluentui/react-icons";

import { RecordCompactTools, RecordTablePager, SortHeading, tableCollator, useTablePage, type TableSort } from "./RecordTableTools";
import { WorkspaceSelect as Select } from "./WorkspaceSelect";
import { WorkspaceDateTimePicker } from "./WorkspaceDateTimePicker";

interface MembersViewProps {
  readonly registry?: MembersRegistry;
  readonly loading: boolean;
  readonly error?: string;
  readonly onRefresh: () => void;
}

const genderLabel: Record<string, string> = { male: "Мужской", female: "Женский" };
const displayName = (member: MemberDirectoryItem) =>
  [member.firstName, member.lastName].filter(Boolean).join(" ") || member.username || `Член №${member.id}`;
const dateText = (value?: string | null) => value ? workspaceDateTimeFormatter({ dateStyle: "medium" }).format(new Date(value)) : "—";

function recentMembersStart(generatedAt?: string | null) {
  const reference = generatedAt ? new Date(generatedAt) : new Date();
  reference.setDate(reference.getDate() - 30);
  return reference.toISOString().slice(0, 10);
}

const memberColumns = [["name", "Член"], ["region", "Регион"], ["sphere", "Сфера"], ["gender", "Пол"], ["createdAt", "Регистрация"], ["status", "Статус"]] as const;
const MembersRecords = memo(function MembersRecords({ members, filterKey, onOpen, loading = false }: {
  readonly loading?: boolean;
  readonly members: readonly MemberDirectoryItem[];
  readonly filterKey: string;
  readonly onOpen: (member: MemberDirectoryItem) => void;
}) {
  const [sort, setSort] = useState<TableSort>({ key: "createdAt", descending: true });
  const sorted = useMemo(() => [...members].sort((left, right) => {
    const value = (member: MemberDirectoryItem) => {
      if (sort.key === "region") return member.regionNameRu ?? "";
      if (sort.key === "sphere") return member.sphereNameRu ?? "";
      if (sort.key === "gender") return genderLabel[member.gender ?? ""] ?? "";
      if (sort.key === "status") return member.status;
      if (sort.key === "createdAt") return member.createdAt;
      return displayName(member);
    };
    return tableCollator.compare(value(left), value(right)) * (sort.descending ? -1 : 1);
  }), [members, sort]);
  const paging = useTablePage(sorted.length, `${filterKey}:${sort.key}:${sort.descending}`);
  const pageMembers = sorted.slice(paging.start, paging.start + paging.size);
  const changeSort = (key: string) => setSort({ key, descending: sort.key === key && !sort.descending });
  return <div className="record-table-frame members-records">
    <RecordCompactTools columns={memberColumns} sort={sort} onSort={changeSort} label="члены организации" />
    <div className="record-table-scroll" role="region" aria-label="Реестр членов" tabIndex={0} aria-busy={loading}>
      <table role="table" className="record-table members-record-table" aria-label="Члены организации">
        <thead role="rowgroup"><tr role="row">
          {memberColumns.map(([column, label]) =>
            <SortHeading key={column} column={column} sort={sort} onSort={changeSort}>{label}</SortHeading>)}
        </tr></thead>
        {loading ? <SkeletonTableRows columns={6} rows={7} rowClassName="record-row member-row" personColumn={0} label="Загружаем реестр членов…" /> : <tbody role="rowgroup">{pageMembers.map((member) => <tr role="row" key={member.id} className="record-row member-row">
          <td role="cell" className="record-title"><span className="record-person"><Avatar name={displayName(member)} size={36} color="colorful" aria-hidden="true" /><span><button type="button" className="record-open" onClick={() => onOpen(member)}><strong>{displayName(member)}</strong></button><small>{member.username ? `@${member.username}` : `ID ${member.id}`}</small></span></span></td>
          <td role="cell"><span className="record-mobile-label">Регион</span>{member.regionNameRu ?? "Не указан"}</td>
          <td role="cell"><span className="record-mobile-label">Сфера</span>{member.sphereNameRu ?? "Не указана"}</td>
          <td role="cell"><span className="record-mobile-label">Пол</span>{genderLabel[member.gender ?? ""] ?? "Не указан"}</td>
          <td role="cell" className="record-deadline"><span className="record-mobile-label">Регистрация</span>{dateText(member.createdAt)}</td>
          <td role="cell"><span className="record-mobile-label">Статус</span><Badge appearance="tint" color={member.status === "active" ? "success" : "subtle"}>{member.status === "active" ? "Активен" : member.status}</Badge></td>
        </tr>)}</tbody>}
      </table>
      {!loading && !members.length ? <div className="record-table-empty"><strong>Члены не найдены</strong><span>Измените условия поиска или фильтры.</span></div> : null}
    </div>
    {!loading && <RecordTablePager total={sorted.length} paging={paging} label="члены" />}
  </div>;
});

export function MembersView({ registry, loading, error, onRefresh }: MembersViewProps) {
  const interfaceMessage = useInterfaceMessages();
  const [query, setQuery] = useState("");
  const [regionId, setRegionId] = useState("all");
  const [sphereId, setSphereId] = useState("all");
  const [gender, setGender] = useState("all");
  const [createdFrom, setCreatedFrom] = useState("");
  const [createdTo, setCreatedTo] = useState("");
  const [selected, setSelected] = useState<MemberDirectoryItem>();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersId = useId();
  const appliedDefaultPeriod = useRef(false);
  useEffect(() => {
    if (registry?.configured && !appliedDefaultPeriod.current) {
      setCreatedFrom(recentMembersStart(registry.generatedAt));
      appliedDefaultPeriod.current = true;
    }
  }, [registry]);
  const memberIndex = useMemo(() => (registry?.members ?? []).map(member => ({ member,
    searchable: `${displayName(member)} ${member.username ?? ""} ${member.phone ?? ""} ${member.telegramId ?? ""}`.toLocaleLowerCase("ru"),
    registered: member.createdAt.slice(0, 10),
  })), [registry?.members]);
  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("ru");
    return memberIndex.filter(({ member, searchable, registered }) => {
      return (!needle || searchable.includes(needle))
        && (regionId === "all" || member.regionId === Number(regionId))
        && (sphereId === "all" || member.sphereId === Number(sphereId))
        && (gender === "all" || member.gender === gender)
        && (!createdFrom || registered >= createdFrom)
        && (!createdTo || registered <= createdTo);
    }).map(item => item.member);
  }, [createdFrom, createdTo, gender, query, regionId, memberIndex, sphereId]);
  const regionalRanking = useMemo(() => {
    if (!registry) return [];
    const regionNames = new Map(registry.regions.map((region) => [region.id, region.nameRu]));
    const counts = new Map<number | null, number>();
    for (const member of visible) {
      const key = member.regionId ?? null;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([region, count]) => ({
        region: region === null ? "Регион не указан" : regionNames.get(region) ?? "Регион не указан",
        count,
      }))
      .sort((left, right) => right.count - left.count || tableCollator.compare(left.region, right.region));
  }, [registry, visible]);
  const filtersApplied = Boolean(query || regionId !== "all" || sphereId !== "all" || gender !== "all" || createdFrom || createdTo);
  const filterCount = [regionId !== "all", sphereId !== "all", gender !== "all", Boolean(createdFrom), Boolean(createdTo)].filter(Boolean).length;
  const selectionStats = useMemo(() => {
    const regions = new Set<number>(); let active = 0;
    for (const member of visible) { if (member.regionId) regions.add(member.regionId); if (member.status === "active") active++; }
    return { regions: regions.size, active };
  }, [visible]);
  const clearFilters = () => { setQuery(""); setRegionId("all"); setSphereId("all"); setGender("all"); setCreatedFrom(""); setCreatedTo(""); };

  if (error && !registry) return <section className="workspace-view workspace-queue members-view members-state"><WorkspaceSectionHeader motif="members"><div><h1>Работа с членами</h1><p>Реестр и региональный состав</p></div></WorkspaceSectionHeader><WorkspaceNotice tone="error" role="alert">{error}</WorkspaceNotice><Button appearance="primary" icon={<ArrowClockwise20Regular />} onClick={onRefresh}>Повторить</Button></section>;
  if (registry && !registry.configured) return <section className="workspace-view workspace-queue members-view members-state"><WorkspaceSectionHeader motif="members"><div><h1>Работа с членами</h1><p>Реестр и региональный состав</p></div></WorkspaceSectionHeader><p>Интеграция с реестром ещё не настроена. Администратор должен подключить защищённый read-only API на хостинге.</p></section>;

  return <section className="workspace-view workspace-queue members-view" aria-label="Работа с членами">
    <WorkspaceSectionHeader motif="members" className="section-toolbar members-toolbar"><div><h1>Работа с членами</h1>{registry ? <p>{interfaceMessage("{0} членов в реестре · данные обновляются безопасно с хостинга", [registry.members.length.toLocaleString("ru-RU")])}</p> : <LoadingSkeleton layout="lines" rows={1} />}</div><div className="toolbar-actions"><Button icon={<ArrowClockwise20Regular />} disabled={loading} onClick={onRefresh}>{loading ? "Обновляем…" : "Обновить"}</Button></div></WorkspaceSectionHeader>
    <div className="members-summary" aria-label="Сводка текущей выборки"><div><strong>{registry ? visible.length.toLocaleString("ru-RU") : <SkeletonBlock width="48px" height="28px" />}</strong><span>в текущей выборке</span></div><div><strong>{registry ? selectionStats.regions : <SkeletonBlock width="48px" height="28px" />}</strong><span>регионов</span></div><div><strong>{registry ? selectionStats.active.toLocaleString("ru-RU") : <SkeletonBlock width="48px" height="28px" />}</strong><span>активных</span></div></div>
    <section className="members-regional-ranking" aria-labelledby="members-regional-ranking-title">
      <div className="members-ranking-heading"><div><h2 id="members-regional-ranking-title">Рейтинг регионов</h2><p>Состав по регионам с учётом текущих фильтров.</p></div><strong>{registry ? visible.length.toLocaleString("ru-RU") : <SkeletonBlock width="48px" height="28px" />}</strong></div>
      {!registry ? <LoadingSkeleton layout="custom" label="Загрузка рейтинга регионов"><ol className="members-ranking-list">{Array.from({ length: 3 }, (_, index) => <li key={index}><div className="members-ranking-label"><SkeletonBlock width="28px" height="28px" /><SkeletonBlock width="60%" /><SkeletonBlock width="32px" /></div><div className="members-ranking-track"><SkeletonBlock height="100%" /></div></li>)}</ol></LoadingSkeleton> : regionalRanking.length ? <ol className="members-ranking-list">{regionalRanking.map((item, index) => <li key={item.region}>
        <div className="members-ranking-label"><span className="members-ranking-place">{index + 1}</span><span>{item.region}</span><strong>{item.count.toLocaleString("ru-RU")}</strong></div>
        <div className="members-ranking-track" aria-hidden="true"><span style={{ width: `${(item.count / regionalRanking[0]!.count) * 100}%` }} /></div>
      </li>)}</ol> : <p className="members-ranking-empty">За выбранный период новых участников пока нет.</p>}
    </section>
    <div className="members-search-row">
      <Input className="employee-search" contentBefore={<Search20Regular />} aria-label="Поиск членов" placeholder="Имя, логин, телефон или Telegram ID" value={query} onChange={(_, data) => setQuery(data.value)} />
      <Button className="members-filter-toggle" aria-label="Фильтры реестра" aria-expanded={filtersOpen} aria-controls={filtersId} onClick={() => setFiltersOpen(value => !value)}>{interfaceMessage("Фильтры{0}", [filterCount ? ` · ${filterCount}` : ""])}</Button>
    </div>
    <div id={filtersId} className="record-list-controls members-controls" data-expanded={filtersOpen}>
      <label>Регион<Select aria-label="Фильтр по региону" value={regionId} onChange={(event) => setRegionId(event.target.value)}><option value="all">Все регионы</option>{registry?.regions.map((item) => <option key={item.id} value={item.id}>{item.nameRu}</option>)}</Select></label>
      <label>Сфера<Select aria-label="Фильтр по сфере" value={sphereId} onChange={(event) => setSphereId(event.target.value)}><option value="all">Все сферы</option>{registry?.spheres.map((item) => <option key={item.id} value={item.id}>{item.nameRu}</option>)}</Select></label>
      <label>Пол<Select aria-label="Фильтр по полу" value={gender} onChange={(event) => setGender(event.target.value)}><option value="all">Все</option><option value="male">Мужской</option><option value="female">Женский</option></Select></label>
      <label>С даты<WorkspaceDateTimePicker mode="date" ariaLabel="Дата регистрации с" value={createdFrom} onChange={setCreatedFrom} /></label>
      <label>По дату<WorkspaceDateTimePicker mode="date" ariaLabel="Дата регистрации по" value={createdTo} min={createdFrom} onChange={setCreatedTo} /></label>
      {filtersApplied ? <Button appearance="subtle" onClick={clearFilters}>Сбросить фильтры</Button> : null}
    </div>
    <div className="members-content"><MembersRecords loading={!registry} members={visible} filterKey={`${query}:${regionId}:${sphereId}:${gender}:${createdFrom}:${createdTo}`} onOpen={setSelected} />
      {selected ? <aside className="member-inspector" aria-label={interfaceMessage("Карточка: {0}", [displayName(selected)])}><div><Avatar name={displayName(selected)} size={48} color="colorful" /><span><h2>{displayName(selected)}</h2><p>{selected.username ? `@${selected.username}` : `ID ${selected.id}`}</p></span></div><dl><dt>Регион</dt><dd>{selected.regionNameRu ?? "Не указан"}</dd><dt>Сфера</dt><dd>{selected.sphereNameRu ?? "Не указана"}</dd><dt>Пол</dt><dd>{genderLabel[selected.gender ?? ""] ?? "Не указан"}</dd><dt>Дата регистрации</dt><dd>{dateText(selected.createdAt)}</dd><dt>Телефон</dt><dd>{selected.phone ?? "Не указан"}</dd><dt>Статус</dt><dd>{selected.status === "active" ? "Активен" : selected.status}</dd></dl><Button appearance="subtle" onClick={() => setSelected(undefined)}>Закрыть карточку</Button></aside> : null}
    </div>
  </section>;
}
