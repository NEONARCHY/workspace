import { AnimatePresence } from "framer-motion";
import { readdirSync, readFileSync } from "node:fs";
import { DialogSurface, FluentProvider } from "@fluentui/react-components";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { SurfaceExit } from "./workspace-motion";
import { workspaceTheme } from "./workspace-theme";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const sources = readdirSync("src/renderer").filter(name => name.endsWith(".tsx") && !name.includes(".test."))
  .map(name => ({ name, source: readFileSync(`src/renderer/${name}`, "utf8") }));

it("opens every popup, menu and dialog through the shared motion", () => {
  for (const { name, source } of sources) {
    const fluent = [...source.matchAll(/import \{([^}]*)\} from "@fluentui\/react-components"/g)].map(match => match[1]).join(",");
    const names = fluent.split(",").map(item => item.trim());
    if (name !== "WorkspaceDialog.tsx") expect(names, name).not.toContain("Dialog");
    expect(names, name).not.toContain("Popover");
    expect(names, name).not.toContain("Menu");
  }
});

it("moves only opacity, translate and the curtain mask", () => {
  const motion = readFileSync("src/renderer/workspace-motion.tsx", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  expect(motion).not.toMatch(/\b(scale|height|width|filter|boxShadow|transform)\b/);
  const css = readFileSync("src/renderer/context-motion.css", "utf8");
  expect(css.match(/@keyframes ws-(surface|scrim)-enter[\s\S]*?\n?\}\s*\}/g)).toHaveLength(2);
});

it("lets a dialog its parent dropped leave the page, even when it was already closed", async () => {
  const view = (shown: boolean, open: boolean) => <FluentProvider theme={workspaceTheme}><AnimatePresence>
    {shown ? <section key="owner"><WorkspaceDialog open={open}><DialogSurface aria-label="Окно">Текст</DialogSurface></WorkspaceDialog></section> : null}
  </AnimatePresence></FluentProvider>;
  const page = render(view(true, true));
  expect(screen.getByRole("dialog", { name: "Окно" })).toBeInTheDocument();
  page.rerender(view(false, true));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(document.querySelector("section")).toBeNull());
  page.rerender(view(true, false));
  expect(document.querySelector("section")).not.toBeNull();
  page.rerender(view(false, false));
  await waitFor(() => expect(document.querySelector("section")).toBeNull());
});

it("removes a hand-made panel at once when motion is off", async () => {
  const view = (shown: boolean) => <AnimatePresence>{shown ? <div data-testid="scrim"><SurfaceExit /></div> : null}</AnimatePresence>;
  const page = render(view(true));
  page.rerender(view(false));
  await waitFor(() => expect(screen.queryByTestId("scrim")).toBeNull());
});

it("keeps a hand-made panel until its exit ends and revives it when reopened", async () => {
  const running: { onfinish: (() => void) | null; cancel: () => void }[] = [];
  const animate = vi.fn(() => { const item = { onfinish: null, cancel: vi.fn() }; running.push(item); return item; });
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate });
  try {
    const view = (shown: boolean) => <AnimatePresence>{shown ? <div data-testid="scrim"><aside className="panel" /><SurfaceExit panel=".panel" /></div> : null}</AnimatePresence>;
    const page = render(view(true));
    page.rerender(view(false));
    expect(screen.getByTestId("scrim").inert).toBe(true);
    page.rerender(view(true));
    expect(screen.getByTestId("scrim").inert).toBe(false);
    expect(running[0]!.cancel).toHaveBeenCalled();
    page.rerender(view(false));
    running.at(-2)!.onfinish?.();
    await waitFor(() => expect(screen.queryByTestId("scrim")).toBeNull());
  } finally { Reflect.deleteProperty(HTMLElement.prototype, "animate"); }
});
