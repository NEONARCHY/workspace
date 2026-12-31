import { useEffect, useRef, useState } from "react";
import { Button, Checkbox, Input } from "@fluentui/react-components";
import type { OnecReceipt, OnecReceiptPage, ProjectOnecSummary } from "@yuksalish/contracts";
import { useInterfaceMessages } from "./useInterfaceLocale";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { exactBudgetMoney } from "./project-budget-money";
import { assignOnecReceipt, loadOnecReceipts } from "./workspace-api";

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
const money = (rows: readonly { readonly currency: string; readonly amount: string }[]) =>
  rows.length ? rows.map((row) => exactBudgetMoney(row.amount, row.currency)).join(" · ") : "0";

export function ProjectOnecSection({ token, projectId, onec, onChanged }: Props) {
  const interfaceMessage = useInterfaceMessages();
  const [choosing, setChoosing] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState<OnecReceiptPage>();
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (choosing) searchRef.current?.focus(); }, [choosing]);
  useEffect(() => {
    if (!choosing) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void loadOnecReceipts(token, search).then((value) => {
        if (!cancelled) setPage(value);
      }).catch((failure: unknown) => {
        if (!cancelled) setError(failure instanceof Error ? failure.message : "Не удалось загрузить поступления.");
      });
    }, search ? 300 : 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [choosing, search, token, refresh]);
  const assign = async (receipt: OnecReceipt, target: string | null) => {
    if (busy) return;
    setBusy(true); setError("");
    try {
      await assignOnecReceipt(token, receipt.id, {
        projectId: target, expectedProjectId: receipt.projectId,
        rememberContract: target !== null && remember && receipt.hasContract,
      });
      await onChanged();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Не удалось сохранить поступление.");
    } finally {
      setBusy(false); setRefresh((value) => value + 1);
    }
  };
  const table = (rows: readonly OnecReceipt[], label: string, action: string, target: string | null) =>
    <div className="project-budget-table"><table aria-label={label}>
      <thead><tr><th>Дата</th><th>От кого</th><th>Назначение</th><th>Сумма</th>{onec.canAssign ? <th>Действие</th> : null}</tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}>
        <td>{day(row.receivedOn)}<small>№ {row.number}</small></td>
        <td>{row.counterparty || "Не указан"}{row.contractTitle ? <small>{row.contractTitle}</small> : null}</td>
        <td>{row.purpose}</td>
        <td>{exactBudgetMoney(row.amount, row.currency)}</td>
        {onec.canAssign ? <td><Button size="small" disabled={busy}
          aria-label={`${action}: № ${row.number}`} onClick={() => void assign(row, target)}>{action}</Button></td> : null}
      </tr>)}</tbody>
    </table></div>;
  return <section className="project-onec-section" aria-label="Деньги проекта из 1С">
    <h3>Деньги проекта из 1С</h3>
    <p>{interfaceMessage("Остаток: ", [])}<strong>{money(onec.balanceByCurrency)}</strong></p>
    <p>{interfaceMessage("Поступило: ", [])}{money(onec.receivedByCurrency)}</p>
    <p>{interfaceMessage("Остаток равен поступлениям из 1С с {0} минус все выполненные заявки на оплату этого проекта.", [day(onec.sync.startDate)])}</p>
    {onec.sync.lastErrorCode ? <WorkspaceNotice tone="error" role="status">{onec.sync.lastSuccessAt
      ? interfaceMessage("Нет связи с 1С. Показаны данные на {0}.", [syncTime.format(new Date(onec.sync.lastSuccessAt))])
      : "Данные из 1С ещё не загружены: нет связи."}</WorkspaceNotice>
      : onec.sync.lastSuccessAt ? <p>{interfaceMessage("Обновлено из 1С: {0}", [syncTime.format(new Date(onec.sync.lastSuccessAt))])}</p> : null}
    {onec.receipts.length ? table(onec.receipts, "Поступления проекта", "Убрать", null) : <p>В проект ещё не добавлены поступления.</p>}
    {onec.receiptCount > onec.receipts.length ? <p>{interfaceMessage("Показаны последние {0} из {1}. В остатке учтены все.", [String(onec.receipts.length), String(onec.receiptCount)])}</p> : null}
    {error ? <WorkspaceNotice tone="error" role="alert">{error}</WorkspaceNotice> : null}
    {onec.canAssign ? choosing ? <>
      <h3>Нераспределённые поступления</h3>
      <label>Поиск поступления<Input ref={searchRef} maxLength={200} value={search}
        placeholder="Номер, плательщик, договор или назначение" onChange={(_, data) => setSearch(data.value)} /></label>
      <Checkbox checked={remember} disabled={busy} onChange={(_, data) => setRemember(data.checked === true)}
        label="Добавлять в этот проект все поступления по тому же договору, включая будущие" />
      {page ? page.items.length ? table(page.items, "Нераспределённые поступления", "Добавить", projectId)
        : <p>Нераспределённых поступлений не найдено.</p> : error ? null : <p role="status">Загружаем поступления…</p>}
      {page && page.total > page.items.length ? <p>{interfaceMessage("Показано {0} из {1}. Уточните поиск.", [String(page.items.length), String(page.total)])}</p> : null}
      <Button disabled={busy} onClick={() => { setChoosing(false); setError(""); }}>Готово</Button>
    </> : <Button onClick={() => setChoosing(true)}>Добавить поступление из 1С</Button> : null}
  </section>;
}
