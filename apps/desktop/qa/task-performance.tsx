import { Profiler } from "react";
import { createRoot } from "react-dom/client";
import { FluentProvider } from "@fluentui/react-components";
import type { WorkspacePerson } from "@yuksalish/contracts";
import { WorkspaceSectionContent } from "../src/renderer/WorkspaceSectionContent";
import { chairmanScenarioTask, chairmanScenarioProps, taskChairman } from "../src/renderer/test-fixtures/task-chairman-scenarios";
import { useQaTheme } from "./color-theme";

declare global {
  interface Window {
    taskPerformanceRenders: number[];
  }
}

async function run() {
  const params = new URLSearchParams(location.search);
  const fixture = params.get("fixture") ?? "";
  if (!/^task-performance-run-[a-z0-9]+$/i.test(fixture)) throw new Error("Missing generated QA fixture");
  await import(/* @vite-ignore */ `./${fixture}/styles.ts`);
  const { TasksView } = params.has("baseline")
    ? await import(/* @vite-ignore */ `./${fixture}/TasksView.tsx`)
    : await import("../src/renderer/TasksView");
  document.documentElement.classList.add("web-platform");
  const size = Number(params.get("size") ?? 750);
  const people: WorkspacePerson[] = [taskChairman, ...Array.from({ length: 300 }, (_, index): WorkspacePerson => ({
    id: `qa-person-${index}`, name: `Тестовый Сотрудник ${index}`, initials: "ТС", role: "employee",
    color: "#0091A8", avatarVersion: params.has("initials") ? undefined : "1",
  }))];
  const tasks = Array.from({ length: size }, (_, index) => {
    const day = String(1 + (index * 17) % 28).padStart(2, "0");
    return chairmanScenarioTask({
      id: `qa-task-${index}`, title: `Проверка материалов · задача ${index}`, project: "Тестовый проект",
      status: index % 5 === 0 ? "in_progress" : "new",
      dueAt: `2099-12-${day}T12:00:00Z`, dueLabel: `${day}.12.2099`,
      assigneeId: people[1 + index % 5]!.id, authorId: people[1 + (index + 1) % 5]!.id,
      participants: Array.from({ length: 4 }, (_, position) => ({
        userId: people[1 + (index + position + 1) % 5]!.id,
        role: position % 2 === 0 ? "co_assignee" : "observer",
      })),
    });
  });
  function Bench() {
    const theme = useQaTheme();
    return <FluentProvider theme={theme} className="app-provider">
      <div className="app-shell browser-compact"><div className="app-stage">
        <WorkspaceSectionContent authorityKey="qa-task-performance" section="tasks">
          <Profiler id="tasks" onRender={(_id, _phase, duration) => window.taskPerformanceRenders.push(duration)}>
            <TasksView {...chairmanScenarioProps(tasks[0]!)} token="qa-token" focusTaskId={undefined} tasks={tasks} people={people} />
          </Profiler>
        </WorkspaceSectionContent>
      </div></div>
    </FluentProvider>;
  }
  window.taskPerformanceRenders = [];
  createRoot(document.getElementById("root")!).render(<Bench />);
}

void run();
