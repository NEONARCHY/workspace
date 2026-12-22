import { useInterfaceLocale, useInterfaceMessages } from "./useInterfaceLocale";
import { localizedNotificationCopy } from "./notification-localization";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { ReactionEmoji } from "./ReactionEmoji";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Button } from "@fluentui/react-components";
import { LoadingSkeleton, SkeletonBlock } from "./LoadingSkeleton";
import { ArrowRight20Regular, ArrowSync20Regular, CalendarLtr24Regular, Chat24Regular, Mail24Regular, PeopleTeam24Regular, Reward24Regular, TaskListSquareLtr24Regular } from "@fluentui/react-icons";
import type { NavigationKey, WorkspaceNotification, ZoomMeeting } from "@yuksalish/contracts";
import { HistoryChart, ScoreGauge } from "./EfficiencyView";
import { EmployeeProfileLink, useOpenEmployeeProfile } from "./EmployeeProfileLink";
import { ProfileAvatar } from "./ProfileAvatar";
import { RecognitionBadgeArtwork } from "./RecognitionBadgeArtwork";
import { WorkspaceSectionHeader } from "./WorkspaceSectionHeader";
import { useContextMotion } from "./useContextMotion";
import { ApiHttpError, loadAIReferentIncomingRegistry, loadEdoIncomingLetters, loadEmployeeRecognitionProfile, loadPersonalEfficiency, loadPersonalReactions, loadProjectHub } from "./workspace-api";
import { buildPersonalHome, formatHomeDate, homePeriod, rankHomePanels, timestamp, type HomePanelKey, type HomeTarget, type HomeWorkspace } from "./personal-home";
import "./personal-home.css";
import { personalGreetingName } from "./personal-greeting-name";
import { isSaasBuild } from "./workspace-runtime";

interface Props {
  readonly variant?: "home" | "team-supplement";
  readonly token: string;
  readonly workspace: HomeWorkspace;
  readonly canView: (key: NavigationKey) => boolean;
  readonly zoomMeetings?: readonly ZoomMeeting[];
  readonly zoomError?: string;
  readonly zoomLoading?: boolean;
  readonly onOpen: (target: HomeTarget) => void;
  readonly onOpenNotification: (notification: WorkspaceNotification) => void;
  readonly onRefresh: () => Promise<void>;
}

interface Resource<T> { readonly identity: string; readonly data?: T; readonly error?: string; readonly unavailable?: boolean }
function useResource<T>(identity: string, enabled: boolean, loader: (signal: AbortSignal) => Promise<T>, revision: number) {
  const [resource, setResource] = useState<Resource<T>>();
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const controller = new AbortController();
    void Promise.resolve().then(() => active ? loader(controller.signal) : undefined).then(data => {
      if (active) setResource({ identity, data });
    }).catch((error: unknown) => {
      const denied = error instanceof ApiHttpError && [401, 403].includes(error.status);
      if (active) setResource(current => ({ identity, data: !denied && current?.identity === identity ? current.data : undefined, error: error instanceof Error ? error.message : "Не удалось загрузить данные", unavailable: error instanceof ApiHttpError && error.status === 503 }));
    });
    return () => { active = false; controller.abort(); };
  }, [enabled, identity, loader, revision, attempt]);
  return [enabled && resource?.identity === identity ? resource : undefined, retry] as const;
}
function ResourceState({ loading, error, onRetry, efficiency = false }: { readonly loading: boolean; readonly error?: string; readonly onRetry: () => void; readonly efficiency?: boolean }) {
  return error ? <div className="home-empty" role="alert"><p>{error}</p><Button size="small" onClick={onRetry}>Повторить</Button></div> : loading ? efficiency
    ? <div role="status" aria-label="Загрузка данных" aria-busy="true"><div className="home-efficiency" aria-hidden="true"><SkeletonBlock width="104px" height="104px" circle /><div><SkeletonBlock width="100px" height="24px" /><SkeletonBlock width="80%" /><SkeletonBlock width="65%" /></div></div><SkeletonBlock height="110px" /></div>
    : <HomeRowsSkeleton rows={3} /> : null;
}
function HomeRowsSkeleton({ rows, label }: { readonly rows: number; readonly label?: string }) {
  return <LoadingSkeleton layout="custom" label={label}><ul className="home-list">{Array.from({ length: rows }, (_, index) => <li key={index}><div className="home-row"><span className="home-row-copy ws-skeleton-copy"><SkeletonBlock width="78%" /><SkeletonBlock width="55%" height="12px" /></span><SkeletonBlock width="20px" height="20px" /></div></li>)}</ul></LoadingSkeleton>;
}
function Panel({ id, title, icon, note, action, children }: { readonly id: string; readonly title: string; readonly icon: ReactNode; readonly note: ReactNode; readonly action?: ReactNode; readonly children: ReactNode }) {
  return <section className="home-panel" aria-labelledby={"home-" + id} data-home-panel={id}>
    <header className="home-panel-heading"><span className="home-panel-icon" aria-hidden="true">{icon}</span><div><h3 id={"home-" + id}>{title}</h3><p>{note}</p></div>{action}</header>
    {children}
  </section>;
}
function Empty({ children }: { readonly children: ReactNode }) { return <p className="home-empty">{children}</p>; }
function Row({ title, note, onClick, leading, trailing, preserveTitle, tone = "brand" }: { readonly title: string; readonly preserveTitle?: boolean; readonly note: ReactNode; readonly onClick: () => void; readonly leading?: ReactNode; readonly trailing?: ReactNode; readonly tone?: string }) {
  return <li><button type="button" className="home-row" data-tone={tone} onClick={onClick}>{leading}<span className="home-row-copy"><strong translate={preserveTitle ? "no" : undefined}>{title}</strong><small>{note}</small></span>{trailing ?? <ArrowRight20Regular aria-hidden="true" />}</button></li>;
}
function SignalNote({ note }: { readonly note: string }) {
  const separator = note.indexOf(" · ");
  return separator < 0 ? <>{note}</> : <>{note.slice(0, separator + 2)} {note.slice(separator + 3)}</>;
}

const teamSupplementPanels = new Set<HomePanelKey>(["attention", "notifications", "messages", "schedule", "mail", "feed"]);
const noZoomMeetings: readonly ZoomMeeting[] = [];

export function PersonalHomeView({ variant = "home", token, workspace, canView, zoomMeetings = noZoomMeetings, zoomError, zoomLoading = false, onOpen, onOpenNotification, onRefresh }: Props) {
  const interfaceMessage = useInterfaceMessages();
  const locale = useInterfaceLocale();
  const teamSupplement = variant === "team-supplement";
  const user = workspace.currentUser;
  // Credential renewal reloads the same employee's resources without clearing
  // already visible cards. The loader cleanup still fences late token requests.
  const identity = user.id;
  const [now, setNow] = useState(Date.now);
  const [revision, setRevision] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string>();
  const openProfile = useOpenEmployeeProfile();
  const period = homePeriod(now);
  const efficiencyLoader = useCallback((signal: AbortSignal) => loadPersonalEfficiency(token, period, signal), [token, period]);
  const recognitionLoader = useCallback((signal: AbortSignal) => loadEmployeeRecognitionProfile(token, user.id, signal), [token, user.id]);
  const reactionLoader = useCallback((signal: AbortSignal) => loadPersonalReactions(token, signal), [token]);
  const referentLoader = useCallback((signal: AbortSignal) => loadAIReferentIncomingRegistry(token, {}, signal), [token]);
  const edoLoader = useCallback((signal: AbortSignal) => loadEdoIncomingLetters(token, { personal: true }, signal), [token]);
  const projectLoader = useCallback((signal: AbortSignal) => loadProjectHub(token, signal), [token]);
  const [efficiency, retryEfficiency] = useResource(identity + ":" + period, !teamSupplement, efficiencyLoader, revision);
  const [recognition, retryRecognition] = useResource(identity, !teamSupplement, recognitionLoader, revision);
  const [reactions, retryReactions] = useResource(identity, !teamSupplement && canView("messenger"), reactionLoader, revision);
  const canViewLegacyEdo = !isSaasBuild() && canView("incoming_letters");
  const [referent, retryReferent] = useResource(identity, canView("ai_referent"), referentLoader, revision);
  const [edo, retryEdo] = useResource(identity, canViewLegacyEdo, edoLoader, revision);
  const [projects, retryProjects] = useResource(identity, canView("project_hub"), projectLoader, revision);
  const projectsLoading = canView("project_hub") && !projects;
  const hubProjects = projects?.data?.projects;
  const data = useMemo(() => buildPersonalHome(workspace, canView, now, zoomMeetings, hubProjects), [workspace, canView, now, zoomMeetings, hubProjects]);
  const recommendedOrder = useMemo(() => rankHomePanels(data, now), [data, now]);
  const [order, setOrder] = useState(recommendedOrder);
  const [layoutRevision, setLayoutRevision] = useState(0);
  const visibleOrder = teamSupplement ? order.filter((key) => teamSupplementPanels.has(key)) : order;
  const visibleRecommendedOrder = teamSupplement ? recommendedOrder.filter((key) => teamSupplementPanels.has(key)) : recommendedOrder;
  const orderChanged = visibleOrder.join() !== visibleRecommendedOrder.join();
  const motionRef = useContextMotion(String(layoutRevision), { enter: true, rows: ":scope > .home-panel-slot" });
  const retry = () => setRevision(value => value + 1);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") { setNow(Date.now()); setRevision(value => value + 1); }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true); setRefreshError(undefined);
    try { await onRefresh(); setNow(Date.now()); retry(); }
    catch (error) { setRefreshError(error instanceof Error ? error.message : "Не удалось обновить Главную"); }
    finally { setRefreshing(false); }
  };
  const allLink = (section: NavigationKey, label: string) => <Button className="ws-navigation-arrow" shape="circular" size="small" appearance="subtle" aria-label={label} icon={<ArrowRight20Regular />} onClick={() => onOpen({ section })} />;
  const peopleById = useMemo(() => new Map(workspace.people.map(person => [person.id, person])), [workspace.people]);
  const myReferent = useMemo(() => referent?.data?.letters.filter(l => l.responsibleUserId === user.id).sort((a, b) => timestamp(b.receivedAt) - timestamp(a.receivedAt)) ?? [], [referent?.data, user.id]);
  // personal=true is applied by the server before pagination. Compact EDO
  // list rows omit assignments, so filtering them again would hide real mail.
  // Never present a broader or unconfirmed scope as personal correspondence.
  const personalEdo = edo?.data?.visibility === "assigned" ? edo.data : undefined;
  const myEdo = personalEdo?.data ?? [];
  const edoError = edo?.error ?? (edo?.data && !personalEdo
    ? "Не удалось подтвердить личную область писем. Обновите данные или обратитесь к администратору."
    : undefined);
  const mailLoading = (canView("ai_referent") && !referent) || (canViewLegacyEdo && !edo);
  const canViewMail = canView("ai_referent") || canViewLegacyEdo;
  const { unread, important, firstActionNotice } = useMemo(() => ({
    unread: data.notifications.filter(n => !n.readAt).length,
    important: data.notifications.filter(n => n.requiresAction && !n.resolvedAt).length,
    firstActionNotice: data.notifications.find(n => n.requiresAction && !n.resolvedAt),
  }), [data.notifications]);
  const next = data.signals[0];
  const panels: Record<HomePanelKey, ReactNode> = {
    attention: <Panel id="attention" title="Мой фокус" note="Сначала риски, затем ближайшие действия" icon={<TaskListSquareLtr24Regular />} action={canView("tasks") ? allLink("tasks", "Открыть все задачи") : undefined}>
      {projects?.error ? <WorkspaceNotice tone="warning" className="home-notice" role="status" actions={<><button type="button" onClick={retryProjects}>Повторить</button></>}>Сроки проектов не загружены. </WorkspaceNotice> : null}
      {data.signals.length ? <ul className="home-list">{data.signals.slice(0, 5).map(s => <Row key={s.id} title={s.title} preserveTitle note={<SignalNote note={s.note} />} tone={s.tone} onClick={() => onOpen(s)} />)}</ul> : !projectsLoading ? <Empty>Срочных действий нет. Можно спокойно продолжить текущую работу.</Empty> : null}
      {projectsLoading ? <HomeRowsSkeleton rows={1} label="Загрузка сроков проектов" /> : null}
      {canView("tasks") ? <div className="home-workload" aria-label="Текущие личные задачи">{(["new", "in_progress", "awaiting_review"] as const).map((status, index) => <div key={status}><strong>{data.taskCounts[status]}</strong><span>{["Новые", "В работе", "На проверке"][index]}</span></div>)}</div> : null}
    </Panel>,
    notifications: canView("notifications") ? <Panel id="notifications" title="Важные уведомления" note={important ? <>{interfaceMessage("Нужно решить: {0}", [important])}</> : "Последние обновления вашей очереди"} icon={<Mail24Regular />} action={allLink("notifications", "Открыть центр уведомлений")}>
      {data.notifications.length ? <ul className="home-list">{data.notifications.slice(0, 4).map(n => {
        const copy = localizedNotificationCopy(n, locale);
        return <Row key={n.id} title={copy.title} preserveTitle note={<span translate="no">{copy.body}</span>} tone={n.priority === "urgent" ? "danger" : n.priority === "attention" ? "warning" : "brand"} onClick={() => onOpenNotification(n)} trailing={<span className="home-time">{formatHomeDate(timestamp(n.occurredAt), locale)}{!n.readAt ? <i aria-label="Не прочитано" /> : null}</span>} />;
      })}</ul> : <Empty>Важных уведомлений пока нет.</Empty>}
    </Panel> : null,
    messages: canView("messenger") ? <Panel id="messages" title="Мини-мессенджер" note="Последние сообщения ваших активных чатов" icon={<Chat24Regular />} action={allLink("messenger", "Открыть мессенджер")}>
      {data.chats.length ? <ul className="home-list">{data.chats.slice(0, 4).map(({ chat, message }) => {
        const author = message ? peopleById.get(message.authorId) : undefined;
        const preview = message?.body || chat.preview;
        return <Row key={chat.id} title={chat.title} preserveTitle note={<>
          {message?.authorId === user.id ? "Вы: " : author ? <span translate="no">{author.name}: </span> : null}
          {preview ? <span translate="no">{preview}</span> : "Вложение"}
        </>}
          leading={author ? <ProfileAvatar person={author} token={token} size={32} /> : <Chat24Regular aria-hidden="true" />}
          trailing={<span className="home-time">{message?.time || chat.time}{chat.unread > 0 ? <b aria-label={interfaceMessage("{0} непрочитанных", [chat.unread])}>{chat.unread}</b> : null}</span>}
          onClick={() => onOpen({ section: "messenger", entityId: chat.id, messageId: message?.id })} />;
      })}</ul> : <Empty>Сообщения появятся здесь, когда начнётся переписка.</Empty>}
    </Panel> : null,
    schedule: canView("calendar") || canView("zoom_meetings") ? <Panel id="schedule" title="Ближайшие встречи" note="Ваш календарь и приглашения в Zoom" icon={<CalendarLtr24Regular />} action={canView("calendar") ? allLink("calendar", "Открыть календарь") : undefined}>
      {data.schedule.length ? <ul className="home-list">{data.schedule.slice(0, 4).map(e => <Row key={e.section + e.id} title={e.title} preserveTitle note={formatHomeDate(timestamp(e.startsAt), locale) + " · " + e.note} onClick={() => onOpen({ section: e.section, entityId: e.id })} />)}</ul> : !zoomLoading ? <Empty>Ближайших встреч в вашем расписании нет.</Empty> : null}
      {zoomLoading ? <HomeRowsSkeleton rows={2} label="Загрузка встреч" /> : null}
      {zoomError && canView("zoom_meetings") ? <WorkspaceNotice tone="warning" className="home-notice" role="status" actions={<><button type="button" onClick={() => onOpen({ section: "zoom_meetings" })}>Открыть конференции</button></>}>Расписание Zoom не загружено. </WorkspaceNotice> : null}
    </Panel> : null,
    efficiency: <Panel id="efficiency" title="Моя эффективность" note="Выполнение задач в срок · текущий месяц" icon={<TaskListSquareLtr24Regular />}>
      <ResourceState loading={!efficiency} error={efficiency?.error} onRetry={retryEfficiency} efficiency />
      {efficiency?.data && efficiency.data.employee.userId === user.id ? <><div className="home-efficiency"><ScoreGauge employee={efficiency.data.employee} /><div><strong>{interfaceMessage("{0} из {1}", [efficiency.data.employee.onTimeCount, efficiency.data.employee.eligibleCount])}</strong><p>учтённых задач сданы вовремя</p><small>Это соблюдение сроков, не оценка человека.</small>{efficiency.data.employee.smallSample ? <WorkspaceNotice tone="warning" className="home-notice">Малая выборка</WorkspaceNotice> : null}{efficiency.data.employee.historyCompleteness !== "complete" ? <WorkspaceNotice tone="warning" className="home-notice">История месяца неполная</WorkspaceNotice> : null}</div></div><HistoryChart employee={efficiency.data.employee} /></> : null}
    </Panel>,
    department: <Panel id="department" title="Мой отдел" note={data.department?.name ?? "Подразделение пока не назначено"} icon={<PeopleTeam24Regular />}>
      {data.department ? <><div className="home-department-count"><strong>{Math.max(0, data.department.assignedUsersCount - 1)}</strong><span>других сотрудников в отделе</span>{data.department.chatId && canView("messenger") ? <Button size="small" onClick={() => onOpen({ section: "messenger", entityId: data.department?.chatId ?? undefined })}>Чат отдела</Button> : null}</div><ul className="home-colleagues">{data.colleagues.slice(0, 6).map(p => <li key={p.id}><EmployeeProfileLink userId={p.id} personName={p.name}><ProfileAvatar person={p} token={token} size={36} /><span><strong translate="no">{p.name}</strong><small>{p.jobTitle || "Сотрудник"}</small></span></EmployeeProfileLink></li>)}</ul>{data.colleagues.length > 6 ? <details className="home-more-colleagues"><summary>{interfaceMessage("Ещё {0} сотрудников отдела", [data.colleagues.length - 6])}</summary><ul className="home-colleagues">{data.colleagues.slice(6).map(p => <li key={p.id}><EmployeeProfileLink userId={p.id} personName={p.name}><ProfileAvatar person={p} token={token} size={36} /><span><strong translate="no">{p.name}</strong><small>{p.jobTitle || "Сотрудник"}</small></span></EmployeeProfileLink></li>)}</ul></details> : null}</> : <Empty>Администратор назначает отдел в разделе «Отделы и подразделения».</Empty>}
    </Panel>,
    mail: <Panel id="mail" title="Мои письма" note="Письма, назначенные лично вам" icon={<Mail24Regular />}
      action={canView("incoming_letters") ? allLink("incoming_letters", "Открыть входящие письма") : undefined}>
      {myReferent.length || myEdo.length ? <ul className="home-list">
        {myReferent.slice(0, 3).map(l => <Row key={"ref:" + l.id} title={l.subject || "Входящее письмо"} preserveTitle={Boolean(l.subject)}
          note={["ИИ-референт", l.platformIncomingNumber, l.senderOrganization].filter(Boolean).join(" · ")}
          onClick={() => onOpen({ section: "ai_referent", entityId: l.id, incomingReferent: true })} />)}
        {myEdo.slice(0, 3).map(l => <Row key={"edo:" + l.id}
          title={l.description || interfaceMessage("Письмо №{0}", [l.in_num || l.id])} preserveTitle
          note={["ЭДО", "№" + (l.in_num || l.id), l.organization,
            l.status === null ? "Не просмотрено" : l.status === 1 ? "В работе"
              : l.status === 2 ? "Выполнено исполнителем" : "Подтверждено",
            personalEdo?.deadline_timezone_verified && l.overdue === true ? "Просрочено" : null,
          ].filter(Boolean).join(" · ")}
          tone={personalEdo?.deadline_timezone_verified && l.overdue === true ? "danger" : "brand"}
          onClick={() => onOpen({ section: "incoming_letters", entityId: String(l.id) })} />)}
      </ul> : !canViewMail ? <Empty>Модуль писем недоступен по вашим правам.</Empty>
        : !mailLoading && !referent?.error && !edoError
          ? <Empty>В последних доступных письмах нет назначенных вам.</Empty> : null}
      <ResourceState loading={mailLoading} onRetry={retryEdo} />
      {referent?.error ? <ResourceState loading={false} error={referent.error} onRetry={retryReferent} /> : null}
      {edoError ? <ResourceState loading={false} error={edoError} onRetry={retryEdo} /> : null}
      {personalEdo && personalEdo.meta.total > 0 ? <p className="home-notice home-resource-count">{interfaceMessage("Писем, назначенных вам в ЭДО: {0}.{1}", [personalEdo.meta.total, (personalEdo.meta.total > myEdo.slice(0, 3).length ? " Здесь показаны до трёх последних писем; полный список — во «Входящих письмах»." : null) ?? ""])}</p> : null}
    </Panel>,
    recognition: <Panel id="recognition" title="Награды и достижения" note="Признание коллег и подтверждённые результаты" icon={<Reward24Regular />} action={openProfile ? <Button size="small" appearance="subtle" onClick={() => openProfile(user.id)}>Мой профиль</Button> : undefined}>
      <ResourceState loading={!recognition} error={recognition?.error} onRetry={retryRecognition} />
      {recognition?.data?.person.id === user.id ? <><ul className="home-recognition">{[...recognition.data.rewards].filter(r => r.recipientUserId === user.id).sort((a, b) => timestamp(b.createdAt) - timestamp(a.createdAt)).slice(0, 3).map(r => <li key={r.id}><RecognitionBadgeArtwork iconKey={r.iconKey} /><div><strong>{r.title}</strong><EmployeeProfileLink userId={r.issuerUserId} personName={r.issuerName}>{interfaceMessage("От {0}", [r.issuerName])}</EmployeeProfileLink><small>{r.contextNote || formatHomeDate(timestamp(r.createdAt), locale)}</small></div></li>)}</ul><ul className="home-recognition">{recognition.data.achievements.filter(a => a.unlocked).sort((a, b) => timestamp(b.earnedAt) - timestamp(a.earnedAt)).slice(0, 3).map(a => <li key={a.code}><RecognitionBadgeArtwork iconKey={a.iconKey} /><div><strong>{a.title}</strong><small>{a.description}</small></div></li>)}</ul>{!recognition.data.rewards.length && !recognition.data.achievements.some(a => a.unlocked) ? <Empty>Ваши первые награды и достижения появятся здесь.</Empty> : null}</> : null}
    </Panel>,
    feed: canView("feed") ? <Panel id="feed" title="События из ленты" note="Новости, которые стоит прочитать" icon={<Mail24Regular />} action={allLink("feed", "Открыть ленту")}>
      {data.feed.length ? <ul className="home-list">{data.feed.slice(0, 3).map(p => <Row key={p.id} title={p.title} note={(p.isPinned ? "Закреплено · " : "") + p.body} onClick={() => onOpen({ section: "feed", entityId: p.id })} />)}</ul> : <Empty>Новых событий в ленте пока нет.</Empty>}
    </Panel> : null,
    reactions: canView("messenger") ? <Panel id="reactions" title="Отклик на мои сообщения" note="Реакции коллег в доступных вам чатах · за всё время" icon={<Chat24Regular />}>
      <ResourceState loading={!reactions} error={reactions?.error} onRetry={retryReactions} />
      {reactions?.data ? <><div className="home-reaction-total"><strong>{reactions.data.totalCount}</strong><span>полученных реакций</span></div>{reactions.data.reactions.length ? <ul className="home-reactions">{reactions.data.reactions.slice(0, 5).map(r => <li key={r.emoji}><span aria-label={r.emoji}><ReactionEmoji emoji={r.emoji} /></span><strong>{r.count}</strong></li>)}</ul> : <Empty>Когда коллеги отреагируют на ваши сообщения, здесь появится сводка.</Empty>}</> : null}
    </Panel> : null,
  };
  return <div className={teamSupplement ? "personal-home personal-home-embedded" : "workspace-view workspace-queue personal-home"} aria-label={teamSupplement ? "Личные блоки председателя" : "Персональная Главная"}>
    {teamSupplement ? <header className="home-embedded-heading"><div><span>Личный контекст</span><h2>Ваше рабочее пространство</h2></div><Button icon={<ArrowSync20Regular />} disabled={refreshing} onClick={() => void refresh()}>{refreshing ? "Обновляем…" : "Обновить"}</Button></header>
      : <WorkspaceSectionHeader motif="team" className="home-hero"><div><span>Главная · ваше рабочее пространство</span><h2>{interfaceMessage("Добрый день, {0}", [personalGreetingName(user.name)])}</h2><p>{next ? <>{interfaceMessage("В фокусе: {0}", [next.title])}</> : "Всё важное — рядом. Спокойный день начинается с ясного плана."}</p></div><Button icon={<ArrowSync20Regular />} disabled={refreshing} onClick={() => void refresh()}>{refreshing ? "Обновляем…" : "Обновить"}</Button></WorkspaceSectionHeader>}
    <div className="home-ready-content">
    {refreshError ? <WorkspaceNotice tone="warning" className="home-notice" role="alert">{refreshError}</WorkspaceNotice> : null}
    {!teamSupplement ? <div className="home-overview" aria-label="Мой день">
      <button type="button" disabled={!next && !firstActionNotice} onClick={() => { if (next) onOpen(next); else if (firstActionNotice) onOpenNotification(firstActionNotice); }}><strong>{projectsLoading ? <SkeletonBlock width="32px" height="28px" /> : data.attentionCount}</strong><span>Важные действия</span><ArrowRight20Regular aria-hidden="true" /></button>
      <button type="button" disabled={!canView("tasks")} onClick={() => onOpen({ section: "tasks" })}><strong>{canView("tasks") ? data.tasks.length : "—"}</strong><span>моих активных задач</span><ArrowRight20Regular aria-hidden="true" /></button>
      <button type="button" disabled={!canView("messenger")} onClick={() => onOpen({ section: "messenger" })}><strong>{canView("messenger") ? data.chats.reduce((sum, c) => sum + c.chat.unread, 0) : "—"}</strong><span>непрочитанных сообщений</span><ArrowRight20Regular aria-hidden="true" /></button>
      <button type="button" disabled={!canView("notifications")} onClick={() => onOpen({ section: "notifications" })}><strong>{unread}</strong><span>новых уведомлений</span><ArrowRight20Regular aria-hidden="true" /></button>
    </div> : null}
    {orderChanged ? <div className="home-priority-update" role="status"><span>Приоритеты изменились. Обновить порядок блоков?</span><Button size="small" onClick={() => { setOrder(recommendedOrder); setLayoutRevision(value => value + 1); }}>Обновить фокус дня</Button></div> : null}
    <div className="home-grid" ref={motionRef}>{visibleOrder.map(key => panels[key] ? <div key={key} className="home-panel-slot">{panels[key]}</div> : null)}</div>
    </div>
  </div>;
}
