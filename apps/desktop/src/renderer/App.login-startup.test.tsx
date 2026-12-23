import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { AuthenticationSession, SupportRegistry } from "@yuksalish/contracts";
import { describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { clickWithFocus, loginToWorkspace, mockServer, render, response } from "./app-test-harness";
import { changeField } from "./test-fixtures/rich-editor";

const unreadSupport: SupportRegistry = {
  mode: "support",
  indicator: "positive",
  unreadResponseCount: 1,
  requests: [{
    id: "support-unread",
    authorId: "aziza",
    authorName: "Азиза Каримова",
    authorUsername: "aziza",
    category: "bug",
    subject: "Проверка календаря",
    body: "Пустой календарь после обновления.",
    status: "implemented",
    resolutionCode: "implemented",
    responseUnread: true,
    latestResponseTone: "positive",
    createdAt: "2026-11-26T10:00:00Z",
    updatedAt: "2026-11-27T10:00:00Z",
    messages: [],
  }],
};
const emptyInbox: SupportRegistry = { mode: "inbox", indicator: null, unreadResponseCount: 0, requests: [] };

function deferredResponse() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>((complete) => { resolve = complete; });
  return { promise, resolve };
}

function serverWithSupport(load: (options?: RequestInit) => Response | Promise<Response>) {
  const fetchMock = mockServer();
  const fallback = fetchMock.getMockImplementation()!;
  const support = vi.fn(load);
  fetchMock.mockImplementation(async (input, options) => {
    const endpoint = new URL(String(input)).pathname;
    if (endpoint.endsWith("/support-requests")) return support(options);
    const result = await fallback(input, options);
    if (!endpoint.endsWith("/auth/login")) return result;
    const authenticated = await result.json() as AuthenticationSession;
    return response({ ...authenticated, accessToken: "session-" + authenticated.user.id });
  });
  return { fetchMock, support };
}

const homeHeading = { name: /Добрый день/ };
const profileButton = { name: /^Открыть меню профиля:/ };

describe("Workspace login startup", () => {
  it("opens the authorised owner console in a separate browser tab", async () => {
    const server = mockServer({ superadminLogin: true });
    const original = server.getMockImplementation()!;
    const consoleUrl = "https://owners.example.invalid";
    server.mockImplementation(async (input, options) => {
      const result = await original(input, options);
      if (!String(input).includes("/workspace/bootstrap")) return result;
      return response({ ...await result.json(), ownerConsoleUrl: consoleUrl });
    });

    render(<App />);
    await loginToWorkspace("malika", "home");
    clickWithFocus(screen.getByRole("button", profileButton));
    const link = await screen.findByRole("link", { name: "Управление организациями" });
    expect(link).toHaveAttribute("href", consoleUrl);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("opens Home while support is pending and shows the unread indicator when it arrives", async () => {
    const pendingSupport = deferredResponse();
    const { support } = serverWithSupport(() => pendingSupport.promise);
    render(<App />);

    await loginToWorkspace("aziza", "home");
    expect(screen.getByRole("heading", homeHeading)).toBeVisible();
    await waitFor(() => expect(support).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", profileButton)).not.toHaveAccessibleName(/ответов по обращениям/);

    await act(async () => { pendingSupport.resolve(response(unreadSupport)); });

    const profile = screen.getByRole("button", {
      name: /^Открыть меню профиля:.*Есть 1 новых ответов по обращениям$/,
    });
    clickWithFocus(profile);
    expect(await screen.findByRole("button", { name: "Поддержка" })).toBeVisible();
  });

  it("restores a saved session while the support request is still pending", async () => {
    const pendingSupport = deferredResponse();
    vi.stubGlobal("yuksalish", {
      version: "0.30.2",
      loadSession: vi.fn().mockResolvedValue("stored-refresh-token"),
      saveSession: vi.fn().mockResolvedValue(true),
      clearSession: vi.fn().mockResolvedValue(undefined),
      onNotificationOpen: vi.fn(() => () => undefined),
    });
    const { fetchMock, support } = serverWithSupport(() => pendingSupport.promise);
    render(<App />);

    expect(await screen.findByRole("heading", homeHeading)).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Добро пожаловать" })).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/auth/refresh"), expect.objectContaining({
      body: JSON.stringify({ refreshToken: "stored-refresh-token" }),
    }));
    await waitFor(() => expect(support).toHaveBeenCalledTimes(1));
    await act(async () => { pendingSupport.resolve(response(unreadSupport)); });
    expect(screen.getByRole("button", { name: /Есть 1 новых ответов по обращениям/ })).toBeVisible();
  });

  it("keeps Workspace closed while bootstrap is pending and reports a bootstrap failure", async () => {
    const pendingBootstrap = deferredResponse();
    const { fetchMock, support } = serverWithSupport(() => response(unreadSupport));
    const fallback = fetchMock.getMockImplementation()!;
    const bootstrap = vi.fn(() => pendingBootstrap.promise);
    fetchMock.mockImplementation((input, options) => new URL(String(input)).pathname.endsWith("/workspace/bootstrap")
      ? bootstrap()
      : fallback(input, options));
    render(<App />);

    await screen.findByRole("heading", { name: "Добро пожаловать" });
    changeField(screen.getByLabelText(/^Логин/), { target: { value: "aziza" } });
    changeField(screen.getByLabelText(/^Пароль/), { target: { value: "test-password" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Войти" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Войти" }));
    await waitFor(() => expect(bootstrap).toHaveBeenCalledTimes(1));

    expect(screen.getByRole("button", { name: "Проверяем…" })).toBeDisabled();
    expect(screen.queryByRole("heading", homeHeading)).not.toBeInTheDocument();
    await act(async () => { pendingBootstrap.resolve(response({ detail: "Рабочее пространство недоступно" }, 503)); });

    expect(await screen.findByRole("alert")).toHaveTextContent("Рабочее пространство недоступно");
    expect(screen.queryByRole("heading", homeHeading)).not.toBeInTheDocument();
    expect(support).not.toHaveBeenCalled();
  });

  it("keeps Home and the profile menu usable after a support failure", async () => {
    const pendingSupport = deferredResponse();
    const { support } = serverWithSupport(() => pendingSupport.promise);
    render(<App />);

    await loginToWorkspace("aziza", "home");
    await waitFor(() => expect(support).toHaveBeenCalledTimes(1));
    await act(async () => { pendingSupport.resolve(response({ detail: "Реестр обращений недоступен" }, 503)); });

    expect(screen.getByRole("heading", homeHeading)).toBeVisible();
    expect(screen.queryByText("Реестр обращений недоступен")).not.toBeInTheDocument();
    clickWithFocus(screen.getByRole("button", profileButton));
    expect(await screen.findByRole("button", { name: "Поддержка" })).toBeVisible();
  });

  it("aborts support on logout and ignores the old response after a different employee logs in", async () => {
    const oldSupport = deferredResponse();
    const { support } = serverWithSupport((options) =>
      new Headers(options?.headers).get("Authorization") === "Bearer session-aziza"
        ? oldSupport.promise
        : response(emptyInbox));
    render(<App />);

    await loginToWorkspace("aziza", "home");
    await waitFor(() => expect(support).toHaveBeenCalledTimes(1));
    const oldSignal = support.mock.calls[0]?.[0]?.signal;
    expect(oldSignal?.aborted).toBe(false);
    clickWithFocus(screen.getByRole("button", profileButton));
    fireEvent.click(await screen.findByRole("button", { name: "Выйти" }));

    await screen.findByRole("heading", { name: "Добро пожаловать" });
    expect(oldSignal?.aborted).toBe(true);
    await loginToWorkspace("malika", "home");
    await waitFor(() => expect(support).toHaveBeenCalledTimes(2));
    expect(new Headers(support.mock.calls[1]?.[0]?.headers).get("Authorization")).toBe("Bearer session-malika");

    // The fetch mock still resolves to model an adapter delivering a late response despite abort.
    await act(async () => { oldSupport.resolve(response(unreadSupport)); });

    const profile = screen.getByRole("button", { name: /^Открыть меню профиля: Малика/ });
    expect(profile).not.toHaveAccessibleName(/ответов по обращениям/);
    clickWithFocus(profile);
    expect(await screen.findByRole("button", { name: "Обращения" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Поддержка" })).not.toBeInTheDocument();
  });
});
