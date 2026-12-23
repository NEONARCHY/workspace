import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";
import { WorkspaceRuntimeProvider } from "./workspace-runtime-provider";
import "./workspace-runtime.css";
import { warmReactionArtwork } from "./reaction-artwork-preload";
import { ScrollbarEdges } from "./ScrollbarEdges";
import { DialogResizeMotion } from "./DialogResizeMotion";
import { InterfaceLocalization } from "./InterfaceLocalization";
import { RecoveryBoundary, reportDiagnostic } from "./RecoveryBoundary";
import "./styles.css";
import "./responsive.css";
import "./context-colors.css";
import "./personal-organization.css";
import "./design-system.css";
import "./record-composer.css";
import "./motion.css";
import "./record-lists.css";
import "./members.css";
import "./employee-recognition.css";
import "./hr.css";
import "./ai-referent.css";
import "./zoom.css";
import "./message-layout.css";
import "./forwarding.css";
import "./team-dashboard.css";
import "./workday-presence.css";
import "./spatial-workspace.css";
import "./workspace-2-payments.css";
import "./workspace-2-workflow.css";
import "./workspace-2-projects-trips.css";
import "./trip-documents.css";
import "./trip-map.css";
import "./workspace-2-tasks.css";
import "./task-plans.css";
import "./workspace-2-interactions.css";
import "./ai-navigation.css";
import "./workspace-2-auth.css";
import "./workspace-2-messenger.css";
import "./workspace-2-notifications.css";
import "./support-dialog.css";
import "./calendar-event-composer.css";
import "./desktop-updates.css";
import "./window-titlebar.css";
import "./web-platform.css";
import "./workspace-2-focus.css";
import "./project-hub.css";
import "./ai-referent-workspace.css";
import "./workspace-inputs.css";
import "./yuksalish-assistant.css";
import "./ai-hisobot.css";
import "./telegram-access.css";
import "./employee-scope.css";
import "./sliding-segmented.css";
import "./scrollbars.css";
import "./accent-surfaces.css";
import "./list-row-hover.css";
import "./workspace-calendar.css";
import "./confirm-action-dialog.css";
import "./context-motion.css";
import "./presence-summary-dialog.css";
import "./assistant-chat.css";
import "./account-settings.css";
import "./claude-connection-guide.css";
import "./profile-header.css";
import "./project-workspace.css";
import "./sidebar-visibility.css";
import "./navigation-sliding.css";
import "./section-headers.css";
import "./sidebar-theme.css";
import "./page-canvas.css";
import "./browser-responsive.css";
import "./browser-secondary.css";
import "./dark-theme.css";
import "./satin-surfaces.css";
import "./workspace-search.css";
import "./workspace-popups.css";
import "./chat-delete-dialog.css";
import "./workspace-field-borders.css";
import "./task-composer-sections.css";
import "./messenger-outgoing.css";
import "./messenger-voice.css";
import "./workspace-select-motion.css";
import "./workspace-modal-backdrops.css";
import "./notification-bell.css";
import "./topbar-insights.css";
import "./mobile-density.css";
import "./page-scroll-layout.css";
import "./workspace-queue.css";
import "./registry-workspace.css";
import "./workspace-topbar.css";
import "./workday-actions.css";
import "./workspace-surfaces.css";
import { initializeColorTheme } from "./color-theme";
import { observePopupInputMode } from "./popup-input-mode";
import { observeFieldCaptionActivation } from "./field-caption-activation";
import { workspacePlatform } from "./platform-adapter";
import "./floating-messenger.css";
import "./communications-workspace.css";
import "./sidebar-workspace.css";
import "./calendar-refinement.css";
import "./mobile-queues.css";
import "./personal-workspace.css";
import "./workspace-segmented.css";
import "./workspace-tab-focus.css";
import { observeBrowserViewport } from "./browser-layout";

if (workspacePlatform.kind === "web") {
  document.documentElement.classList.add("web-platform");
  const stopViewport = observeBrowserViewport();
  import.meta.hot?.dispose(stopViewport);
  // Download public emoji once during idle time; never start invisible animation decoders.
  if (typeof window.requestIdleCallback === "function") {
    const idle = window.requestIdleCallback(() => { void warmReactionArtwork(); }, { timeout: 4000 });
    import.meta.hot?.dispose(() => window.cancelIdleCallback(idle));
  } else {
    const timer = window.setTimeout(() => { void warmReactionArtwork(); }, 1500);
    import.meta.hot?.dispose(() => window.clearTimeout(timer));
  }
}

if (workspacePlatform.kind === "electron" && navigator.userAgent.includes("Windows")) {
  document.documentElement.classList.add("desktop-window-chrome");
}

window.addEventListener("error", (event) => reportDiagnostic("window-error", event.error));
initializeColorTheme();
const stopPopupInputMode = observePopupInputMode();
import.meta.hot?.dispose(stopPopupInputMode);
const stopFieldCaptionActivation = observeFieldCaptionActivation();
import.meta.hot?.dispose(stopFieldCaptionActivation);
window.addEventListener("unhandledrejection", (event) => reportDiagnostic("unhandled-rejection", event.reason));

const root = document.getElementById("root");
if (root === null) {
  throw new Error("Root element is missing");
}

createRoot(root).render(
  <StrictMode>
    <InterfaceLocalization />
    <RecoveryBoundary><ScrollbarEdges /><DialogResizeMotion /><WorkspaceRuntimeProvider><App /></WorkspaceRuntimeProvider></RecoveryBoundary>
  </StrictMode>,
);
