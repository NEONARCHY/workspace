// Synthetic QA: scripts/project-overview-smoke.cjs intercepts every API request.
import { createRoot } from "react-dom/client";
import { FluentProvider } from "@fluentui/react-components";
import { ProjectHubView } from "../../src/renderer/ProjectHubView";
import { workspaceTheme, workspaceDarkTheme } from "../../src/renderer/workspace-theme";
import { portfolioPeople } from "../../src/renderer/test-fixtures/project-portfolio";
import { installProjectHubUnslopFixture } from "../../src/renderer/test-fixtures/project-hub-unslop";
import { loadRendererStyles } from "../load-renderer-styles";

await loadRendererStyles();
// This sheet is the complete height-only delta from 65d938a2. Disabling it
// reproduces that version without changing sources or any other styling.
if (new URLSearchParams(location.search).get("heightPhase") === "before") {
  const boardLayout = document.querySelector<HTMLStyleElement>('style[data-vite-dev-id$="/project-hub-board-layout.css"]');
  if (!boardLayout) throw new Error("QA board layout stylesheet missing");
  boardLayout.disabled = true;
}
if (new URLSearchParams(location.search).get("fixture") === "unslop") {
  installProjectHubUnslopFixture();
}
const dark = new URLSearchParams(location.search).get("theme") === "dark";
const HubView = new URLSearchParams(location.search).get("phase") === "before"
  ? (await import(/* @vite-ignore */ "./baseline/ProjectHubView.tsx")).ProjectHubView as typeof ProjectHubView
  : ProjectHubView;
document.documentElement.dataset.colorTheme = dark ? "dark" : "light";
const root = document.getElementById("root");
if (!root) throw new Error("QA root missing");
// Equal captures wait for actual paint, not only React's DOM commit.
const captureStyle = document.createElement("style");
captureStyle.textContent = "*,*::before,*::after{animation-duration:.001ms!important;transition:none!important;scroll-behavior:auto!important}";
document.head.append(captureStyle);
let paintFrame = 0;
const checkpoint = () => {
  root.dataset.qaPaintReady = "false";
  cancelAnimationFrame(paintFrame);
  paintFrame = requestAnimationFrame(() => {
    paintFrame = requestAnimationFrame(() => { root.dataset.qaPaintReady = "true"; });
  });
};
new MutationObserver(checkpoint).observe(root, {childList: true, characterData: true, subtree: true});
await document.fonts.ready;
createRoot(root).render(<FluentProvider theme={dark ? workspaceDarkTheme : workspaceTheme} className="app-provider"
  style={{height: "100dvh", padding: 20, boxSizing: "border-box", overflow: "hidden"}}>
  <main style={{height: "100%", minWidth: 0}}><HubView mode="projects" token="synthetic-project-portfolio" currentUserId="portfolio-person-0"
    people={portfolioPeople} departments={[]} canCreateProject canCreateRequest={false} canViewFunding={false} /></main>
</FluentProvider>);
