import { ipcMain, shell } from "electron";
import { validatedWebLink } from "../shared/web-link";

export function registerLinkNavigation(isTrusted: (url: string) => boolean) {
  ipcMain.handle("links:open", async (event, candidate: unknown): Promise<boolean> => {
    if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame
      || !event.sender.isFocused() || !isTrusted(event.sender.getURL())) return false;
    const url = validatedWebLink(candidate);
    if (!url) return false;
    try { await shell.openExternal(url); return true; }
    catch { return false; }
  });
}
