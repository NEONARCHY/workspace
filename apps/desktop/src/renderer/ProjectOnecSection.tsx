import { useEffect, useRef, useState } from "react";
import { Button, Input } from "@fluentui/react-components";
import type { OnecContract, ProjectOnecSummary } from "@yuksalish/contracts";
import { useInterfaceMessages } from "./useInterfaceLocale";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { exactBudgetMoney } from "./project-budget-money";
import { assignOnecContract, loadOnecContracts } from "./workspace-api";

interface Props {
  readonly token: string;
  readonly projectId: string;
  readonly onec: ProjectOnecSummary;
  readonly onChanged: () => Promise<void>;
}
const syncTime = new Intl.DateTimeFormat("ru-RU", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Tashkent",
});
const day = (value: string) => value.split("-").reverse().join(".");
// Keep the digits of one amount on one line.
const uzs = (value: string) => exactBudgetMoney(value, "UZS").replace(/\s(?=\d)/g, "\u00a0");

export function ProjectOnecSection({ token, projectId, onec, onChanged }: Props) {
  const interfaceMessage = useInterfaceMessages();
  const [choosing, setChoosing] = useState(false);
  const [search, setSearch] = useState("");
  const [waiting, setWaiting] = useState<readonly OnecContract[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (choosing) searchRef.current?.focus(); }, [choosing]);
  useEffect(() => {
    if (!choosing) return;
    let cancelled = false;
    void loadOnecContracts(token).then((value) => {
      if (!cancelled) setWaiting(value.items);
    }).catch((failure: unknown) => {
      if (!cancelled) setError(failure instanceof Error ? failure.message : "Не удалось загрузить договоры.");
    });
    return () => { cancelled = true; };
  }, [choosing, token, refresh]);
  const assign = async (contract: OnecContract, target: string | null) => {
    if (busy) return;
    setBusy(true); setError("");
    try {
      await assignOnecContract(token, contract.id, { projectId: target, expectedProjectId: contract.projectId });
      await onChanged();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Не удалось сохранить привязку.");
    } finally {
      setBusy(false); setRefresh((value) => value + 1);
    }
  };
  const table = (rows: readonly OnecContract[], label: string, action: string, target: string | null) =>
    <div className="project-budget-table"><table aria-label={label}>
      <thead><tr><th>Донор и договор</th><th>Поступило</th><th>Списано в 1С</th><th>Остаток в 1С</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}>
        <td>{row.donor}<small>{row.contract}</small>{row.subsidy ? <small>Субсидия</small> : null}
          {row.active ? null : <small>Договора больше нет в ведомости 1С, его суммы не учитываются.</small>}
          {onec.canAssign ? <Button size="small" disabled={busy}
            aria-label={interfaceMessage(target ? "Привязать договор {0}" : "Отвязать договор {0}", [row.contract])} onClick={() => void assign(row, target)}>{action}</Button> : null}</td>
        <td>{uzs(row.received)}</td><td>{uzs(row.spent)}</td><td>{uzs(row.remaining)}</td>
      </tr>)}</tbody>
    </table></div>;
  const needle = search.trim().toLocaleLowerCase("ru");
  const found = waiting?.filter((row) => `${row.donor} ${row.contract}`.toLocaleLowerCase("ru").includes(needle));
  const start = day(onec.sync.startDate);
  const updated = onec.sync.lastSuccessAt ? syncTime.format(new Date(onec.sync.lastSuccessAt)) : "";
  return <section className="project-onec-section" aria-label="Деньги проекта из 1С">
    <h3>Деньги проекта из 1С</h3>
    {!updated ? <WorkspaceNotice tone="error" role="status">Данные из 1С ещё не загружены.</WorkspaceNotice>
      : onec.sync.stale ? <WorkspaceNotice tone="error" role="status">{interfaceMessage("Данные из 1С давно не обновлялись. Показаны данные на {0}.", [updated])}</WorkspaceNotice>
        : <p>{interfaceMessage("Обновлено из 1С: {0}", [updated])}</p>}
    {onec.contracts.length ? <>
      <p><strong>{interfaceMessage("Остаток: {0}", [uzs(onec.balance)])}</strong></p>
      <p>{interfaceMessage("Было на {0}: {1}", [start, uzs(onec.opening)])}</p>
      <p>{interfaceMessage("Поступило: {0}", [uzs(onec.received)])}</p>
      <p>{interfaceMessage("Оплачено заявками в Workspace: {0}", [uzs(onec.paidInWorkspace)])}</p>
      <p>{interfaceMessage("По учёту 1С списано {0}, остаток {1}", [uzs(onec.spentInOnec), uzs(onec.balanceInOnec)])}</p>
      <p>{interfaceMessage("Деньги на {0} и поступления из 1С минус выполненные в Workspace заявки на оплату в сумах с этой даты.", [start])}</p>
      {table(onec.contracts, "Договоры проекта в 1С", "Отвязать", null)}
    </> : <p>К проекту ещё не привязан договор из 1С.</p>}
    {error ? <WorkspaceNotice tone="error" role="alert">{error}</WorkspaceNotice> : null}
    {onec.canAssign ? choosing ? <>
      <h3>Непривязанные договоры из 1С</h3>
      <label>Поиск договора<Input ref={searchRef} maxLength={200} value={search}
        placeholder="Донор или номер договора" onChange={(_, data) => setSearch(data.value)} /></label>
      {found ? found.length ? table(found, "Непривязанные договоры из 1С", "Привязать", projectId)
        : <p>Непривязанных договоров не найдено.</p> : error ? null : <p role="status">Загружаем договоры…</p>}
      <Button disabled={busy} onClick={() => { setChoosing(false); setError(""); }}>Готово</Button>
    </> : <Button onClick={() => setChoosing(true)}>Привязать договор из 1С</Button> : null}
  </section>;
}
