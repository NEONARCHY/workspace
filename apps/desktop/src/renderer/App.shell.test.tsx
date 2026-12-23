import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ApprovalRequestSummary, LeaveRequest, SurveyAnalysisDetail, TripRequest } from "@yuksalish/contracts";
import { App } from "./App";
import { initialTasks, people, initialChats } from "./test-fixtures/demo-data";
import { changeField } from "./test-fixtures/rich-editor";
import { render, response, mockServer, loginToWorkspace, clickWithFocus } from "./app-test-harness";
import "./SurveyAnalyticsView";
import "./TeamDashboardView";
import "./AIReferentView";
import "./TasksView";
import "./ApprovalsView";
import "./TripApprovalsView";
import "./LeaveView";

function deputyApprovalServer() {
  const server = mockServer();
  const original = server.getMockImplementation()!;
  const trip: TripRequest = {
    id: "deputy-trip", number: "TR-QA", requesterUserId: "aziza", workflowVersion: 3,
    purpose: "Тестовая рабочая встреча", destination: "Тестовый Самарканд",
    startDate: "2026-11-01", endDate: "2026-11-03", employeeIds: ["aziza"],
    stage: "deputy_approval", stageLabel: "Согласование первого заместителя",
    status: "running", statusLabel: "На согласовании", canEdit: false,
    allowedActions: ["approve", "return", "reject"], actions: [],
    createdAt: "2026-10-23T06:00:00Z", updatedAt: "2026-10-23T06:00:00Z",
  };
  const leave: LeaveRequest = {
    id: "deputy-leave", requesterUserId: "aziza", applicationText: "Тестовое заявление на отпуск.",
    requestedStartsOn: "2026-11-10", requestedEndsOn: "2026-11-30",
    startsOn: "2026-11-10", endsOn: "2026-11-30", workYearStartsOn: "2025-11-10", workYearEndsOn: "2026-11-09",
    calendarDays: 21, paidDays: 21, tenureAdditionalDays: 0, organizationEmploymentDate: "2024-01-01",
    returnOn: "2026-12-01", accountingOfficer: null, orderEmployeeName: "Тестовый сотрудник", orderJobTitle: "Специалист",
    orderSignerName: "Тестовый заместитель", orderClause1: null, orderClause2: null, orderClause3: null,
    status: "pending_deputy", statusLabel: "На утверждении первого заместителя", orderNumber: "QA-1", orderYear: 2026,
    signedByUserId: null, approvedAt: null, canRevise: false, canReviewHr: false,
    canReviewDeputy: true, canWithdraw: false, hasOrder: false, actions: [],
    createdAt: "2026-10-23T06:00:00Z", updatedAt: "2026-10-23T06:00:00Z",
  };
  server.mockImplementation(async (input, options) => {
    const url = String(input);
    if (url.includes("/home/approval-inbox/")) {
      const isTrip = url.endsWith("trips");
      return response({ enabled: true, items: [{
        id: isTrip ? trip.id : leave.id, title: isTrip ? trip.destination : "Заявление на отпуск",
        requesterName: "Тестовый сотрудник", startsOn: isTrip ? trip.startDate : leave.startsOn,
        endsOn: isTrip ? trip.endDate : leave.endsOn,
      }] });
    }
    if (new URL(url).pathname.endsWith("/workspace/bootstrap")) {
      const bootstrap: Record<string, unknown> = await (await original(input, options)).json();
      return response({ ...bootstrap, tripRequests: [trip] });
    }
    if (url.endsWith("/leave-requests/context")) return response({
      hrUserId: "hr", deputyUserId: "malika", canConfigureSignature: false,
      signatureReady: true, tenureRules: [], canEditTenureRules: false,
    });
    if (url.endsWith("/leave-requests")) return response([leave]);
    return original(input, options);
  });
}

describe("corporate workspace authentication alpha", () => {
  it.each(["aziza", "malika"])("counts personal payment actions in the sidebar for %s", async (username) => {
    const server = mockServer({ chairmanLogin: true, withSubsidyRequest: true });
    const original = server.getMockImplementation()!;
    const sockets: EventTarget[] = [];
    vi.stubGlobal("WebSocket", class extends EventTarget {
      constructor() { super(); sockets.push(this); }
      send() {}
      close() {}
    });
    let hasPersonalActions = false;
    server.mockImplementation(async (input, options) => {
      if (!new URL(String(input)).pathname.endsWith("/workspace/bootstrap")) return original(input, options);
      const bootstrap: { requests: ApprovalRequestSummary[] } = await (await original(input, options)).json();
      const template = bootstrap.requests[0]!;
      const stage = { key: "manager", label: "Согласование", kind: "approval", canAct: false };
      const requests: ApprovalRequestSummary[] = Array.from({ length: 14 }, (_, index) => ({
        ...template, id: `payment-${index}`, activeStages: [stage],
      }));
      if (hasPersonalActions) requests.push(
        { ...template, id: "personal-decision", activeStages: [
          { ...stage, canAct: true }, { ...stage, key: "parallel", canAct: true },
        ] },
        { ...template, id: "personal-correction", status: "needs_revision", requesterId: username, activeStages: [stage] },
        { ...template, id: "other-correction", status: "needs_revision", requesterId: "another-employee", activeStages: [stage] },
        { ...template, id: "finished", status: "approved" },
      );
      return response({ ...bootstrap, requests });
    });
    render(<App />);
    await loginToWorkspace(username, "home");
    fireEvent.click(within(screen.getByRole("navigation")).getByRole("button", { name: "Заявки на оплату" }));
    const filters = await screen.findByRole("group", { name: "Фильтр заявок" });
    const badge = () => screen.getByRole("button", { name: "Заявки на оплату" }).querySelector(".rail-badge");
    expect(badge()).toBeNull();
    expect(within(filters).getByRole("button", { name: "В работе" })).toHaveTextContent("14");
    expect(within(filters).getByRole("button", { name: "Нужно моё решение" })).toHaveTextContent("0");

    hasPersonalActions = true;
    act(() => sockets.at(-1)?.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "approval.updated" }) })));
    await waitFor(() => expect(badge()).toHaveTextContent("2"));
    expect(within(screen.getByRole("group", { name: "Фильтр заявок" })).getByRole("button", { name: "Нужно моё решение" })).toHaveTextContent("2");

    hasPersonalActions = false;
    act(() => sockets.at(-1)?.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "approval.updated" }) })));
    await waitFor(() => expect(badge()).toBeNull());
  });

  it("keeps a chairman-approved trip after a delayed pre-approval bootstrap arrives", async () => {
    const server = mockServer({ chairmanLogin: true });
    const original = server.getMockImplementation()!;
    const sockets: EventTarget[] = [];
    vi.stubGlobal("WebSocket", class extends EventTarget {
      constructor() { super(); sockets.push(this); }
      send() {}
      close() {}
    });
    let trip: TripRequest = {
      id: "trip-refresh-race", number: "TR-RACE", requesterUserId: "aziza", workflowVersion: 3,
      purpose: "Рабочая встреча", destination: "Проверка сохранения утверждения",
      startDate: "2026-11-10", endDate: "2026-11-11", employeeIds: ["aziza"],
      stage: "manager_approval", stageLabel: "Утверждение председателем",
      status: "running", statusLabel: "На согласовании", canEdit: false,
      allowedActions: ["approve", "return", "reject"], actions: [],
      createdAt: "2026-11-01T06:00:00Z", updatedAt: "2026-11-01T06:00:00Z",
    };
    let holdNext = false;
    let freshReads = 0;
    let finishStale: (() => void) | undefined;
    server.mockImplementation(async (input, options) => {
      const url = String(input);
      if (url.endsWith(`/trip-requests/${trip.id}/actions`)) {
        trip = { ...trip, stage: "approved", stageLabel: "Утверждено", status: "approved",
          statusLabel: "Утверждено", orderNumber: "010-WS", allowedActions: [],
          updatedAt: "2026-11-09T06:00:00Z" };
        return response(trip);
      }
      if (new URL(url).pathname.endsWith("/workspace/bootstrap")) {
        const bootstrap = await (await original(input, options)).json();
        const snapshot = { ...bootstrap, tripRequests: [trip] };
        if (holdNext) {
          holdNext = false;
          return new Promise<Response>((resolve) => { finishStale = () => resolve(response(snapshot)); });
        }
        if (trip.status === "approved") freshReads += 1;
        return response(snapshot);
      }
      return original(input, options);
    });
    render(<App />);
    await loginToWorkspace("malika", "home");
    clickWithFocus(screen.getByRole("button", { name: "Поездки" }));
    await screen.findByRole("heading", { name: "Согласование поездок" });
    const open = document.querySelector<HTMLButtonElement>('[data-trip-id="trip-refresh-race"] .approval-card-open');
    expect(open).not.toBeNull();
    clickWithFocus(open!);
    const dialog = await screen.findByRole("dialog", { name: "Проверка сохранения утверждения" });
    holdNext = true;
    act(() => sockets.at(-1)?.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "trip.updated" }) })));
    await waitFor(() => expect(finishStale).toBeDefined());
    clickWithFocus(within(dialog).getByRole("button", { name: "Утвердить и выпустить приказ" }));
    expect(await within(dialog).findByText(/Приказ зарегистрирован и подписан председателем/)).toBeInTheDocument();
    await act(async () => { finishStale?.(); });
    await waitFor(() => expect(freshReads).toBeGreaterThan(0));
    expect(within(dialog).getByText(/Приказ зарегистрирован и подписан председателем/)).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Утвердить и выпустить приказ" })).not.toBeInTheDocument();
  });

  it("uses the real mobile web menu without losing the current section", async () => {
    const server = mockServer();
    const original = server.getMockImplementation()!;
    server.mockImplementation((input, options) => original(String(input).replace("/auth/web/", "/auth/"), options));
    vi.stubGlobal("yuksalish", undefined);
    const mobileMedia = Object.assign(new EventTarget(), { matches: true, media: "mobile-browser", addListener: vi.fn(), removeListener: vi.fn() });
    vi.stubGlobal("matchMedia", vi.fn((query: string) => query.includes("max-width: 1023px") ? mobileMedia : { matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn() }));
    render(<App />);
    await loginToWorkspace("aziza", "home");
    const trigger = screen.getByRole("button", { name: "Открыть меню" });
    expect(document.querySelector(".app-shell")).toHaveClass("browser-compact");
    expect(screen.queryByRole("complementary", { name: "Основная навигация" })).not.toBeInTheDocument();
    fireEvent.click(trigger);
    const menu = screen.getByRole("dialog", { name: "Меню разделов" });
    fireEvent.click(within(menu).getByRole("button", { name: "Мессенджер" }));
    await screen.findByRole("textbox", { name: "Новое сообщение" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Меню разделов" })).not.toBeInTheDocument());
    const draft = screen.getByRole("textbox", { name: "Новое сообщение" });
    changeField(draft, { target: { value: "Мобильный черновик" } });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Закрыть меню" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Меню разделов" })).not.toBeInTheDocument());
    expect(screen.getByRole("textbox", { name: "Новое сообщение" })).toBe(draft);
    expect(draft).toHaveTextValue("Мобильный черновик");
    act(() => { mobileMedia.matches = false; mobileMedia.dispatchEvent(new Event("change")); });
    fireEvent.click(screen.getByRole("button", { name: "Свернуть меню" }));
    expect(document.querySelector(".app-shell")).toHaveClass("rail-collapsed");
    act(() => { mobileMedia.matches = true; mobileMedia.dispatchEvent(new Event("change")); });
    expect(document.querySelector(".app-shell")).not.toHaveClass("rail-collapsed");
    act(() => { mobileMedia.matches = false; mobileMedia.dispatchEvent(new Event("change")); });
    expect(document.querySelector(".app-shell")).toHaveClass("rail-collapsed");
    expect(draft).toHaveTextValue("Мобильный черновик");
  });

  it("opens survey analytics only on demand and retains its draft across section changes", async () => {
    const survey: SurveyAnalysisDetail = {
      analysis: { id: "survey-test", title: "Сохранённый опрос", fileName: "sample.csv", revision: 1,
        archived: false, createdAt: "2026-10-12T00:00:00Z", updatedAt: "2026-10-12T00:00:00Z",
        configuration: { sheet: 0, headerRow: 0, types: {}, separator: ";", missingValues: [], query: "", filters: [], savedViews: [] } },
      workbook: { warnings: [], sheets: [{ name: "Ответы", rows: [["Вопрос"], ["Ответ"]] }] },
    };
    const server = mockServer();
    const original = server.getMockImplementation()!;
    server.mockImplementation(async (input, options) => {
      const url = String(input);
      if (url.endsWith("/survey-analyses")) return response([survey.analysis]);
      if (url.endsWith("/survey-analyses/survey-test")) return response(survey);
      return original(input, options);
    });
    render(<App />);
    await loginToWorkspace("aziza", "home");
    expect(server.mock.calls.some(([input]) => String(input).includes("/survey-analyses"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Аналитика опросов" }));
    await screen.findByRole("heading", { name: "Аналитика опросов" });
    fireEvent.click(await screen.findByRole("button", { name: /Сохранённый опрос/ }));
    const title = await screen.findByRole("textbox", { name: "Название анализа" });
    changeField(title, { target: { value: "Несохранённый черновик" } });
    fireEvent.click(screen.getByRole("button", { name: "Главная" }));
    await screen.findByLabelText("Персональная Главная");
    expect(title).not.toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Аналитика опросов" }));
    expect(screen.getByRole("textbox", { name: "Название анализа" })).toBe(title);
    expect(title).toHaveTextValue("Несохранённый черновик");
    expect(server.mock.calls.filter(([input]) => String(input).endsWith("/survey-analyses/survey-test"))).toHaveLength(1);
  });

  it("starts on personal Home after login, ignoring the previous web or desktop section", async () => {
    sessionStorage.setItem("yuksalish:web:last-section", "messenger");
    for (const person of people) localStorage.setItem(`yuksalish:resume-section:${person.id}`, "calendar");
    mockServer(); render(<App />);
    await loginToWorkspace("aziza", "home");
    expect(screen.getByLabelText("Персональная Главная")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Новое сообщение" })).not.toBeInTheDocument();
  });

  it("requires a password before opening the workspace", () => {
    mockServer();
    render(<App />);

    expect(screen.getByRole("heading", { name: "Добро пожаловать" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Сообщения" })).not.toBeInTheDocument();
  });

  it("stores a protected refresh session after a successful password login", async () => {
    const saveSession = vi.fn().mockResolvedValue(true);
    vi.stubGlobal("yuksalish", {
      loadSession: vi.fn().mockResolvedValue(null),
      saveSession,
      clearSession: vi.fn().mockResolvedValue(undefined),
      onNotificationOpen: vi.fn(() => () => undefined),
    });
    mockServer();
    render(<App />);

    await screen.findByRole("button", { name: "Войти" });
    await loginToWorkspace();
    await waitFor(() => expect(saveSession).toHaveBeenCalledWith("refresh-token"));
  });

  it("restores a saved session without asking the employee for a password", async () => {
    const loadSession = vi.fn().mockResolvedValue("stored-refresh-token");
    const saveSession = vi.fn().mockResolvedValue(true);
    vi.stubGlobal("yuksalish", {
      version: "0.30.2",
      loadSession,
      saveSession,
      clearSession: vi.fn().mockResolvedValue(undefined),
      onNotificationOpen: vi.fn(() => () => undefined),
    });
    const fetchMock = mockServer();
    render(<App />);

    await screen.findByText("Сервер подключён");
    await screen.findByRole("heading", { name: /Добрый день/ });
    expect(screen.queryByRole("heading", { name: "Добро пожаловать" })).not.toBeInTheDocument();
    expect(loadSession).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/auth/refresh"),
      expect.objectContaining({ body: JSON.stringify({ refreshToken: "stored-refresh-token" }) }),
    );
    expect(saveSession).toHaveBeenCalledWith("rotated-refresh-token");
  });

  it("keeps branding in the rail and a live status without a duplicate header logo", async () => {
    const fetchMock = mockServer();
    const server = fetchMock.getMockImplementation()!;
    render(<App />);
    await loginToWorkspace();
    expect(screen.getAllByRole("img", { name: "Yuksalish" })).toHaveLength(1);
    expect(screen.getByRole("img", { name: "Yuksalish" })).toHaveClass("rail-brand");
    expect(document.querySelector(".global-bar img")).toBeNull();
    expect(screen.getByRole("button", { name: "Подключение: Сервер подключён" })).not.toHaveClass("has-error");

    fetchMock.mockImplementation((input, options) => {
      if (String(input).includes("/messages") && options?.method === "POST") return Promise.reject(new Error("Test connection failure"));
      return server(input, options);
    });
    changeField(screen.getByRole("textbox", { name: "Новое сообщение" }), { target: { value: "Не отправлено" } });
    fireEvent.click(screen.getByRole("button", { name: "Отправить сообщение" }));
    const failedStatus = await screen.findByText("Не удалось выполнить операцию");
    expect(failedStatus.closest("button")).toHaveClass("connection-indicator", "has-error");
    expect(failedStatus).not.toHaveClass("online");
    expect(screen.queryByText("Сервер подключён")).not.toBeInTheDocument();
  });

  it.each(["aziza", "malika"])("returns %s to personal Home through the sidebar logo", async username => {
    mockServer();
    render(<App />);
    await loginToWorkspace(username, "home");
    fireEvent.click(within(screen.getByRole("navigation")).getByRole("button", { name: "Задачи" }));
    await screen.findByRole("heading", { name: "Задачи" });
    const logo = screen.getByRole("button", { name: "Перейти на Главную" });
    expect(within(logo).getByRole("img", { name: "Yuksalish" })).toBeInTheDocument();
    fireEvent.click(logo);
    expect(await screen.findByRole("heading", { name: /Добрый день/ })).toBeVisible();
    expect(logo).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "Главная" })).toHaveAttribute("aria-current", "page");
  });

  it("keeps actual section counters on the buttons inside More", async () => {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("adaptive-rail-nav") ? 45 : 0;
    });
    mockServer();
    render(<App />);
    await loginToWorkspace("aziza", "home");
    fireEvent.click(screen.getByRole("button", { name: /Ещё, \d+ разделов/ }));
    const drawer = screen.getByRole("complementary", { name: "Другие разделы" });
    expect(drawer.querySelector("header")).toHaveTextContent(/^Другие разделы$/);
    expect(within(drawer).queryByRole("button", { name: "Уведомления" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Уведомления" })).toHaveAttribute("aria-description", "Уведомления: непрочитанных 2");
    expect(within(drawer).getByRole("button", { name: "Задачи" }).querySelector(".rail-badge")).toHaveTextContent(String(initialTasks.filter(task => !["completed", "cancelled"].includes(task.status)).length));
    expect(within(drawer).getByRole("button", { name: "Календарь" }).querySelector(".rail-badge")).toBeNull();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Уведомления" }));
    fireEvent.click(screen.getByRole("button", { name: "Уведомления" }));
    expect(await screen.findByRole("heading", { name: "Требует моего внимания" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Ещё, \d+ разделов/ })).toHaveAttribute("aria-expanded", "false");
  });

  it("opens the standalone team overview for an authorized position and hides it from an employee", async () => {
    mockServer();
    render(<App />);
    await loginToWorkspace("malika");
    fireEvent.click(screen.getByRole("button", { name: "Обзор команды" }));

    expect(await screen.findByRole("heading", { name: "Добрый день, Малика" })).toBeInTheDocument();
    expect(screen.getByText(/не норму и не оценку сотрудника/i)).toBeInTheDocument();

    cleanup();
    mockServer();
    render(<App />);
    await loginToWorkspace("baxtiyor");
    expect(screen.queryByRole("button", { name: "Обзор команды" })).not.toBeInTheDocument();
  });

  it("opens the chairman's team overview as Home with the allowed personal panels", async () => {
    mockServer({ chairmanLogin: true, withSubsidyRequest: true });
    render(<App />);
    await loginToWorkspace("malika", "home");

    expect(screen.getByRole("button", { name: "Обзор команды" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("button", { name: "Главная" })).not.toBeInTheDocument();
    expect(screen.getByText("Ваше рабочее пространство")).toBeInTheDocument();
    for (const heading of ["Мой фокус", "Важные уведомления", "Мини-мессенджер", "Ближайшие встречи", "Мои письма", "События из ленты"]) {
      expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument();
    }
    for (const heading of ["Моя эффективность", "Мой отдел", "Награды и достижения", "Отклик на мои сообщения"]) {
      expect(screen.queryByRole("heading", { name: heading })).not.toBeInTheDocument();
    }
    const paymentCard = within(screen.getByRole("region", { name: "Ключевые показатели команды" })).getByText("Заявки на оплату").closest("button")!;
    expect(paymentCard).toHaveTextContent("1");
    fireEvent.click(paymentCard);
    fireEvent.click(within(screen.getByRole("region", { name: "Заявки на оплату, ожидающие решения" })).getByRole("button", { name: /Оплата по субсидии/ }));
    expect(await screen.findByRole("dialog", { name: /Оплата по субсидии/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Обзор команды", hidden: true })).toHaveAttribute("aria-current", "page");
  });

  it.each(["trips", "leaves"] as const)("opens the server-authorized deputy %s inbox and exact request", async (kind) => {
    deputyApprovalServer();
    render(<App />);
    await loginToWorkspace("malika", "home");
    fireEvent.click(screen.getByRole("button", { name: "Обзор команды" }));
    const metric = await screen.findByRole("button", { name: kind === "trips" ? /Поездки на согласование/ : /Отпуска на согласование/ });
    await waitFor(() => expect(metric).toHaveTextContent("1"));
    clickWithFocus(metric);
    const queue = await screen.findByRole("dialog", { name: kind === "trips" ? "Поездки на вашем согласовании" : "Отпуска на вашем согласовании" });
    clickWithFocus(within(queue).getByRole("button", { name: kind === "trips" ? /Тестовый Самарканд/ : /Заявление на отпуск/ }));
    if (kind === "trips") {
      expect(screen.queryByRole("heading", { name: "Согласование поездок" })).not.toBeInTheDocument();
      expect(await screen.findByRole("heading", { name: "Тестовый Самарканд" })).toBeInTheDocument();
      expect(await screen.findByRole("button", { name: "Закрыть карточку поездки" })).toBeInTheDocument();
      expect(await screen.findByRole("button", { name: "Согласовать и передать председателю" })).toBeInTheDocument();
      expect(screen.getByRole("dialog", { name: "Тестовый Самарканд" })).toBeInTheDocument();
      clickWithFocus(screen.getByRole("button", { name: "Закрыть карточку поездки" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Тестовый Самарканд" })).not.toBeInTheDocument());
    } else {
      const leaveDialog = await screen.findByRole("dialog", { name: "Согласование отпуска" }, { timeout: 5000 });
      expect(await within(leaveDialog).findByRole("button", { name: "Утвердить и подписать приказ" }, { timeout: 5000 })).toBeInTheDocument();
      expect(within(leaveDialog).getByRole("heading", { name: "Решение первого заместителя" })).toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "Отпуска", level: 1 })).not.toBeInTheDocument();
      clickWithFocus(within(screen.getByRole("dialog", { name: "Согласование отпуска" })).getByRole("button", { name: "Закрыть" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Согласование отпуска" })).not.toBeInTheDocument());
    }
    expect(await screen.findByRole("region", { name: "Ключевые показатели команды" })).toBeInTheDocument();
    await waitFor(() => expect(metric).toHaveFocus());
  });

  it("opens the chairman's signature letter from the team metrics", async () => {
    mockServer({ chairmanLogin: true });
    render(<App />);
    await loginToWorkspace("malika", "home");
    const metrics = screen.getByRole("region", { name: "Ключевые показатели команды" });
    const signatures = within(metrics).getByRole("button", { name: /Письма на подпись/ });
    await waitFor(() => expect(signatures).toHaveTextContent("1"));
    await waitFor(() => expect(within(metrics).queryByRole("button", { name: /Поездки на согласование/ })).not.toBeInTheDocument());
    expect(within(metrics).queryByRole("button", { name: /Отпуска на согласование/ })).not.toBeInTheDocument();
    expect(within(metrics).getAllByRole("button")).toHaveLength(9);
    const grants = within(metrics).getByRole("group", { name: "Гранты: проверка и запуск" });
    expect(within(grants).getAllByRole("button")).toHaveLength(2);
    expect(within(grants).getByRole("button", { name: /Заявки на гранты/ })).toBeInTheDocument();
    expect(within(grants).getByRole("button", { name: /Запросы на постановку грантов/ })).toBeInTheDocument();
    clickWithFocus(signatures);
    clickWithFocus(within(screen.getByRole("region", { name: "Письма, ожидающие вашей подписи" })).getByRole("button", { name: /Письмо из обзора команды/ }));
    const letterDialog = await screen.findByRole("dialog", { name: /Письмо из обзора команды/ });
    expect(screen.queryByRole("heading", { name: "AI Referent" })).not.toBeInTheDocument();
    expect(document.querySelector(".ai-referent-header")).toBeNull();
    clickWithFocus(within(letterDialog).getByRole("button", { name: /^Закрыть$/ }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Письмо из обзора команды/ })).not.toBeInTheDocument());
    expect(await screen.findByRole("region", { name: "Ключевые показатели команды" })).toBeInTheDocument();
    await waitFor(() => expect(signatures).toHaveFocus());
  });

  it("keeps the sidebar editor open after clicking the pencil", async () => {
    mockServer();
    render(<App />);
    await loginToWorkspace();

    fireEvent.click(screen.getByRole("button", { name: "Изменить порядок меню" }));

    expect(screen.getByRole("form", { name: "Порядок главного меню" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Сохранить порядок меню" })).toHaveAttribute("type", "button");
    expect(screen.getByRole("button", { name: "Сохранить" })).toBeInTheDocument();
  });

  it("shows invitation activation without entering the workspace", () => {
    mockServer();
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Активация приглашения" }));
    expect(screen.getByRole("heading", { name: "Создание учётной записи" })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Код приглашения/)).toBeInTheDocument();
  });

  it("shows administrator-issued password recovery without entering the workspace", () => {
    mockServer();
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Сброс доступа" }));
    expect(screen.getByRole("heading", { name: "Новый пароль" })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Код сброса доступа/)).toBeInTheDocument();
  });

  it("keeps the floating messenger and draft across pages and its full-section handoff", async () => {
    mockServer();
    render(<App />);
    await loginToWorkspace("aziza", "home");
    fireEvent.click(screen.getByRole("button", { name: "Открыть мини-мессенджер" }));
    const mini = await screen.findByRole("dialog", { name: "Мини-мессенджер" });
    fireEvent.click(within(mini).getByRole("button", { name: /^Финансы и закупки/ }));
    const editor = await within(mini).findByRole("textbox", { name: "Новое сообщение" });
    changeField(editor, { target: { value: "Общий черновик" } });
    fireEvent.click(within(screen.getByRole("navigation")).getByRole("button", { name: /^Задачи/ }));
    expect(editor).toBeInTheDocument();
    expect(editor).toHaveTextContent("Общий черновик");
    fireEvent.click(screen.getByRole("button", { name: "Открыть полный мессенджер" }));
    await screen.findByRole("region", { name: "Раздел мессенджера" });
    expect(screen.getByRole("textbox", { name: "Новое сообщение" })).toBe(editor);
    expect(screen.queryByRole("button", { name: "Открыть мини-мессенджер" })).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("navigation")).getByRole("button", { name: /^Задачи/ }));
    await screen.findByRole("button", { name: "Открыть мини-мессенджер" });
    fireEvent.click(screen.getByRole("button", { name: "Открыть мини-мессенджер" }));
    await screen.findByRole("dialog", { name: "Мини-мессенджер" });
    expect(screen.getByRole("textbox", { name: "Новое сообщение" })).toBe(editor);
  });

  it("logs in and sends a server-backed message", async () => {
    mockServer();
    render(<App />);
    await loginToWorkspace();

    const composer = screen.getByRole("textbox", { name: "Новое сообщение" });
    changeField(composer, { target: { value: "Заявку подготовила" } });
    fireEvent.click(screen.getByRole("button", { name: "Отправить сообщение" }));
    expect(await screen.findByText("Заявку подготовила")).toBeInTheDocument();
  });

  it("keeps an acknowledged send visible when an older background response arrives later", async () => {
    const fetchMock = mockServer();
    const server = fetchMock.getMockImplementation()!;
    render(<App />);
    await loginToWorkspace();
    let releaseOld!: (response: Response) => void;
    let releaseFresh!: (response: Response) => void;
    let stale: Response | undefined;
    let fresh: Response | undefined;
    let requests = 0;
    fetchMock.mockImplementation(async (input, options) => {
      if (new URL(String(input)).pathname.endsWith("/workspace/bootstrap")) {
        const captured = await server(input, options);
        requests++;
        if (requests === 1) { stale = captured; return new Promise<Response>((done) => { releaseOld = done; }); }
        if (requests === 2) { fresh = captured; return new Promise<Response>((done) => { releaseFresh = done; }); }
        return captured;
      }
      return server(input, options);
    });
    fireEvent(window, new Event("focus"));
    await waitFor(() => expect(stale).toBeDefined());
    changeField(screen.getByRole("textbox", { name: "Новое сообщение" }), { target: { value: "Не пропадаю после подтверждения" } });
    fireEvent.click(screen.getByRole("button", { name: "Отправить сообщение" }));
    await waitFor(() => expect(document.querySelector('[data-message-id="server-message"]')).toHaveTextContent("Не пропадаю после подтверждения"));
    await act(async () => releaseOld(stale!));
    await waitFor(() => expect(fresh).toBeDefined());
    expect(document.querySelector('[data-message-id="server-message"]')).toHaveTextContent("Не пропадаю после подтверждения");
    await act(async () => releaseFresh(fresh!));
    expect(document.querySelectorAll('[data-message-id="server-message"]')).toHaveLength(1);
    expect(document.querySelector('[data-message-id="server-message"]')).toHaveTextContent("Не пропадаю после подтверждения");
  });

  it.each(["online", "focus"])("refreshes incoming messages after %s without a websocket event", async (eventName) => {
    const fetchMock = mockServer();
    const server = fetchMock.getMockImplementation()!;
    render(<App />);
    await loginToWorkspace();
    fetchMock.mockImplementation(async (input, options) => {
      const result = await server(input, options);
      if (!new URL(String(input)).pathname.endsWith("/workspace/bootstrap")) return result;
      const snapshot = await result.json();
      return response({ ...snapshot, messages: [...snapshot.messages, {
        id: "recovered-incoming", chatId: initialChats[0]!.id, authorId: "dilshod", body: "Догрузилось без перезахода", time: "12:01",
      }] });
    });
    fireEvent(window, new Event(eventName));
    expect(await screen.findByText("Догрузилось без перезахода")).toBeInTheDocument();
  });

  it("uploads a real attachment with a new message", async () => {
    const fetchMock = mockServer();
    render(<App />);
    await loginToWorkspace();

    const file = new File(["invoice"], "invoice.txt", { type: "text/plain" });
    changeField(screen.getByLabelText("Файлы сообщения"), {
      target: { files: [file] },
    });
    changeField(screen.getByRole("textbox", { name: "Новое сообщение" }), {
      target: { value: "Счёт приложен" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Отправить сообщение" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/attachments/message/server-message"),
        expect.objectContaining({ method: "PUT" }),
      ),
    );
    expect(await screen.findByText("invoice.txt")).toBeInTheDocument();
  });

  it("creates a linked task directly from a message", async () => {
    mockServer();
    render(<App />);
    await loginToWorkspace();

    fireEvent.contextMenu(document.querySelector(".message")!);
    fireEvent.click(screen.getByRole("button", { name: "В задачу" }));
    expect(screen.getByRole("dialog", { name: "Новая задача" })).toBeInTheDocument();
    changeField(screen.getByRole("textbox", { name: "Название задачи" }), {
      target: { value: "Проверить счёт из переписки" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Добавить задачу" }));

    // A cold worker must mount the destination section before its notice is visible.
    expect(await screen.findByText("Создана из сообщения · связь сохранена", {}, { timeout: 5_000 })).toBeInTheDocument();
    const closeNotice = screen.queryByRole("button", { name: "Закрыть уведомление" });
    if (closeNotice) fireEvent.click(closeNotice);
    await waitFor(
      () => {
        expect(screen.queryByText("Создана из сообщения · связь сохранена")).not.toBeInTheDocument();
      },
      { timeout: 5_000 },
    );
    expect(screen.queryByRole("dialog", { name: "Новая задача" })).not.toBeInTheDocument();
    expect(screen.getAllByText("Проверить счёт из переписки").length).toBeGreaterThan(0);
  });

  it("opens the unread queue, marks an item read and follows its deep link", async () => {
    const fetchMock = mockServer();
    render(<App />);
    await loginToWorkspace();

    fireEvent.click(screen.getByRole("button", { name: "Уведомления" }));
    expect(screen.getByRole("heading", { name: "Требует моего внимания" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Новые уведомления/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Уведомления" })).toHaveAttribute("aria-description", "Уведомления: непрочитанных 2");
    expect(document.querySelector(".notification-bell-dot")).not.toBeNull();
    expect(screen.getByText("1", { selector: ".notification-metrics strong" })).toBeInTheDocument();

    fireEvent.click(screen.getByText("Задача требует внимания").closest("button")!);
    expect(await screen.findByRole("heading", { name: initialTasks[0]!.title })).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/notifications/notification-task/read"),
      expect.objectContaining({ method: "PATCH" }),
    ));
    await waitFor(() => expect(document.querySelector(".tasks-view")).not.toBeNull(), { timeout: 5000 });
    const taskDialogClose = document.querySelector<HTMLButtonElement>(".task-detail-close");
    expect(taskDialogClose).not.toBeNull();
    fireEvent.click(taskDialogClose!);
    await waitFor(() => expect(document.querySelector(".task-record-dialog")).toBeNull());
    fireEvent.click(await screen.findByRole("button", {
      name: `Открыть задачу: ${initialTasks[1]!.title}`,
    }, { timeout: 5000 }));
    expect(await screen.findByRole("heading", { name: initialTasks[1]!.title }, { timeout: 6000 })).toBeInTheDocument();

    const reopenedTaskDialog = screen.getByRole("dialog", { name: initialTasks[1]!.title });
    fireEvent.click(within(reopenedTaskDialog).getByRole("button", { name: "Закрыть задачу" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: initialTasks[1]!.title })).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Уведомления" }));
    fireEvent.click(screen.getByRole("button", { name: "Прочитать все" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/notifications/read-all"),
      expect.objectContaining({ method: "POST" }),
    ));
  });

  it("updates the read percentage after confirmation without resolving actions", async () => {
    const fetchMock = mockServer();
    render(<App />);
    await loginToWorkspace();
    fireEvent.click(screen.getByRole("button", { name: "Уведомления" }));
    fireEvent.click(screen.getByRole("button", { name: "Прочитать все" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/notifications/read-all"),
      expect.objectContaining({ method: "POST" }),
    ));
    await waitFor(() => expect(screen.getByRole("progressbar", { name: "Доля прочитанных уведомлений" })).toHaveAttribute("aria-valuenow", "100"));
    expect(screen.getByRole("button", { name: /Нужно решить/ })).toHaveTextContent("1");
    expect(screen.getByRole("button", { name: "Прочитать все" })).toBeDisabled();
  });

  it("filters the notification queue by its source without losing history", async () => {
    mockServer();
    render(<App />);
    await loginToWorkspace();

    fireEvent.click(screen.getByRole("button", { name: "Уведомления" }));
    fireEvent.click(screen.getByRole("button", { name: /Вся история/ }));
    expect(screen.getByText("Задача требует внимания")).toBeInTheDocument();
    expect(screen.getByText("Новое сообщение · Финансы и закупки")).toBeInTheDocument();

    fireEvent.click(within(screen.getByRole("group", { name: "Фильтр по разделу" }))
      .getByRole("button", { name: "Мессенджер" }));
    expect(screen.queryByText("Задача требует внимания")).not.toBeInTheDocument();
    expect(screen.getByText("Новое сообщение · Финансы и закупки")).toBeInTheDocument();
  });

  it("allows closing and reopening a request reached through a notification", async () => {
    mockServer({
      withReturnedRequest: true,
      extraNotifications: [{
        id: "notification-approval",
        kind: "approval",
        priority: "attention",
        title: "Исправить заявку",
        body: "Вернувшаяся заявка",
        section: "payment_requests",
        entityId: "returned-request",
        requiresAction: true,
        isReminder: false,
        occurredAt: "2026-09-04T09:30:00Z",
      }],
    });
    render(<App />);
    await loginToWorkspace();
    fireEvent.click(screen.getByRole("button", { name: "Уведомления" }));
    fireEvent.click(screen.getByText("Исправить заявку").closest("button")!);
    expect(await screen.findByRole("dialog", { name: "Вернувшаяся заявка" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Закрыть карточку заявки" }));
    expect(screen.queryByRole("dialog", { name: "Вернувшаяся заявка" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Уведомления" }));
    expect(await screen.findByRole("button", { name: /Новые уведомления/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("Исправить заявку")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Нужно решить/ }));
    fireEvent.click(screen.getByText("Исправить заявку").closest("button")!);
    expect(await screen.findByRole("dialog", { name: "Вернувшаяся заявка" })).toBeInTheDocument();
  });
});
