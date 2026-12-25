import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceSectionHeader } from "./WorkspaceSectionHeader";

afterEach(cleanup);

describe("WorkspaceSectionHeader", () => {
  it("preserves the heading, labelled region and working actions", () => {
    const create = vi.fn();
    const { container } = render(<WorkspaceSectionHeader motif="tasks" className="section-toolbar" aria-labelledby="title">
      <div><h1 id="title">Задачи</h1><p>Карточки, команда, сроки и зависимости</p></div>
      <button type="button" onClick={create}>Новая задача</button>
    </WorkspaceSectionHeader>);
    expect(screen.getByRole("heading", { name: "Задачи", level: 1 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Новая задача" }));
    expect(create).toHaveBeenCalledOnce();
    expect(container.querySelector("header")).toHaveAttribute("aria-labelledby", "title");
    expect(container.querySelector("header")).toHaveAttribute("data-header-motif", "tasks");
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("renders only its own content, without decorative artwork", () => {
    const { container } = render(<WorkspaceSectionHeader motif="calendar"><h1>Календарь</h1></WorkspaceSectionHeader>);
    expect(container.querySelector("svg")).toBeNull();
    expect(container.querySelector("header")?.children).toHaveLength(1);
  });
});
