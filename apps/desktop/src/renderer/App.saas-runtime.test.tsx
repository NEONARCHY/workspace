import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { moduleKeys } from "@yuksalish/contracts";
import { App } from "./App";
import { clickWithFocus, render, mockServer, loginToWorkspace, response } from "./app-test-harness";
import { acceptWorkspaceRuntime, clearWorkspaceRuntime, getRuntimeSnapshot, markRuntimeReadOnly, subscriptionReadOnlyMessage } from "./workspace-runtime";
import "./IncomingLettersView";
import "./TasksView";

beforeEach(() => {
  vi.stubEnv("VITE_WORKSPACE_SAAS", "true"); clearWorkspaceRuntime();
  acceptWorkspaceRuntime({ deploymentMode: "saas", tenant: { id: "company-a", slug: "company-a", origin: "http://127.0.0.1:8080" },
    branding: { companyName: "Company A", productName: "Workspace", logoUrl: null },
    serverNow: new Date().toISOString(), subscriptionExpiresAt: null, readOnly: false, entitledModules: moduleKeys, revision: 1 });
});

it("reloads server permissions after renewal when the employee logged in during expiry", async () => {
  markRuntimeReadOnly();
  const server = mockServer({ superadminLogin: true });
  const original = server.getMockImplementation()!;
  let renewed = false;
  let bootstraps = 0;
  server.mockImplementation(async (input, options) => {
    const response = await original(input, options);
    if (!String(input).includes("/workspace/bootstrap")) return response;
    bootstraps++;
    const data = await response.json();
    return new Response(JSON.stringify({ ...data, moduleAccess: moduleKeys.map(moduleKey => ({
      moduleKey, permissions: { view: true, create: renewed, edit: renewed, approve: renewed, admin: renewed },
    })) }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  render(<App />);
  await loginToWorkspace("aziza", "home");
  fireEvent.click(screen.getByRole("button", { name: /^Задачи/ }));
  await screen.findByRole("heading", { name: "Задачи" });
  expect(screen.getByRole("button", { name: /Новая задача/ })).toBeDisabled();
  const previousBootstraps = bootstraps;
  renewed = true;
  act(() => acceptWorkspaceRuntime({ ...getRuntimeSnapshot().runtime!, readOnly: false, revision: 2 }));
  await waitFor(() => expect(bootstraps).toBeGreaterThan(previousBootstraps));
  expect(await screen.findByRole("button", { name: /Новая задача/ })).toBeEnabled();
});
afterEach(() => { vi.unstubAllEnvs(); clearWorkspaceRuntime(); });

it("hides private modules and background requests for a company administrator and announces readonly", async () => {
  const server = mockServer({ superadminLogin: true });
  const original = server.getMockImplementation()!;
  server.mockImplementation(async (input, options) => {
    const result = await original(input, options);
    if (!String(input).includes("/workspace/bootstrap")) return result;
    return response({ ...await result.json(), ownerConsoleUrl: "https://owners.example.invalid" });
  });
  render(<App />);
  await loginToWorkspace("malika", "home");
  expect(screen.getByRole("img", { name: "Company A" })).toBeInTheDocument();
  clickWithFocus(screen.getByRole("button", { name: /^Открыть меню профиля:/ }));
  expect(await screen.findByRole("button", { name: "Выйти" })).toBeVisible();
  expect(screen.queryByRole("link", { name: "Управление организациями" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /AI Referent|AI Hisobot|Аналитика опросов|Telegram-доступ|Ежемесячные отчёты/ })).not.toBeInTheDocument();
  expect(document.querySelector('[data-navigation-key="ai_modules"]')).toBeNull();
  await waitFor(() => expect(server.mock.calls.some(([input]) => /\/(assistant|ai-referent|hisobot|monthly-reports|survey-analyses)(?:\/|\?|$)/.test(String(input)))).toBe(false));
  act(() => markRuntimeReadOnly());
  expect(await screen.findByText(subscriptionReadOnlyMessage)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /^Мессенджер/ })).toBeEnabled();
});

it("opens the isolated pilot registry and removes its create action on expiry", async () => {
  act(() => acceptWorkspaceRuntime({ ...getRuntimeSnapshot().runtime!,
    entitledModules: ["home", "employees", "incoming_letters", "tasks", "calendar", "team_overview"] }));
  const server = mockServer({ superadminLogin: true });
  const original = server.getMockImplementation()!;
  server.mockImplementation(async (input, options) => {
    if (String(input).includes("/incoming-documents")) {
      return Response.json({ documents: [], total: 0, offset: 0, limit: 30, canRegister: true });
    }
    return original(input, options);
  });

  render(<App />);
  await loginToWorkspace("aziza", "home");
  fireEvent.click(screen.getByRole("button", { name: "Документооборот" }));
  expect(await screen.findByRole("tab", { name: "Входящие" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Исходящие" })).toBeInTheDocument();
  expect(await screen.findByRole("button", { name: "Зарегистрировать письмо" })).toBeInTheDocument();
  expect(screen.queryByRole("tab", { name: "Письма из ЭДО" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Заявки на оплату/ })).not.toBeInTheDocument();
  expect(server.mock.calls.some(([input]) => /\/incoming-letters(?:[/?]|$)/.test(String(input)))).toBe(false);

  act(() => markRuntimeReadOnly());
  await waitFor(() => expect(screen.queryByRole("button", { name: "Зарегистрировать письмо" })).not.toBeInTheDocument());
  expect(screen.getByRole("tab", { name: "Входящие" })).toBeInTheDocument();
});
