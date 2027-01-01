import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FluentProvider } from "@fluentui/react-components";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OnecContract, ProjectOnecSummary } from "@yuksalish/contracts";
import { setInterfaceLocale } from "@yuksalish/i18n";
import { ProjectOnecSection } from "./ProjectOnecSection";
import { workspaceTheme } from "./workspace-theme";
import { assignOnecContract, loadOnecContracts } from "./workspace-api";

vi.mock("./workspace-api", () => ({ loadOnecContracts: vi.fn(), assignOnecContract: vi.fn() }));
const contract: OnecContract = {
  id: "c1", donor: "Donor", contract: "№7 от 01.07.2026", subsidy: false, opening: "0.00",
  received: "1000000.50", spent: "400000.00", remaining: "600000.50", active: true, projectId: null,
};
const other = { ...contract, id: "c2", donor: "Other", contract: "№8" };
const onec: ProjectOnecSummary = {
  sync: { startDate: "2026-01-01", lastSuccessAt: "2027-01-01T09:00:00Z", stale: false },
  canAssign: true, contracts: [{ ...contract, projectId: "p1" }], opening: "0.00", received: "1000000.50",
  paidInWorkspace: "1200000.00", balance: "-199999.50", spentInOnec: "400000.00", balanceInOnec: "600000.50",
};
const onChanged = vi.fn(() => Promise.resolve());
function setup(value = onec) {
  return render(<FluentProvider theme={workspaceTheme}><ProjectOnecSection token="t" projectId="p1"
    onec={value} onChanged={onChanged} /></FluentProvider>);
}
beforeEach(() => { setInterfaceLocale("ru"); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("1C money of a project", () => {
  it("shows the Workspace balance next to the 1C one and the time of the data", () => {
    setup();
    expect(screen.getByText("Остаток: -199 999,50 UZS")).toBeInTheDocument();
    expect(screen.getByText("По учёту 1С списано 400 000,00 UZS, остаток 600 000,50 UZS")).toBeInTheDocument();
    expect(screen.getByText(/Обновлено из 1С:.*14:00/)).toBeInTheDocument();
  });
  it("finds and links a contract, keeping the list after a failure", async () => {
    vi.mocked(loadOnecContracts).mockResolvedValue({ items: [contract, other] });
    vi.mocked(assignOnecContract).mockRejectedValueOnce(new Error("Уже привязан")).mockResolvedValueOnce(contract);
    setup({ ...onec, contracts: [] });
    expect(screen.queryByText(/^Остаток:/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Привязать договор из 1С" }));
    expect(await screen.findByRole("button", { name: "Привязать договор №8" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Поиск договора"), { target: { value: "donor" } });
    expect(screen.queryByRole("button", { name: "Привязать договор №8" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Привязать договор №7/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Уже привязан");
    expect(onChanged).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /^Привязать договор №7/ }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(assignOnecContract).toHaveBeenLastCalledWith("t", "c1", { projectId: "p1", expectedProjectId: null });
  });
  it("hides linking from other viewers and warns about old data", () => {
    setup({ ...onec, canAssign: false, sync: { ...onec.sync, stale: true } });
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/давно не обновлялись/);
  });
});
