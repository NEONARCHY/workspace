import { beforeEach, describe, expect, it, vi } from "vitest";
import { ipcMain, shell, type IpcMainInvokeEvent } from "electron";
import { registerLinkNavigation } from "./link-navigation";
import { validatedWebLink } from "../shared/web-link";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() }, shell: { openExternal: vi.fn() } }));
function event({ trusted = true, focused = true, child = false } = {}): IpcMainInvokeEvent {
  const frame = {};
  return { senderFrame: child ? {} : frame, sender: {
    mainFrame: frame, isFocused: () => focused,
    getURL: () => trusted ? "file:///workspace/index.html" : "https://untrusted.test",
  } } as unknown as IpcMainInvokeEvent;
}
beforeEach(() => vi.resetAllMocks());
describe("message external navigation capability", () => {
  it("opens HTTP(S) documents only from the focused trusted main frame", async () => {
    registerLinkNavigation(url => url === "file:///workspace/index.html");
    const handler = vi.mocked(ipcMain.handle).mock.calls[0]![1];
    const url = "https://docs.google.com/document/d/sample/edit?usp=sharing";
    expect(vi.mocked(ipcMain.handle).mock.calls[0]![0]).toBe("links:open");
    expect(await handler(event(), url)).toBe(true);
    expect(shell.openExternal).toHaveBeenCalledWith(url);
  });
  it.each([{ trusted: false }, { focused: false }, { child: true }])("rejects an untrusted sender %s", async options => {
    registerLinkNavigation(url => url === "file:///workspace/index.html");
    const handler = vi.mocked(ipcMain.handle).mock.calls[0]![1];
    expect(await handler(event(options), "https://example.org")).toBe(false);
    expect(shell.openExternal).not.toHaveBeenCalled();
  });
  it.each(["file:///C:/Windows/System32/calc.exe", "javascript:alert(1)", "data:text/html,hello",
    "mailto:a@example.org", "ms-settings:display", "\\\\server\\share", "https://user:password@example.org",
    "https://example.org\n", "https://example.org/a b", "https://example.org\u007f", "", {}, null,
    "https://example.org/" + "a".repeat(8192),
  ])("never sends unsafe links to the operating system: %s", async candidate => {
    registerLinkNavigation(() => true);
    const handler = vi.mocked(ipcMain.handle).mock.calls[0]![1];
    expect(validatedWebLink(candidate)).toBeUndefined();
    expect(await handler(event(), candidate)).toBe(false);
    expect(shell.openExternal).not.toHaveBeenCalled();
  });
  it("reports operating-system failures without navigating the application", async () => {
    registerLinkNavigation(() => true);
    vi.mocked(shell.openExternal).mockRejectedValue(new Error("Browser unavailable"));
    expect(await vi.mocked(ipcMain.handle).mock.calls[0]![1](event(), "https://example.org")).toBe(false);
  });
});
