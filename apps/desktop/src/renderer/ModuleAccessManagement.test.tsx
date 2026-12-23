import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FluentProvider } from "@fluentui/react-components";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DirectoryBootstrap } from "@yuksalish/contracts";
import { ModuleAccessManagement } from "./ModuleAccessManagement";
import { workspaceTheme } from "./workspace-theme";
import { setModuleAccessRule, setRegionalAssistantAccess } from "./workspace-api";

vi.mock("./workspace-api", () => ({
  setModuleAccessRule: vi.fn(),
  deleteModuleAccessRule: vi.fn(),
  setRegionalAssistantAccess: vi.fn(),
}));

const directory: DirectoryBootstrap = {
  roles: [{ key: "employee", label: "Сотрудник", description: "" }],
  departments: [
    { id: "central", code: "ca", name: "ЦА", scope: "central", assignedUsersCount: 1 },
    { id: "region", code: "navoi", name: "Навои", scope: "regional", assignedUsersCount: 2 },
  ],
  positions: [], employees: [{
    id: "staff-1", username: "staff", name: "Сотрудник ЦА", role: "employee",
    departmentId: "central", status: "active",
  }],
  modules: [{ key: "assistant", label: "ИИ-ассистент", status: "available" }],
  accessRules: [],
};

describe("document registry access", () => {
  const registryDirectory: DirectoryBootstrap = {
    ...directory,
    modules: [{ key: "incoming_letters", label: "Документооборот", status: "available" }],
  };
  const registryPermissions = { view: true, create: true, edit: false, approve: false, admin: false };

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it("grants only registration when a SaaS employee inherits read access", async () => {
    vi.stubEnv("VITE_WORKSPACE_SAAS", "true");
    vi.mocked(setModuleAccessRule).mockResolvedValue({
      id: "registry-rule", subjectType: "role", subjectKey: "employee", moduleKey: "incoming_letters",
      permissions: registryPermissions,
    });
    render(<FluentProvider theme={workspaceTheme}><ModuleAccessManagement
      token="test-token" directory={registryDirectory} onRuleChanged={vi.fn()} onRuleDeleted={vi.fn()}
    /></FluentProvider>);

    const create = screen.getByRole("checkbox", { name: "Документооборот: Создание" });
    expect(screen.getByRole("checkbox", { name: "Документооборот: Просмотр" })).toBeChecked();
    expect(create).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Документооборот: Изменение" })).not.toBeChecked();
    fireEvent.click(create);

    await waitFor(() => expect(setModuleAccessRule).toHaveBeenCalledWith(
      "test-token", "role", "employee", "incoming_letters", registryPermissions,
    ));
  });

  it("keeps the standalone employee defaults", () => {
    vi.stubEnv("VITE_WORKSPACE_SAAS", "false");
    render(<FluentProvider theme={workspaceTheme}><ModuleAccessManagement
      token="test-token" directory={registryDirectory} onRuleChanged={vi.fn()} onRuleDeleted={vi.fn()}
    /></FluentProvider>);

    expect(screen.getByRole("checkbox", { name: "Документооборот: Создание" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Документооборот: Изменение" })).toBeChecked();
  });
});

describe("regional assistant access", () => {
  it("locks all rules during a write and retains server state after failure", async () => {
    let reject!: (error: Error) => void;
    vi.mocked(setModuleAccessRule).mockReturnValue(new Promise((_, no) => { reject = no; }));
    render(<FluentProvider theme={workspaceTheme}><ModuleAccessManagement token="test-token" directory={{ ...directory, modules: [...directory.modules, { key: "tasks", label: "Задачи", status: "available" }] }} onRuleChanged={vi.fn()} onRuleDeleted={vi.fn()} /></FluentProvider>);
    fireEvent.click(screen.getByRole("checkbox", { name: "ИИ-ассистент: Просмотр" }));
    expect(screen.getByRole("checkbox", { name: "Задачи: Просмотр" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Получатель правила доступа" })).toBeDisabled();
    reject(new Error("Права не изменены сервером"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Права не изменены сервером");
    expect(screen.getByRole("checkbox", { name: "ИИ-ассистент: Просмотр" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Задачи: Просмотр" })).toBeEnabled();
  });
  beforeEach(() => vi.resetAllMocks());
  afterEach(cleanup);

  it("changes all verified regions through one server operation", async () => {
    const changed = vi.fn();
    vi.mocked(setRegionalAssistantAccess).mockResolvedValue([{
      id: "rule-1", subjectType: "department", subjectKey: "region",
      moduleKey: "assistant",
      permissions: { view: false, create: false, edit: false, approve: false, admin: false },
    }]);
    render(<FluentProvider theme={workspaceTheme}><ModuleAccessManagement
      token="test-token" directory={directory} onRuleChanged={changed} onRuleDeleted={vi.fn()}
    /></FluentProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Отключить всем регионам" }));
    await waitFor(() => expect(setRegionalAssistantAccess).toHaveBeenCalledWith("test-token", false));
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ subjectKey: "region" }));
    expect(screen.getByRole("status")).toHaveTextContent("1 региональных подразделений");
  });

  it("does not offer bulk control before department classification", () => {
    render(<FluentProvider theme={workspaceTheme}><ModuleAccessManagement
      token="test-token" directory={{ ...directory, departments: directory.departments.map((item) => ({ ...item, scope: undefined })) }}
      onRuleChanged={vi.fn()} onRuleDeleted={vi.fn()}
    /></FluentProvider>);
    expect(screen.getByRole("button", { name: "Разрешить всем регионам" })).toBeDisabled();
  });

  it("disables every assistant permission for the selected employee", async () => {
    vi.mocked(setModuleAccessRule).mockResolvedValue({
      id: "rule-staff", subjectType: "user", subjectKey: "staff-1", moduleKey: "assistant",
      permissions: { view: false, create: false, edit: false, approve: false, admin: false },
    });
    render(<FluentProvider theme={workspaceTheme}><ModuleAccessManagement
      token="test-token" directory={directory} onRuleChanged={vi.fn()} onRuleDeleted={vi.fn()}
    /></FluentProvider>);
    fireEvent.change(screen.getByRole("combobox", { name: "Уровень правила доступа" }), {
      target: { value: "user" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Отключить сотруднику" }));
    await waitFor(() => expect(setModuleAccessRule).toHaveBeenCalledWith(
      "test-token", "user", "staff-1", "assistant",
      { view: false, create: false, edit: false, approve: false, admin: false },
    ));
  });
});
