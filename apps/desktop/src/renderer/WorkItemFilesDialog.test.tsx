import { FluentProvider } from "@fluentui/react-components";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { setInterfaceLocale } from "@yuksalish/i18n";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { downloadBlob } from "./download-blob";
import { workItemFileLink } from "./work-item-file-link";
import { ApiHttpError, downloadWorkItemFile, loadWorkItemFiles, uploadWorkspaceAttachment } from "./workspace-api";
import type * as WorkspaceApi from "./workspace-api";
import { workspaceTheme } from "./workspace-theme";
import { WorkItemFilesDialog } from "./WorkItemFilesDialog";

vi.mock("./download-blob", () => ({ downloadBlob: vi.fn() }));
vi.mock("./workspace-api", async (importOriginal) => ({
  ...await importOriginal<typeof WorkspaceApi>(),
  downloadWorkItemFile: vi.fn(),
  loadWorkItemFiles: vi.fn(),
  uploadWorkspaceAttachment: vi.fn(),
}));

const ownerId = "31080560-608c-4693-acac-09eef36b42f5";
const fileId = "b50f0648-9da2-4b67-b32d-099dbfd36a95";
const file = { id: fileId, name: "Отчёт.txt", contentType: "text/plain", byteSize: 10 };
const upload = "#workspaceFiles=upload&ownerType=project&ownerId=" + ownerId;
const download = "#workspaceFiles=download&ownerType=task&ownerId=" + ownerId + "&fileId=" + fileId;

beforeEach(() => { vi.resetAllMocks(); setInterfaceLocale("ru"); });
afterEach(() => { cleanup(); setInterfaceLocale("uz_latn"); });

it("accepts a single exact target for upload or download", () => {
  expect(workItemFileLink(upload)).toEqual({ owner: "project", id: ownerId });
  expect(workItemFileLink(download)).toEqual({ owner: "task", id: ownerId, fileId });
  expect(workItemFileLink(upload + "&fileId=" + fileId)).toBeUndefined();
  expect(workItemFileLink(download + "&ownerId=" + fileId)).toBeUndefined();
  expect(workItemFileLink(download.replace(fileId, "../files"))).toBeUndefined();
});

it("opens the targeted project and sends the file only after confirmation", async () => {
  vi.mocked(loadWorkItemFiles).mockResolvedValue({
    title: "Проект 2026", canUpload: true, items: [], nextOffset: null,
  });
  const target = { owner: "project", id: ownerId } as const;
  render(<FluentProvider theme={workspaceTheme}>
    <WorkItemFilesDialog target={target} token="session" onClose={vi.fn()} />
  </FluentProvider>);
  const picker = await screen.findByLabelText("Добавить файл");
  expect(screen.getByText("Проект 2026")).toBeVisible();
  const button = screen.getByRole("button", { name: "Прикрепить файл" });
  expect(button).toBeDisabled();
  const selected = new File(["текст"], file.name, { type: file.contentType });
  fireEvent.change(picker, { target: { files: [selected] } });
  expect(uploadWorkspaceAttachment).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(uploadWorkspaceAttachment).toHaveBeenCalledWith(
    "session", "project", ownerId, selected,
  ));
  expect(await screen.findByText("Файл прикреплён.")).toBeVisible();
});

it("downloads the exact file with the Workspace session and handles rejected links", async () => {
  vi.mocked(loadWorkItemFiles).mockResolvedValueOnce({
    title: "Задача 2026", canUpload: true, items: [file], nextOffset: null,
  }).mockRejectedValueOnce(new ApiHttpError(403, "Forbidden"));
  const blob = new Blob(["текст"]);
  vi.mocked(downloadWorkItemFile).mockResolvedValueOnce(blob);
  const target = { owner: "task", id: ownerId, fileId } as const;
  const view = render(<FluentProvider theme={workspaceTheme}>
    <WorkItemFilesDialog target={target} token="session" onClose={vi.fn()} />
  </FluentProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "Скачать " + file.name }));
  expect(screen.queryByRole("button", { name: "Прикрепить файл" })).toBeNull();
  await waitFor(() => expect(downloadBlob).toHaveBeenCalledWith(blob, file.name));
  expect(downloadWorkItemFile).toHaveBeenCalledWith("session", "task", ownerId, fileId);
  view.rerender(<FluentProvider theme={workspaceTheme}>
    <WorkItemFilesDialog target={target} token="different-user-session" onClose={vi.fn()} />
  </FluentProvider>);
  expect(await screen.findByRole("alert")).toHaveTextContent("Этот файл или запись недоступны.");
  expect(screen.queryByRole("button", { name: "Скачать " + file.name })).toBeNull();
});
