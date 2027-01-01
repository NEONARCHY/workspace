import { useInterfaceMessages } from "./useInterfaceLocale";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { LoadingSkeleton, SkeletonBlock, SkeletonTableRows } from "./LoadingSkeleton";
import { useEffect, useRef, useState } from "react";
import { Button, DialogSurface, Input } from "@fluentui/react-components";
import type { ProjectBudgetArticleInput, ProjectBudgetPlan, ProjectBudgetSummary, ProjectHubProject } from "@yuksalish/contracts";
import { WorkspaceDialog, focusWorkspaceDialog } from "./WorkspaceDialog";
import { WorkspaceSelect } from "./WorkspaceSelect";
import { addProjectBudgetArticle, loadProjectBudget, updateProjectBudgetPlan } from "./workspace-api";
import { ProjectOnecSection } from "./ProjectOnecSection";
import { exactBudgetMoney } from "./project-budget-money";
import "./project-budget.css";

interface Props {
  readonly token: string;
  readonly project: ProjectHubProject;
  readonly onClose: () => void;
  readonly onPlanSaved?: (plan: ProjectBudgetPlan) => void;
}
const empty: ProjectBudgetArticleInput = { title: "", amount: "0", currency: "UZS", funding: "unspecified" };
const changeTime = new Intl.DateTimeFormat("ru-RU", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Tashkent",
});
export function ProjectBudgetDialog({ token, project, onClose, onPlanSaved }: Props) {
  const interfaceMessage = useInterfaceMessages();
  const surface = useRef<HTMLDivElement>(null);
  const [summary, setSummary] = useState<ProjectBudgetSummary>();
  const [planDraft, setPlanDraft] = useState<{ amount: string; currency: ProjectBudgetPlan["currency"] }>();
  const [planNotice, setPlanNotice] = useState("");
  const plan = summary?.plan ?? project;
  const canEditPlan = summary?.canEditPlan === true;
  const planAmount = Number(planDraft?.amount);
  const validPlanAmount = /^[0-9]+$/.test(planDraft?.amount ?? "") && Number.isSafeInteger(planAmount);
  const planInputRef = useRef<HTMLInputElement>(null);
  const editPlanRef = useRef<HTMLButtonElement>(null);
  const hadPlanDraft = useRef(false);
  const editingPlan = !!planDraft && canEditPlan;
  const [article, setArticle] = useState<ProjectBudgetArticleInput>({ ...empty, currency: project.currency });
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [creationKey, setCreationKey] = useState(() => crypto.randomUUID());
  const articleFormRef = useRef<HTMLFormElement>(null);
  const addArticleRef = useRef<HTMLButtonElement>(null);
  const hadArticleForm = useRef(false);
  useEffect(() => {
    // The initial surface can contain only disabled controls until its read finishes.
    if (!busy) focusWorkspaceDialog(surface.current);
  }, [busy]);
  useEffect(() => {
    if (busy) return;
    if (editingPlan) planInputRef.current?.focus();
    else if (hadPlanDraft.current) editPlanRef.current?.focus();
    hadPlanDraft.current = editingPlan;
  }, [busy, editingPlan]);
  useEffect(() => {
    // Opening replaces the focused footer button; saving temporarily disables
    // it. Keep the modal focus inside the usable form, also after a retry error.
    if (busy) return;
    if (adding) articleFormRef.current?.querySelector<HTMLInputElement>("input")?.focus();
    else if (hadArticleForm.current) addArticleRef.current?.focus();
    hadArticleForm.current = adding;
  }, [adding, busy]);
  useEffect(() => {
    let cancelled = false;
    void loadProjectBudget(token, project.id).then((value) => {
      if (!cancelled) setSummary(value);
    }).catch((failure: unknown) => {
      if (!cancelled) setError(failure instanceof Error ? failure.message : "Не удалось загрузить бюджет.");
    }).finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [token, project.id, refresh]);
  const onecActive = !!summary?.onec;
  useEffect(() => {
    // Keep the 1C balance current, but never replace data under an open form.
    if (!onecActive || busy || adding || editingPlan) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      void loadProjectBudget(token, project.id).then((value) => {
        if (!cancelled) setSummary(value);
      }).catch(() => { /* The section keeps showing the time of the last successful data. */ });
    }, 30_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [onecActive, busy, adding, editingPlan, token, project.id]);
  const savePlan = async () => {
    if (busy || !planDraft || !summary?.plan || !summary.canEditPlan || !validPlanAmount) return;
    setBusy(true); setError(""); setPlanNotice("");
    try {
      const updated = await updateProjectBudgetPlan(token, project.id, {
        budget: planAmount, currency: planDraft.currency, expected: summary.plan,
      });
      setSummary(updated);
      if (updated.plan) onPlanSaved?.(updated.plan);
      setPlanDraft(undefined);
      setPlanNotice("Бюджет сохранён.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Не удалось сохранить бюджет.");
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (busy) return;
    setBusy(true); setError("");
    let refreshScheduled = false;
    try {
      await addProjectBudgetArticle(token, project.id, { ...article, idempotencyKey: creationKey });
      setCreationKey(crypto.randomUUID());
      setArticle({ ...empty, currency: project.currency }); setAdding(false);
      setRefresh((value) => value + 1);
      refreshScheduled = true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Не удалось добавить статью.");
    } finally { if (!refreshScheduled) setBusy(false); }
  };
  return <WorkspaceDialog open onAfterOpen={() => focusWorkspaceDialog(surface.current)} onOpenChange={(_, data) => { if (!data.open && !busy) onClose(); }}>
    <DialogSurface ref={surface} className="project-budget-dialog" aria-labelledby="project-budget-title">
      <header><h2 id="project-budget-title">{interfaceMessage("Бюджет и расходы · {0}", [project.title])}</h2><Button disabled={busy} onClick={onClose}>Закрыть</Button></header>
      <div className="project-budget-scroll" aria-busy={busy}>
        <p>Расход фиксируется один раз после «Выполнено» заявки на оплату. Согласование и завершение задачи не списывают бюджет.</p>
        <p>План проекта: <strong>{exactBudgetMoney(String(plan.budget), plan.currency)}</strong></p>
        {planNotice ? <p role="status">{planNotice}</p> : null}
        {planDraft && canEditPlan ? <form onSubmit={(event) => { event.preventDefault(); void savePlan(); }}>
          <label>Новая сумма бюджета<Input ref={planInputRef} required inputMode="numeric" pattern="[0-9]+"
            maxLength={16} disabled={busy} value={planDraft.amount}
            onChange={(_, data) => setPlanDraft({ ...planDraft, amount: data.value })} /></label>
          <label>Валюта бюджета<WorkspaceSelect disabled={busy} value={planDraft.currency}
            onChange={(event) => setPlanDraft({ ...planDraft, currency: event.target.value === "USD" ? "USD" : event.target.value === "EUR" ? "EUR" : "UZS" })}>
            <option>UZS</option><option>USD</option><option>EUR</option>
          </WorkspaceSelect></label>
          <div className="project-budget-form-actions">
            <Button type="submit" appearance="primary" disabled={busy || !validPlanAmount || (planAmount === plan.budget && planDraft.currency === plan.currency)}>Сохранить бюджет</Button>
            <Button type="button" disabled={busy} onClick={() => { setPlanDraft(undefined); setError(""); }}>Отмена</Button>
          </div>
        </form> : null}
        {busy && !summary ? <>
          <p>{interfaceMessage("Остаток плана проекта в {0}: ", [project.currency])}<SkeletonBlock width="150px" height="20px" /></p>
          <h3>Фактические расходы по валютам</h3><LoadingSkeleton layout="lines" rows={1} />
          <h3>Бюджетные статьи</h3><div className="project-budget-table"><table><thead><tr><th>Статья</th><th>План</th><th>Факт по валютам</th><th>Остаток в валюте плана</th></tr></thead><SkeletonTableRows columns={4} label="Загружаем бюджет…" /></table></div>
        </> : null}
        {summary?.onec ? <ProjectOnecSection token={token} projectId={project.id} onec={summary.onec}
          onChanged={async () => setSummary(await loadProjectBudget(token, project.id))} /> : null}
        {summary ? <>
          <p>{interfaceMessage("Остаток плана проекта в {0}: ", [plan.currency])}<strong>{exactBudgetMoney(summary.remainingProjectAmount, plan.currency)}</strong></p>
          {summary.changes ? <>
            <h3>История изменений бюджета</h3>
            {summary.changes.length ? <div className="project-budget-table"><table aria-label="История изменений бюджета">
              <thead><tr><th>Когда (Ташкент)</th><th>Кто изменил</th><th>Было</th><th>Стало</th></tr></thead>
              <tbody>{summary.changes.map((change) => <tr key={change.id}>
                <td><time dateTime={change.createdAt}>{changeTime.format(new Date(change.createdAt))}</time></td>
                <td>{change.actorName}</td>
                <td>{exactBudgetMoney(String(change.before.budget), change.before.currency)}</td>
                <td>{exactBudgetMoney(String(change.after.budget), change.after.currency)}</td>
              </tr>)}</tbody>
            </table></div> : <p>Изменений бюджета пока нет.</p>}
          </> : null}
          <h3>Фактические расходы по валютам</h3>
          {summary.actualByCurrency.length ? summary.actualByCurrency.map((total) => <p key={total.currency}>{exactBudgetMoney(total.amount, total.currency)}</p>) : <p>Учтённых оплат пока нет.</p>}
          <h3>Бюджетные статьи</h3>
          <div className="project-budget-table"><table><thead><tr><th>Статья</th><th>План</th><th>Факт по валютам</th><th>Остаток в валюте плана</th></tr></thead>
            <tbody>{summary.articles.map((row) => <tr key={row.id}><th scope="row">{row.title}<small>{row.funding === "donor" ? "Донор" : row.funding === "own" ? "Собственный вклад" : "Источник уточняется"}</small></th>
              <td>{exactBudgetMoney(row.amount, row.currency)}</td><td>{row.actualByCurrency?.length
                ? row.actualByCurrency.map((total) => <div key={total.currency}>{exactBudgetMoney(total.amount, total.currency)}</div>)
                : exactBudgetMoney(row.actualAmount, row.currency)}</td><td>{exactBudgetMoney(row.remainingAmount, row.currency)}</td></tr>)}</tbody></table></div>
          {!summary.articles.length ? <p>Статей пока нет. Их можно добавить вручную или из проверенного импорта.</p> : null}
          <p>В общих расходах учитываются и оплаты без статьи. Расходы в другой валюте показаны отдельно и не уменьшают остаток плана без согласованного курса. Исторические завершённые заявки и прежние проектные согласования не пересчитаны.</p>
        </> : null}
        {adding && project.canEdit ? <form ref={articleFormRef} onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <label>Название статьи<Input required maxLength={500} disabled={busy} value={article.title} onChange={(_, data) => setArticle({ ...article, title: data.value })} /></label>
          <label>Плановая сумма<Input required inputMode="decimal" maxLength={30} disabled={busy} value={article.amount} onChange={(_, data) => setArticle({ ...article, amount: data.value })} /></label>
          <label>Валюта<WorkspaceSelect disabled={busy} value={article.currency} onChange={(event) => setArticle({ ...article, currency: event.target.value === "USD" ? "USD" : event.target.value === "EUR" ? "EUR" : "UZS" })}><option>UZS</option><option>USD</option><option>EUR</option></WorkspaceSelect></label>
          <label>Источник финансирования<WorkspaceSelect disabled={busy} value={article.funding} onChange={(event) => setArticle({ ...article, funding: event.target.value === "donor" ? "donor" : event.target.value === "own" ? "own" : "unspecified" })}><option value="unspecified">Уточнить</option><option value="donor">Донор</option><option value="own">Собственный вклад</option></WorkspaceSelect></label>
          <p>Плановая статья сохраняется отдельно от общего бюджета проекта. Редактирование или удаление сохранённой статьи в этой версии не предусмотрено.</p>
          <Button type="submit" appearance="primary" disabled={busy || !article.title.trim()}>Сохранить статью</Button><Button disabled={busy} onClick={() => setAdding(false)}>Отмена</Button>
        </form> : null}
      </div>
      <footer>{error ? <WorkspaceNotice tone="error" role="alert">{error}</WorkspaceNotice> : null}<Button disabled={busy} onClick={() => { setBusy(true); setError(""); setRefresh((value) => value + 1); }}>Обновить бюджет</Button>
        {canEditPlan && !adding && !editingPlan ? <Button ref={editPlanRef} disabled={busy} onClick={() => {
          setError(""); setPlanNotice("");
          setPlanDraft({ amount: String(plan.budget), currency: plan.currency });
        }}>Изменить бюджет</Button> : null}
        {project.canEdit && !adding && !editingPlan ? <Button ref={addArticleRef} disabled={busy} onClick={() => {
          setCreationKey(crypto.randomUUID());
          setArticle({ ...empty, currency: project.currency });
          setError(""); setAdding(true);
        }}>Добавить статью</Button> : null}</footer>
    </DialogSurface>
  </WorkspaceDialog>;
}
