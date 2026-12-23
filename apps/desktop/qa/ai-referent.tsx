// Development-only fixture. The smoke runner intercepts every API request.
import { createRoot } from "react-dom/client";
import { setInterfaceLocale } from "@yuksalish/i18n";
import { Combobox, Dropdown, FluentProvider, Input, Option, Select, Textarea } from "@fluentui/react-components";
import { AIReferentView } from "../src/renderer/AIReferentView";
import { applyColorTheme } from "../src/renderer/color-theme";
import { useTabFocusMode } from "../src/renderer/useTabFocusMode";
import { WorkspaceDateTimePicker } from "../src/renderer/WorkspaceDateTimePicker";
import { Input as WorkspaceInput } from "../src/renderer/WorkspaceInput";
import { WorkspacePeopleProvider, WorkspaceSelect } from "../src/renderer/WorkspaceSelect";
import { workspaceDarkTheme, workspaceTheme } from "../src/renderer/workspace-theme";
import { loadRendererStyles } from "./load-renderer-styles";

const people = [{ id: "reviewer", name: "Ражабов Умид Мажидович", username: "umid", initials: "РУ", role: "manager", color: "teal" }];
const params = new URLSearchParams(location.search);
const theme = params.has("dark") ? "dark" : "light";

function FieldSamples() {
  return <main data-surface-case="panel" className="workspace-view" style={{
    display: "grid", width: "min(calc(100% - 24px), 640px)", gap: 8,
    margin: "12px auto", padding: 12, background: "var(--ws-surface)",
  }}>
    <button type="button">Начало проверки</button>
    <Input data-surface-case="input" aria-label="Fluent Input" />
    <Textarea data-surface-case="textarea" aria-label="Fluent Textarea" />
    <Select data-surface-case="select" aria-label="Fluent Select"><option>Первый</option></Select>
    <Combobox data-surface-case="combobox" aria-label="Fluent Combobox"><Option>Первый</Option></Combobox>
    <Dropdown data-surface-case="dropdown" aria-label="Fluent Dropdown"><Option>Первый</Option></Dropdown>
    <WorkspaceSelect data-surface-case="workspace-select" aria-label="Workspace Select" value="first">
      <option value="first">Первый</option>
    </WorkspaceSelect>
    <WorkspaceSelect data-surface-case="priority" aria-label="Приоритет" variant="priority" value="urgent">
      <option value="urgent">Срочно</option>
    </WorkspaceSelect>
    <WorkspaceDateTimePicker mode="date" ariaLabel="Дата проверки" value="2026-12-01" onChange={() => {}} />
    <input data-surface-case="native-input" aria-label="Native input" type="email" />
    <textarea data-surface-case="native-textarea" aria-label="Native textarea" />
    <select data-surface-case="native-select" aria-label="Native select"><option>Первый</option></select>
    <Input data-surface-case="invalid" aria-label="Неверный ввод" aria-invalid />
    <input data-surface-case="native-invalid" aria-label="Неверный email" aria-invalid="true" type="email" />
    <Input data-surface-case="disabled" aria-label="Отключённый ввод" disabled />
    <WorkspaceInput expandable className="qa-topbar-search" aria-label="Поиск" />
    <div className="messenger-view">
      <div className="composer"><div className="composer-input">
        <Input data-surface-case="messenger" aria-label="Сообщение" />
      </div></div>
    </div>
    <div className="assistant-panel" style={{ position: "relative", inset: "auto", width: "auto", height: "auto" }}>
      <div className="assistant-composer">
        <textarea className="assistant-editor" aria-label="Сообщение ассистенту" />
      </div>
    </div>
  </main>;
}

function Fixture() {
  useTabFocusMode();
  return <FluentProvider className="app-provider" theme={theme === "dark" ? workspaceDarkTheme : workspaceTheme}>
    <WorkspacePeopleProvider people={people}>
      {params.has("controls") ? <FieldSamples /> : <AIReferentView token="qa-no-real-token" people={people} canCreate
        focusRequestId={params.has("detail") ? "letter-qa" : undefined} />}
    </WorkspacePeopleProvider>
  </FluentProvider>;
}

// The browser smoke tests use Russian names to identify controls.
setInterfaceLocale("ru");
applyColorTheme(theme);
void loadRendererStyles().then(() => createRoot(document.getElementById("root")!).render(<Fixture />));
