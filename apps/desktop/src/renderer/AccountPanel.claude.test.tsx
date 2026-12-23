import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { afterEach, expect, it, vi } from "vitest";

import { AccountPanel } from "./AccountPanel";
import { acceptWorkspaceRuntime, clearWorkspaceRuntime, verifyWorkspaceRuntime } from "./workspace-runtime";

vi.mock("./workspace-api", () => ({
  getTotpStatus: vi.fn().mockResolvedValue({ enabled: false }),
  loadSessions: vi.fn().mockResolvedValue([]),
  loadBirthdayPreference: vi.fn().mockResolvedValue({ day: null, month: null }),
}));

afterEach(() => {
  cleanup();
  clearWorkspaceRuntime();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const connectorUrl = "https://workspace.opinions.uz/mcp";
const admin = {
  id: "tenant-admin", username: "tenant-admin", name: "Acme Admin", initials: "AA",
  role: "admin", color: "#005a9e",
} as const;

function renderPanel() {
  return render(<FluentProvider theme={webLightTheme}>
    <AccountPanel token="synthetic-token" user={admin} onClose={vi.fn()} onLogout={vi.fn()} />
  </FluentProvider>);
}

it("keeps the Claude connection guide available in standalone builds", async () => {
  vi.stubEnv("VITE_WORKSPACE_SAAS", "false");
  renderPanel();
  fireEvent.click(screen.getByRole("button", { name: "Подключение Claude" }));
  expect(screen.getByRole("textbox", { name: "Адрес коннектора" })).toHaveValue(connectorUrl);
  expect(screen.getByText("Yuksalish Workspace")).toBeVisible();
  fireEvent.click(screen.getByText("Уже подключено или не получается войти?"));
  expect(screen.getByText(/Ранее выданный доступ сам не расширяется/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Скопировать пример: Гранты" })).toBeVisible();
  await waitFor(() => expect(screen.queryByText("Проверяем защиту…")).not.toBeInTheDocument());
});

it.each([false, true])("hides the entire Claude guide for a SaaS admin (runtime loaded=%s)", async (loaded) => {
  vi.stubEnv("VITE_WORKSPACE_SAAS", "true");
  if (loaded) acceptWorkspaceRuntime(verifyWorkspaceRuntime({
    deploymentMode: "saas",
    tenant: { id: "acme", slug: "acme", origin: "https://acme.example.test" },
    branding: { productName: "Workspace", companyName: "Acme", logoUrl: null },
    serverNow: "2031-03-24T12:00:00Z", subscriptionExpiresAt: null, readOnly: false,
    entitledModules: ["tasks"], revision: 1,
  }, "https://acme.example.test"));
  const { container } = renderPanel();
  const expectGuideAbsent = () => {
    expect(screen.queryByRole("button", { name: "Подключение Claude" })).not.toBeInTheDocument();
    expect(container.querySelector("#account-page-claude")).not.toBeInTheDocument();
    expect(container.querySelector(".claude-connection-guide")).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue(connectorUrl)).not.toBeInTheDocument();
  };
  expectGuideAbsent();
  await waitFor(() => expect(screen.queryByText("Проверяем защиту…")).not.toBeInTheDocument());
  expectGuideAbsent();
});
