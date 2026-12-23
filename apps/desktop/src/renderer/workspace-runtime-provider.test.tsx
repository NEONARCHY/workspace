import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WorkspaceRuntime } from "@yuksalish/contracts";
import { WorkspaceRuntimeProvider } from "./workspace-runtime-provider";
import { OrganizationBrandingSettings } from "./OrganizationBrandingSettings";
import { WorkspaceFluentProvider } from "./WorkspaceFluentProvider";
import { acceptWorkspaceRuntime, clearWorkspaceRuntime, markRuntimeReadOnly } from "./workspace-runtime";

const descriptor = (patch: Partial<WorkspaceRuntime> = {}): WorkspaceRuntime => ({
  deploymentMode: "saas", tenant: { id: "company-a", slug: "company-a", origin: window.location.origin },
  branding: { companyName: "Company A", productName: "Workspace", logoUrl: null },
  serverNow: new Date().toISOString(), subscriptionExpiresAt: null, readOnly: false,
  entitledModules: ["tasks", "messenger"], revision: 1, ...patch,
});
beforeEach(() => { clearWorkspaceRuntime(); vi.stubEnv("VITE_WORKSPACE_SAAS", "true"); vi.stubGlobal("yuksalish", undefined); });
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("does not mount login/session restore until the company's descriptor is verified", async () => {
  let respond!: (value: Response) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => { respond = resolve; })));
  render(<WorkspaceRuntimeProvider><div>Ready to restore session</div></WorkspaceRuntimeProvider>);
  expect(screen.queryByText("Ready to restore session")).not.toBeInTheDocument();
  await waitFor(() => expect(respond).toBeDefined());
  respond(Response.json(descriptor()));
  expect(await screen.findByText("Ready to restore session")).toBeInTheDocument();
});
it("keeps an unknown company out of App and supports retry", async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(descriptor({ tenant: { id: "other", slug: "other", origin: "https://other.example.test" } })))
    .mockResolvedValueOnce(Response.json(descriptor()));
  vi.stubGlobal("fetch", fetchMock);
  render(<WorkspaceRuntimeProvider><div>Verified company</div></WorkspaceRuntimeProvider>);
  const retry = await screen.findByRole("button", { name: "Повторить подключение" });
  expect(screen.queryByText("Verified company")).not.toBeInTheDocument();
  fireEvent.click(retry);
  expect(await screen.findByText("Verified company")).toBeInTheDocument();
});
it("hides an open box when access is suspended and restores it after verification", async () => {
  let suspended = false;
  vi.stubGlobal("fetch", vi.fn(async () => suspended
    ? Response.json({ detail: { code: "box_access_suspended" } }, { status: 403 })
    : Response.json(descriptor({ onlineLicenseRequired: true }))));
  render(<WorkspaceRuntimeProvider><div>Box workspace</div></WorkspaceRuntimeProvider>);
  expect(await screen.findByText("Box workspace")).toBeInTheDocument();

  suspended = true;
  fireEvent(window, new Event("online"));
  expect(await screen.findByText("Доступ к Spacy приостановлен владельцем платформы.")).toBeInTheDocument();
  expect(screen.queryByText("Box workspace")).not.toBeInTheDocument();

  suspended = false;
  fireEvent.click(screen.getByRole("button", { name: "Повторить подключение" }));
  expect(await screen.findByText("Box workspace")).toBeInTheDocument();
  fireEvent(window, new Event("offline"));
  expect(screen.getByText("Для работы Spacy нужно подключение к интернету.")).toBeInTheDocument();
  expect(screen.queryByText("Box workspace")).not.toBeInTheDocument();
});

it("preserves standalone startup without fetching an extra endpoint", async () => {
  vi.stubEnv("VITE_WORKSPACE_SAAS", "false");
  const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
  render(<WorkspaceRuntimeProvider><div>Legacy login</div></WorkspaceRuntimeProvider>);
  expect(screen.getByText("Legacy login")).toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();
});
it("lets a company admin save its name and logo, then disables branding changes in readonly", async () => {
  acceptWorkspaceRuntime(descriptor());
  let current = descriptor();
  const fetchMock = vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith("/runtime/branding") && options?.method === "PUT") current = descriptor({ revision: 2, branding: { ...current.branding, companyName: JSON.parse(String(options.body)).companyName } });
    if (path.endsWith("/runtime/branding/logo") && options?.method === "PUT") current = descriptor({ revision: 3, branding: { ...current.branding, logoUrl: "/api/v1/runtime/logo?v=3" } });
    if (path.endsWith("/runtime/branding/logo") && options?.method === "DELETE") current = descriptor({ revision: 4, branding: { ...current.branding, logoUrl: null } });
    return Response.json(current);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<WorkspaceFluentProvider><OrganizationBrandingSettings token="company-admin-token" isAdmin /></WorkspaceFluentProvider>);
  fireEvent.change(screen.getByRole("textbox", { name: "Название компании" }), { target: { value: "Company renamed" } });
  fireEvent.click(screen.getByRole("button", { name: "Сохранить название" }));
  expect(await screen.findByText("Оформление компании сохранено.")).toBeInTheDocument();
  expect(screen.getByRole("img", { name: "Company renamed" })).toHaveTextContent("Company renamed");
  fireEvent.change(screen.getByLabelText("Файл логотипа компании"), { target: { files: [new File(["logo"], "logo.png", { type: "image/png" })] } });
  await waitFor(() => expect(screen.getByRole("img", { name: "Company renamed" })).toHaveAttribute("src", `${window.location.origin}/api/v1/runtime/logo?v=3`));
  const upload = fetchMock.mock.calls.find(([input, options]) => String(input).endsWith("/runtime/branding/logo") && options?.method === "PUT");
  expect((upload?.[1]?.body as FormData).get("file")).toBeInstanceOf(File);
  fireEvent.click(screen.getByRole("button", { name: "Удалить логотип" }));
  await waitFor(() => expect(screen.getByRole("img", { name: "Company renamed" })).toHaveTextContent("Company renamed"));
  markRuntimeReadOnly();
  await waitFor(() => expect(screen.getByRole("button", { name: "Загрузить логотип" })).toBeDisabled());
  expect(screen.getByRole("textbox", { name: "Название компании" })).toBeDisabled();
});
it("shows a failed company update without replacing the existing brand or claiming success", async () => {
  acceptWorkspaceRuntime(descriptor());
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ detail: "Недостаточно прав для изменения компании." }, { status: 403 })));
  render(<WorkspaceFluentProvider><OrganizationBrandingSettings token="company-admin-token" isAdmin /></WorkspaceFluentProvider>);
  fireEvent.change(screen.getByRole("textbox", { name: "Название компании" }), { target: { value: "Denied name" } });
  fireEvent.click(screen.getByRole("button", { name: "Сохранить название" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Недостаточно прав для изменения компании.");
  expect(screen.getByRole("img", { name: "Company A" })).toBeInTheDocument();
  expect(screen.queryByText("Оформление компании сохранено.")).not.toBeInTheDocument();
});
