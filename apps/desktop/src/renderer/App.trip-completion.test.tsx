import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import type { TripRequest, WorkspaceBootstrap } from "@yuksalish/contracts";
import { App } from "./App";
import { clickWithFocus, loginToWorkspace, mockServer, render, response } from "./app-test-harness";
import "./TripApprovalsView";

it.each([
  {status: 409, message: "На эти даты участники уже направлены в другую поездку: Тестовый сотрудник. Проверьте даты поездок."},
  {status: 409, message: "Номер и серия приказа уже зарегистрированы в этом году"},
  {status: 503, message: "Хранилище приказов недоступно"},
])("shows the server's $status HR completion error inside the trip and preserves fields for an explicit retry", async ({status, message}) => {
  const server = mockServer();
  const original = server.getMockImplementation()!;
  let trip: TripRequest = {
    id: "trip-hr-completion", number: "TR-QA", requesterUserId: "aziza", workflowVersion: 3,
    hrProcessingRequired: true, hasResolution: true, hasSignedBrief: true,
    purpose: "Тестовая поездка", destination: "Тестовый Карши", startDate: "2030-11-17", endDate: "2030-11-18",
    employeeIds: ["aziza"], stage: "hr", stageLabel: "Кадровая служба", status: "running",
    statusLabel: "На согласовании", canEdit: false, allowedActions: ["complete"], actions: [],
    createdAt: "2030-11-01T06:00:00Z", updatedAt: "2030-11-01T06:00:00Z",
  };
  let posts = 0;
  server.mockImplementation(async (input, options) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith(`/trip-requests/${trip.id}/actions`)) {
      posts += 1;
      const payload: unknown = JSON.parse(String(options?.body));
      expect(payload).toMatchObject({action: "complete", orderNumber: "77", orderSeries: "а/ф", orderDate: "2030-11-16"});
      if (posts === 1) return response({detail: message}, status);
      trip = {...trip, stage: "approved", status: "approved", stageLabel: "Утверждено", statusLabel: "Утверждено",
        hasOrderPdf: true, orderNumber: "77", orderSeries: "а/ф", allowedActions: []};
      return response(trip);
    }
    if (url.pathname.endsWith(`/trip-requests/${trip.id}`)) return response(trip);
    if (url.pathname.endsWith("/workspace/bootstrap")) {
      const bootstrap: WorkspaceBootstrap = await (await original(input, options)).json();
      return response({...bootstrap, tripRequests: [trip]});
    }
    return original(input, options);
  });
  render(<App />);
  await loginToWorkspace("aziza", "home");
  clickWithFocus(screen.getByRole("button", {name: "Поездки"}));
  await screen.findByRole("heading", {name: "Согласование поездок"}, {timeout: 5000});
  clickWithFocus(await screen.findByRole("button", {name: /Открыть поездку TR-QA/}, {timeout: 5000}));
  const dialog = await screen.findByRole("dialog", {name: "Тестовый Карши"});
  const form = await within(dialog).findByRole("form", {name: "Кадровое оформление приказа"}, {timeout: 5000});
  const number = within(form).getByLabelText("Номер приказа *");
  clickWithFocus(number);
  await waitFor(() => expect(number).toHaveFocus());
  fireEvent.change(number, {target: {value: "77"}});
  fireEvent.change(within(form).getByLabelText("Дата приказа (необязательно)"), {target: {value: "2030-11-16"}});
  clickWithFocus(within(form).getByRole("button", {name: "Оформлено"}));
  expect(await within(dialog).findByRole("alert")).toHaveTextContent(message);
  expect(within(dialog).queryByText(/Проверьте подключение и актуальные права/)).not.toBeInTheDocument();
  expect(within(form).getByLabelText("Номер приказа *")).toHaveValue("77");
  expect(within(form).getByLabelText("Серия приказа *")).toHaveValue("а/ф");
  expect(within(form).getByLabelText("Дата приказа (необязательно)")).toHaveValue("2030-11-16");
  expect(within(form).getByLabelText("Цель поездки в приказе")).toHaveValue("Тестовая поездка");
  expect(dialog.querySelector('[aria-current="step"]')).toHaveTextContent("Кадровая служба");
  expect(posts).toBe(1);
  clickWithFocus(within(form).getByRole("button", {name: "Оформлено"}));
  await waitFor(() => expect(within(dialog).getByText("Приказ № 77 а/ф")).toBeVisible());
  expect(dialog.querySelector('[aria-current="step"]')).toHaveTextContent("Утверждено");
  expect(screen.queryByText(message)).not.toBeInTheDocument();
  expect(posts).toBe(2);
});
