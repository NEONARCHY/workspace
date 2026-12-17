import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { loadLinkPreview } from "./workspace-api";
import { extractMessageLinks, MessageLinkPreviews } from "./MessageLinkPreviews";
import { RichMessageText } from "./message-rich-text";
import { MessageTextAnimate } from "./MessageTextAnimate";
import { MessageExternalLink } from "./MessageExternalLink";
import { messageLinks } from "./message-links";
import { MessageSelectionContext, SelectableMessage } from "./SelectableMessage";

vi.mock("./workspace-api", () => ({ loadLinkPreview: vi.fn() }));
afterEach(() => { cleanup(); delete window.yuksalish; });

describe("message link previews", () => {
  it("extracts unique links and removes sentence punctuation", () => {
    expect(extractMessageLinks("Смотри https://example.com/a, и https://youtu.be/abc12345. https://example.com/a"))
      .toEqual(["https://example.com/a", "https://youtu.be/abc12345"]);
  });

  it("limits one message to three previews", () => {
    expect(extractMessageLinks("https://a.test https://b.test https://c.test https://d.test"))
      .toHaveLength(3);
  });

  it("linkifies unformatted URLs without changing Unicode text or balanced URL parentheses", () => {
    const url = "https://docs.google.com/document/d/sample/edit?usp=sharing";
    render(<RichMessageText text={`Привет 👋. Открой ${url}, затем https://example.org/a_(b).`} />);
    expect(screen.getByRole("link", { name: url })).toHaveAttribute("href", url);
    expect(screen.getByRole("link", { name: "https://example.org/a_(b)" }))
      .toHaveAttribute("href", "https://example.org/a_(b)");
    expect(document.body).toHaveTextContent(`Привет 👋. Открой ${url}, затем https://example.org/a_(b).`);
    expect(messageLinks("👋 https://example.org")[0]?.offset).toBe(3);
  });

  it("preserves an explicit link target and leaves inline code literal", () => {
    const text = "https://label.test https://code.test";
    render(<RichMessageText text={text} entities={[
      { type: "link", offset: 0, length: 18, url: "https://target.test" },
      { type: "code", offset: 19, length: 17 },
    ]} />);
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link")).toHaveAttribute("href", "https://target.test");
    expect(screen.getByText("https://code.test").closest("code")).not.toBeNull();
    expect(messageLinks("https://example.org ".repeat(150))).toHaveLength(100);
  });

  it.each([false, true])("keeps URL links interactive during message animation: %s", enabled => {
    render(<MessageTextAnimate enabled={enabled} disabled={false}>https://example.org/test</MessageTextAnimate>);
    expect(screen.getByRole("link", { name: "https://example.org/test" }))
      .toHaveAttribute("href", "https://example.org/test");
  });

  it("makes the entire Google Docs preview a link, including image and description", async () => {
    const url = "https://docs.google.com/document/d/sample/edit?usp=sharing";
    vi.mocked(loadLinkPreview).mockResolvedValue({
      url, canonicalUrl: url, kind: "page", title: "Рабочий документ",
      description: "План работы", siteName: "Google Docs", imageUrl: "/example.png", embedUrl: null,
    });
    const openExternalLink = vi.fn().mockResolvedValue(true);
    window.yuksalish = { platform: "win32", version: "2.0.0", openExternalLink };
    render(<MessageLinkPreviews body={url} token="token" />);
    const card = await screen.findByRole("link", { name: "Открыть ссылку: Рабочий документ" });
    const image = card.querySelector("img");
    expect(image).not.toBeNull();
    fireEvent.click(image!);
    fireEvent.click(within(card).getByText("Рабочий документ"));
    fireEvent.click(within(card).getByText("План работы"));
    await waitFor(() => expect(openExternalLink).toHaveBeenCalledTimes(3));
    expect(openExternalLink).toHaveBeenCalledWith(url);
  });

  it("opens explicit links through the desktop bridge and reports failures", async () => {
    const openExternalLink = vi.fn().mockResolvedValue(false);
    window.yuksalish = { platform: "win32", version: "2.0.0", openExternalLink };
    render(<MessageExternalLink href="https://example.org">Открыть документ</MessageExternalLink>);
    fireEvent.click(screen.getByRole("link"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Не удалось открыть браузер");
    expect(openExternalLink).toHaveBeenCalledWith("https://example.org");
  });

  it("shows an upgrade instruction in older desktop clients instead of a dead link", () => {
    window.yuksalish = { platform: "win32", version: "2.0.0" };
    render(<MessageExternalLink href="https://example.org">Документ</MessageExternalLink>);
    fireEvent.click(screen.getByRole("link"));
    expect(screen.getByRole("alert")).toHaveTextContent("Обновите приложение");
  });

  it("retains native browser anchors, modified clicks and selection cancellation", () => {
    render(<div onClickCapture={event => event.preventDefault()}>
      <MessageExternalLink href="https://example.org">Документ</MessageExternalLink>
    </div>);
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    const openExternalLink = vi.fn().mockResolvedValue(true);
    window.yuksalish = { platform: "win32", version: "2.0.0", openExternalLink };
    fireEvent.click(link);
    expect(openExternalLink).not.toHaveBeenCalled();
  });

  it("blocks primary and middle-click navigation while selecting actual message rows", () => {
    const openExternalLink = vi.fn().mockResolvedValue(true), toggle = vi.fn();
    window.yuksalish = { platform: "win32", version: "2.0.0", openExternalLink };
    render(<MessageSelectionContext.Provider value={{ active: true, ids: new Set(), toggle, cancel: vi.fn() }}>
      <SelectableMessage messageId="one" label="Выбрать сообщение">
        <MessageExternalLink href="https://example.org">Документ</MessageExternalLink>
      </SelectableMessage>
    </MessageSelectionContext.Provider>);
    const link = screen.getByRole("link");
    fireEvent.click(link);
    expect(toggle).toHaveBeenCalledExactlyOnceWith("one");
    fireEvent(link, new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true }));
    expect(openExternalLink).not.toHaveBeenCalled();
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it("keeps rich marks but excludes links from decorative or button-contained text", () => {
    const text = "https://example.org";
    const { container } = render(<MessageTextAnimate enabled={false} disabled={false} interactiveLinks={false}
      entities={[{ type: "bold", offset: 0, length: text.length }, { type: "link", offset: 0, length: text.length, url: text }]}>{text}</MessageTextAnimate>);
    expect(container.querySelector("a")).toBeNull();
    expect(container.querySelector("strong")).toHaveTextContent(text);
  });

  it("renders an official Instagram embed with an external fallback", async () => {
    vi.mocked(loadLinkPreview).mockResolvedValue({
      url: "https://www.instagram.com/reels/example/",
      canonicalUrl: "https://www.instagram.com/reels/example/",
      kind: "instagram",
      title: "Публикация Instagram",
      description: "",
      siteName: "Instagram",
      imageUrl: null,
      embedUrl: "https://www.instagram.com/reel/example/embed/captioned/",
    });

    render(<MessageLinkPreviews body="https://www.instagram.com/reels/example/" token="token" />);

    expect(await screen.findByTitle("Публикация Instagram")).toHaveAttribute(
      "src", "https://www.instagram.com/reel/example/embed/captioned/",
    );
    expect(screen.getByRole("link", { name: /Открыть в Instagram/u }))
      .toHaveAttribute("href", "https://www.instagram.com/reels/example/");
  });

  it("adds origin and player API parameters to YouTube embeds", async () => {
    vi.mocked(loadLinkPreview).mockResolvedValue({
      url: "https://youtu.be/dQw4w9WgXcQ",
      canonicalUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      kind: "youtube",
      title: "Видео YouTube",
      description: "",
      siteName: "YouTube",
      imageUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
      embedUrl: "https://www.youtube.com/embed/dQw4w9WgXcQ",
    });

    render(<MessageLinkPreviews body="https://youtu.be/dQw4w9WgXcQ" token="token" />);

    const frame = await screen.findByTitle("Видео YouTube");
    expect(frame.getAttribute("src")).toContain("enablejsapi=1");
    expect(frame.getAttribute("src")).toContain("playsinline=1");
    expect(screen.getByRole("link", { name: /Открыть на YouTube/u }))
      .toHaveAttribute("href", "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  });
});
