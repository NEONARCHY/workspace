import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CompanyLogo } from "./CompanyLogo";
import { LoginView } from "./LoginView";
import { acceptWorkspaceRuntime, clearWorkspaceRuntime } from "./workspace-runtime";

afterEach(() => { cleanup(); clearWorkspaceRuntime(); vi.unstubAllEnvs(); });
describe("Company branding", () => {
  it("uses the supplied original on both surfaces with preserved proportions", () => {
    const { rerender } = render(<CompanyLogo tone="white" className="auth-brand" />);
    const logo = screen.getByRole("img", { name: "Yuksalish" });
    expect(logo).toHaveAttribute("src", expect.stringContaining("yuksalish-logo.png"));
    expect(logo).toHaveAttribute("width", "1907");
    expect(logo).toHaveAttribute("height", "825");
    expect(logo).toHaveAttribute("draggable", "false");
    expect(logo).toHaveAttribute("data-logo-tone", "white");
    const source = logo.getAttribute("src");
    rerender(<CompanyLogo tone="color" />);
    expect(logo).toHaveAttribute("src", source);
    expect(logo).toHaveAttribute("data-logo-tone", "color");
  });

  it("reserves customer branding before and after the SaaS runtime resolves", () => {
    vi.stubEnv("VITE_WORKSPACE_SAAS", "true");
    render(<CompanyLogo tone="white" />);
    expect(screen.queryByRole("img", { name: "Yuksalish" })).not.toBeInTheDocument();
    act(() => acceptWorkspaceRuntime({
      deploymentMode: "saas", tenant: { id: "client", slug: "client", origin: "https://client.example.invalid" },
      branding: { companyName: "Client Company", productName: "Workspace", logoUrl: "/api/v1/runtime/logo" },
      serverNow: new Date().toISOString(), subscriptionExpiresAt: null, readOnly: false,
      entitledModules: ["home"], revision: 1,
    }));
    const logo = screen.getByRole("img", { name: "Client Company" });
    expect(logo).toHaveAttribute("src", "https://client.example.invalid/api/v1/runtime/logo");
    expect(logo).not.toHaveAttribute("data-logo-tone");
  });
  it("removes only the requested paragraph in every login mode and keeps the logo", () => {
    const onLogin = vi.fn();
    render(<LoginView busy={false} onLogin={onLogin} onAcceptInvitation={vi.fn()} onCompletePasswordReset={vi.fn()} />);
    for (const mode of ["Активация приглашения", "Сброс доступа", "Вход"]) {
      fireEvent.click(screen.getByRole("button", { name: mode }));
      expect(screen.queryByText(/Сообщения, задачи и согласования доступны только после входа/)).not.toBeInTheDocument();
      expect(screen.queryByText(/получает отдельную отзываемую сессию/)).not.toBeInTheDocument();
      const logo = screen.getByRole("img", { name: "Yuksalish" });
      expect(logo).toHaveClass("auth-brand");
      expect(logo).toHaveAttribute("data-logo-tone", "auto");
    }
    fireEvent.change(screen.getByLabelText(/^Логин/), { target: { value: "test-user" } });
    fireEvent.change(screen.getByLabelText(/^Пароль/), { target: { value: "test-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Войти" }));
    expect(onLogin).toHaveBeenCalledWith("test-user", "test-password", undefined);
  });

  it("lets the employee reveal a password before the first sign-in", () => {
    render(<LoginView busy={false} onLogin={vi.fn()} onAcceptInvitation={vi.fn()} onCompletePasswordReset={vi.fn()} />);
    const password = screen.getByLabelText(/^Пароль/) as HTMLInputElement;
    expect(password).toHaveAttribute("type", "password");

    fireEvent.click(screen.getByRole("button", { name: "Показать пароль" }));
    expect(password).toHaveAttribute("type", "text");

    fireEvent.click(screen.getByRole("button", { name: "Скрыть пароль" }));
    expect(password).toHaveAttribute("type", "password");
  });

  it("keeps one accessible form title and removes the team slogan in every sign-in mode", () => {
    render(<LoginView busy={false} onLogin={vi.fn()} onAcceptInvitation={vi.fn()} onCompletePasswordReset={vi.fn()} />);
    for (const [mode, title] of [
      ["Вход", "Добро пожаловать"],
      ["Активация приглашения", "Создание учётной записи"],
      ["Сброс доступа", "Новый пароль"],
    ]) {
      fireEvent.click(screen.getByRole("button", { name: mode }));
      expect(screen.queryByText("Рабочее пространство команды")).not.toBeInTheDocument();
      expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
      expect(screen.getByRole("heading", { name: title, level: 1 })).toHaveAttribute("id", "auth-form-heading");
      expect(screen.getByRole("form", { name: title })).toBeInTheDocument();
      expect(screen.getByRole("img", { name: "Yuksalish" })).toHaveClass("auth-brand");
    }
  });

  it("shows the real pending state while sign-in is being checked", () => {
    render(<LoginView busy onLogin={vi.fn()} onAcceptInvitation={vi.fn()} onCompletePasswordReset={vi.fn()} />);

    const submit = screen.getByRole("button", { name: "Проверяем…" });
    expect(submit).toBeDisabled();
    expect(submit).toHaveAttribute("aria-busy", "true");
    expect(submit).toHaveClass("auth-submit", "is-pending");
  });
});
