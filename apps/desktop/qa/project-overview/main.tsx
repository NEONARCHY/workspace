// Synthetic QA: scripts/project-overview-smoke.cjs intercepts every API request.
import { createRoot } from "react-dom/client";
import { FluentProvider } from "@fluentui/react-components";
import { ProjectHubView } from "../../src/renderer/ProjectHubView";
import { workspaceTheme, workspaceDarkTheme } from "../../src/renderer/workspace-theme";
import { portfolioPeople } from "../../src/renderer/test-fixtures/project-portfolio";
import { loadRendererStyles } from "../load-renderer-styles";

await loadRendererStyles();
const dark = new URLSearchParams(location.search).get("theme") === "dark";
document.documentElement.dataset.colorTheme = dark ? "dark" : "light";
const root = document.getElementById("root");
if (!root) throw new Error("QA root missing");
createRoot(root).render(<FluentProvider theme={dark ? workspaceDarkTheme : workspaceTheme} className="app-provider"
  style={{height: "100dvh", padding: 20, boxSizing: "border-box", overflow: "hidden"}}>
  <main style={{height: "100%", minWidth: 0}}><ProjectHubView mode="projects" token="synthetic-project-portfolio" currentUserId="portfolio-person-0"
    people={portfolioPeople} departments={[]} canCreateProject canCreateRequest={false} canViewFunding={false} /></main>
</FluentProvider>);
