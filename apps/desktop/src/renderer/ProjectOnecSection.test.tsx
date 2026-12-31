import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FluentProvider } from "@fluentui/react-components";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OnecReceipt, ProjectOnecSummary } from "@yuksalish/contracts";
import { ProjectOnecSection } from "./ProjectOnecSection";
import { workspaceTheme } from "./workspace-theme";
import { assignOnecReceipt, loadOnecReceipts } from "./workspace-api";

vi.mock("./workspace-api", () => ({ loadOnecReceipts: vi.fn(), assignOnecReceipt: vi.fn() }));
const receipt: OnecReceipt = {
  id: "r1", number: "0001", receivedOn: "2026-12-30", amount: "1500000.50", currency: "UZS",
  counterparty: "Donor", contractTitle: "Grant 7", hasContract: true, purpose: "Grant payment",
  projectId: null, assignedByContract: false,
};
const onec: ProjectOnecSummary = {
  sync: { startDate: "2026-12-01", lastSuccessAt: "2026-12-31T09:00:00Z", lastErrorCode: null },
  canAssign: true, receipts: [], receiptCount: 0,
  receivedByCurrency: [{ currency: "UZS", amount: "100.00" }],
  balanceByCurrency: [{ currency: "UZS", amount: "-20.00" }],
};
const onChanged = vi.fn(() => Promise.resolve());
function setup(value = onec) {
  return render(<FluentProvider theme={workspaceTheme}><ProjectOnecSection token="t" projectId="p1"
    onec={value} onChanged={onChanged} /></FluentProvider>);
}
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("1C money of a project", () => {
  it("shows received money, a negative balance and the time of the data", () => {
    setup();
    expect(screen.getByText("-20,00 UZS")).toBeInTheDocument();
    expect(screen.getByText(/100,00 UZS/)).toBeInTheDocument();
    expect(screen.getByText(/Обновлено из 1С:.*14:00/)).toBeInTheDocument();
  });
  it("adds a receipt and remembers its contract, keeping the list after a failure", async () => {
    vi.mocked(loadOnecReceipts).mockResolvedValue({ items: [receipt], total: 1 });
    vi.mocked(assignOnecReceipt).mockRejectedValueOnce(new Error("Уже распределено")).mockResolvedValueOnce(receipt);
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Добавить поступление из 1С" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /по тому же договору/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Добавить: № 0001" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Уже распределено");
    expect(onChanged).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Добавить: № 0001" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(assignOnecReceipt).toHaveBeenLastCalledWith("t", "r1", {
      projectId: "p1", expectedProjectId: null, rememberContract: true,
    });
  });
  it("hides assignment from other viewers and says when 1C is unreachable", () => {
    setup({ ...onec, canAssign: false, sync: { ...onec.sync, lastErrorCode: "connection" } });
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/Нет связи с 1С. Показаны данные на/);
  });
});
