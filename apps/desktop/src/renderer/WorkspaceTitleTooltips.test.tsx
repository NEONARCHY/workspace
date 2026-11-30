// @vitest-environment jsdom
import type { ReactNode } from "react";
import { FluentProvider, Tooltip, webLightTheme } from "@fluentui/react-components";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceTitleTooltips } from "./WorkspaceTitleTooltips";

const overlay = () => document.querySelector(".workspace-title-tooltip");

function mount(children: ReactNode) {
  return <FluentProvider theme={webLightTheme}><WorkspaceTitleTooltips />{children}</FluentProvider>;
}

function pointer(type: string, target: Element, relatedTarget?: Element, pointerType = "mouse") {
  const event = new MouseEvent(type, { bubbles: true, relatedTarget });
  fireEvent(target, Object.assign(event, { pointerType }));
}

async function wait(milliseconds = 250) {
  await act(async () => { vi.advanceTimersByTime(milliseconds); });
}

describe("WorkspaceTitleTooltips", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("shows the nearest title after the delay and keeps it through child and overlay transitions", async () => {
    render(mount(
      <div title="Parent">
        <span title="  First  "><i data-testid="first-icon" /><i data-testid="second-icon" /></span>
        <span title="" data-testid="inheritance-stop">Blank</span>
        <span title="Second" data-testid="second">Sibling</span>
      </div>,
    ));
    const firstIcon = screen.getByTestId("first-icon");
    const first = firstIcon.parentElement!;
    const secondIcon = screen.getByTestId("second-icon");
    const second = screen.getByTestId("second");
    const stop = screen.getByTestId("inheritance-stop");

    pointer("pointerover", stop);
    await wait();
    expect(overlay()).toBeNull();
    pointer("pointerover", firstIcon, stop);
    expect(first).toHaveAttribute("title", "");
    await wait(249);
    expect(overlay()).toBeNull();
    await wait(1);
    expect(overlay()).toHaveTextContent("First");

    pointer("pointerout", firstIcon, secondIcon);
    pointer("pointerover", secondIcon, firstIcon);
    await wait();
    expect(overlay()).toHaveTextContent("First");
    const content = overlay()!;
    pointer("pointerout", secondIcon, content);
    pointer("pointerover", content, secondIcon);
    await wait();
    expect(overlay()).toBe(content);

    pointer("pointerout", content, second);
    pointer("pointerover", second, content);
    expect(first).toHaveAttribute("title", "  First  ");
    expect(overlay()).toHaveTextContent("Second");
    pointer("pointerout", second);
    await wait();
    expect(second).toHaveAttribute("title", "Second");
    expect(overlay()).toBeNull();
  });

  it("follows dynamic title and ARIA changes without restoring obsolete values", async () => {
    render(mount(<button data-testid="action" title="Open"><svg aria-hidden="true" /></button>));
    const target = screen.getByTestId("action");
    pointer("pointerover", target);
    expect(target).toHaveAccessibleName("Open");
    await wait();
    expect(overlay()).toHaveTextContent("Open");

    await act(async () => { target.setAttribute("title", "Save"); });
    expect(target).toHaveAttribute("title", "");
    expect(target).toHaveAccessibleName("Save");
    expect(overlay()).toHaveTextContent("Save");

    await act(async () => { target.setAttribute("aria-label", "Authored name"); });
    expect(target).toHaveAccessibleName("Authored name");
    expect(target).toHaveAccessibleDescription("Save");
    await act(async () => { target.removeAttribute("title"); });
    expect(overlay()).toBeNull();
    expect(target).not.toHaveAttribute("title");
    expect(target).toHaveAccessibleName("Authored name");
    expect(target).not.toHaveAttribute("aria-description");

    await act(async () => { target.setAttribute("title", "Reopened"); });
    await wait();
    expect(overlay()).toHaveTextContent("Reopened");
    expect(target).toHaveAttribute("title", "");
    expect(target).toHaveAccessibleName("Authored name");
  });

  it("preserves the title-based name of text fields that only have a placeholder", () => {
    render(mount(<>
      <input title="Account" placeholder="Example account" />
      <textarea title="Message" placeholder="Example message" />
    </>));

    for (const name of ["Account", "Message"]) {
      const field = screen.getByRole("textbox", { name });
      expect(field).toHaveAccessibleName(name);
      pointer("pointerover", field);
      expect(field).toHaveAttribute("title", "");
      expect(field).toHaveAccessibleName(name);
      pointer("pointerout", field);
      expect(field).toHaveAttribute("title", name);
      expect(field).not.toHaveAttribute("aria-label");
    }
  });

  it("keeps the title-based name if the button's text is hidden by CSS", () => {
    render(mount(<button title="Action">
      <span style={{ display: "none" }}>Hidden display</span>
      <span style={{ visibility: "hidden" }}>Hidden visibility</span>
      <svg aria-hidden="true" />
    </button>));
    const button = screen.getByRole("button");
    expect(button).toHaveAccessibleName("Action");
    pointer("pointerover", button);
    expect(button).toHaveAccessibleName("Action");
    pointer("pointerout", button);
    expect(button).toHaveAccessibleName("Action");
  });

  it("preserves the name supplied by a hidden associated native label", () => {
    render(mount(<>
      <label hidden htmlFor="field">Field label</label>
      <input id="field" title="Field hint" />
    </>));
    const label = screen.getByText("Field label");
    const field = screen.getByLabelText<HTMLInputElement>("Field label");
    expect(field.labels?.item(0)).toBe(label);
    pointer("pointerover", field);
    expect(field.labels?.item(0)).toBe(label);
    expect(field).not.toHaveAttribute("aria-label");
    expect(field).toHaveAttribute("aria-description", "Field hint");
    pointer("pointerout", field);
    expect(field.labels?.item(0)).toBe(label);
    expect(field).not.toHaveAttribute("aria-description");
  });

  it("keeps an authored empty title written immediately before leaving", async () => {
    render(mount(<button title="Open" data-testid="action" />));
    const target = screen.getByTestId("action");
    pointer("pointerover", target);
    await wait();
    act(() => {
      target.setAttribute("title", "");
      pointer("pointerout", target);
      fireEvent.scroll(document);
    });
    expect(target).toHaveAttribute("title", "");
    expect(overlay()).toBeNull();
  });

  it("dismisses on pointer down and scroll without reopening on the same hover", async () => {
    render(mount(<button title="Open" data-testid="action" />));
    const target = screen.getByTestId("action");
    pointer("pointerover", target);
    await wait();
    pointer("pointerdown", target);
    expect(overlay()).toBeNull();
    expect(target).toHaveAttribute("title", "");
    pointer("pointerover", target);
    await wait();
    expect(overlay()).toBeNull();

    pointer("pointerout", target);
    expect(target).toHaveAttribute("title", "Open");
    pointer("pointerover", target);
    fireEvent.scroll(target);
    await wait();
    expect(overlay()).toBeNull();
    pointer("pointerout", target);
    expect(target).toHaveAttribute("title", "Open");
  });

  it("uses keyboard focus, dismisses on Escape and preserves focus", async () => {
    render(mount(<><button title="Open" data-testid="action" /><button>Next</button></>));
    const target = screen.getByTestId("action");
    fireEvent.keyDown(document, { key: "Tab" });
    act(() => { target.focus(); });
    await wait();
    expect(overlay()).toHaveTextContent("Open");
    expect(target).toHaveFocus();

    fireEvent.keyDown(target, { key: "Escape" });
    expect(overlay()).toBeNull();
    expect(target).toHaveFocus();
    expect(target).toHaveAttribute("title", "");
    act(() => { screen.getByRole("button", { name: "Next" }).focus(); });
    expect(target).toHaveAttribute("title", "Open");
  });

  it("handles content added later and restores its title on removal and cleanup", async () => {
    const view = render(mount(null));
    view.rerender(mount(<button title="Added" data-testid="action"><svg data-testid="icon" /></button>));
    const added = screen.getByTestId("action");
    const icon = screen.getByTestId("icon");
    const observe = vi.spyOn(MutationObserver.prototype, "observe");
    const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect");
    pointer("pointerover", icon);
    await wait();
    expect(overlay()).toHaveTextContent("Added");
    const watchIndex = observe.mock.calls.findIndex(([element]) => element === icon);
    expect(watchIndex).toBeGreaterThanOrEqual(0);
    const descendantObserver = observe.mock.contexts[watchIndex];
    expect(disconnect.mock.contexts).not.toContain(descendantObserver);
    await act(async () => { view.rerender(mount(null)); });
    expect(overlay()).toBeNull();
    expect(added).toHaveAttribute("title", "Added");
    expect(disconnect.mock.contexts).toContain(descendantObserver);

    const remaining = document.createElement("button");
    remaining.title = "Before unmount";
    document.body.append(remaining);
    try {
      pointer("pointerover", remaining);
      await wait();
      act(() => {
        remaining.setAttribute("aria-label", "Before unmount");
        view.unmount();
      });
      expect(remaining).toHaveAttribute("title", "Before unmount");
      expect(remaining).toHaveAttribute("aria-label", "Before unmount");
      expect(overlay()).toBeNull();
    } finally {
      remaining.remove();
    }
  });

  it("detects a title added under a stationary pointer and stops tracking on leave", async () => {
    const view = render(mount(<button data-testid="action"><svg data-testid="icon" /></button>));
    const icon = screen.getByTestId("icon");
    const target = screen.getByTestId("action");
    pointer("pointerover", icon);
    await wait();
    expect(overlay()).toBeNull();

    await act(async () => {
      view.rerender(mount(<button title="Loaded" data-testid="action"><svg data-testid="icon" /></button>));
    });
    expect(target).toHaveAttribute("title", "");
    await wait();
    expect(overlay()).toHaveTextContent("Loaded");
    pointer("pointerout", icon);
    await wait();

    await act(async () => { target.setAttribute("title", "After leaving"); });
    await wait();
    expect(target).toHaveAttribute("title", "After leaving");
    expect(overlay()).toBeNull();
  });

  it("prefers a newly titled descendant while the pointer remains over it", async () => {
    render(mount(<div title="Parent" data-testid="parent"><span data-testid="child">Content</span></div>));
    const parent = screen.getByTestId("parent");
    const child = screen.getByTestId("child");
    pointer("pointerover", child);
    await wait();
    expect(overlay()).toHaveTextContent("Parent");

    await act(async () => { child.setAttribute("title", "Child"); });
    expect(overlay()).toHaveTextContent("Child");
    expect(parent).toHaveAttribute("title", "Parent");
    expect(child).toHaveAttribute("title", "");

    await act(async () => { child.removeAttribute("title"); });
    await wait();
    expect(overlay()).toHaveTextContent("Parent");
    expect(child).not.toHaveAttribute("title");
  });

  it("leaves touch, iframe names, and an existing Fluent tooltip alone", async () => {
    render(mount(<>
      <button title="Touch" data-testid="touch" />
      <iframe title="Video preview" />
      <Tooltip content="Existing tooltip" relationship="description">
        <button title="Duplicate" data-testid="existing">Native duplicate</button>
      </Tooltip>
    </>));
    const touch = screen.getByTestId("touch");
    const iframe = screen.getByTitle("Video preview");
    const existing = screen.getByTestId("existing");
    pointer("pointerover", touch, undefined, "touch");
    await wait();
    expect(touch).toHaveAttribute("title", "Touch");
    pointer("pointerover", iframe);
    await wait();
    expect(iframe).toHaveAttribute("title", "Video preview");
    expect(overlay()).toBeNull();

    const descriptionId = existing.getAttribute("aria-describedby");
    pointer("pointerover", existing);
    expect(existing).toHaveAttribute("title", "");
    await wait();
    expect(overlay()).toBeNull();
    expect(document.getElementById(descriptionId!)).toHaveTextContent("Existing tooltip");
    expect(existing).toHaveAttribute("aria-describedby", descriptionId);
    pointer("pointerout", existing);
    expect(existing).toHaveAttribute("title", "Duplicate");
  });
});
