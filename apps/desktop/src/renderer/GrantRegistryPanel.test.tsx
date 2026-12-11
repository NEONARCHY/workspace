import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import type { GrantDetail } from "@yuksalish/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import { GrantRegistryPanel } from "./GrantRegistryPanel";

const detail: GrantDetail = {id: "grant", title: "Грант", description: "", revision: 4, allowedActions: ["update_registry"], registry: {
  stage: "submitted", donor: "Фонд", country: "", budgetAmount: "1234.56", budgetCurrency: "USD", submissionDueAt: null,
}, authorUserId: null, initiatorUserId: "one", workflowVersion: 2, launchApprovedAt: null,
launchApprovedByUserId: null, assigneeId: "one", coAssigneeIds: [], leaderUserId: "two", chairUserId: "three",
dueAt: "2099-12-01T09:00:00Z", status: "completed", checklist: [], resultText: "", chatId: "chat",
createdAt: "", updatedAt: "", attachments: [], events: []};
afterEach(cleanup);
function show(onPerform = vi.fn().mockResolvedValue({...detail, revision: 5})) {
  function Harness() {
    const [current, setCurrent] = useState(detail);
    return <FluentProvider theme={webLightTheme}><GrantRegistryPanel detail={current} busy={false} onPerform={async fields => {
      const saved: GrantDetail = await onPerform(fields); setCurrent(saved); return saved;
    }} /></FluentProvider>;
  }
  const view = render(<Harness />);
  fireEvent.click(screen.getByRole("button", {name: "Изменить данные реестра"}));
  return {...view, onPerform};
}
it("saves exact financial input only after explicit confirmation", async () => {
  const {onPerform} = show();
  fireEvent.change(screen.getByRole("textbox", {name: "Общий бюджет проекта"}), {target: {value: "999999999999999,99"}});
  fireEvent.change(screen.getByRole("textbox", {name: "Основание изменения реестра"}), {target: {value: "Уточнён бюджет по письму донора"}});
  expect(onPerform).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", {name: "Сохранить данные реестра"}));
  await waitFor(() => expect(onPerform).toHaveBeenCalledWith(expect.objectContaining({expectedRevision: 4, budgetAmount: "999999999999999.99"})));
});
it("retains input after a failed write and requires a read before retry", async () => {
  const onPerform = vi.fn().mockRejectedValueOnce(new Error("Конфликт версии")).mockResolvedValue({...detail, revision: 5});
  show(onPerform);
  fireEvent.change(screen.getByRole("textbox", {name: "Донор"}), {target: {value: "Новый фонд"}});
  fireEvent.change(screen.getByRole("textbox", {name: "Основание изменения реестра"}), {target: {value: "Письмо донора"}});
  fireEvent.click(screen.getByRole("button", {name: "Сохранить данные реестра"}));
  await screen.findByText("Конфликт версии");
  expect(screen.getByRole("textbox", {name: "Донор"})).toHaveValue("Новый фонд");
  expect(screen.getByRole("button", {name: "Сохранить данные реестра"})).toBeDisabled();
  fireEvent.click(screen.getByRole("button", {name: "Сверить состояние"}));
  await waitFor(() => expect(screen.getByRole("button", {name: "Сохранить данные реестра"})).toBeEnabled());
  fireEvent.click(screen.getByRole("button", {name: "Сохранить данные реестра"}));
  await waitFor(() => expect(onPerform).toHaveBeenLastCalledWith(expect.objectContaining({expectedRevision: 5, donor: "Новый фонд"})));
});
it("does not offer editing to a read-only participant", () => {
  render(<FluentProvider theme={webLightTheme}><GrantRegistryPanel detail={{...detail, allowedActions: []}} busy={false} onPerform={vi.fn()} /></FluentProvider>);
  expect(screen.queryByRole("button", {name: "Изменить данные реестра"})).not.toBeInTheDocument();
});
