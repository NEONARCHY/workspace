import { AnimatePresence } from "framer-motion";
import { useMemo, useRef, useState, type CSSProperties } from "react";
import { Button, Input, PopoverSurface, PopoverTrigger } from "@fluentui/react-components";
import { EmojiAdd24Regular } from "@fluentui/react-icons";
import { Cat, ChevronDown, Clock3, Grid2X2, Hand, Heart, PartyPopper, Search, Smile, X } from "lucide-react";
import { reactionCatalog, reactionCategories } from "./reaction-catalog";
import { ReactionEmoji } from "./ReactionEmoji";
import { ReactionExpansion } from "./ReactionExpansion";
import { warmReactionArtwork } from "./reaction-artwork-preload";
import { Popover } from "./workspace-motion";
import "./reaction-picker.css";

export const reactionEmojis = [
  "👍", "😄", "❤️", "🤝", "👏", "💔", "😔", "🔥", "👎", "🥳", "🤔", "🤯", "😱", "😡", "🎉", "🤩",
  "🤢", "💩", "🙏", "👌", "🐇", "🤡", "😭", "😌", "✅", "💯", "❗", "😂", "😮", "😢", "👀", "🥰",
  "😍", "😎", "💪", "🙌", "🚀", "😉", "😊", "🙂", "🙃", "😋", "😛", "😜", "🤪", "🧐", "🤓", "😇",
  "🤗", "🤭", "🤫", "🤥", "😐", "😑", "😶", "😏", "😒", "🙄", "😬", "🤐", "😪", "😴", "🤤", "😷",
  "🤒", "🤕", "🤑", "😈", "👿", "👻", "💀", "☠️", "👽", "🤖", "🎃", "😺", "😸", "😹", "😻", "😼",
  "😽", "🙀", "😿", "😾", "👋", "🤚", "🖐️", "✋", "🖖", "🤏", "✌️", "🤞", "🤟", "🤘", "🤙", "👈",
  "👉", "👆", "👇", "☝️", "✍️", "💅", "🤳", "💃", "🕺", "🎊", "🎈", "💡", "⭐", "🌟", "⚡", "💥",
  "💦", "🎯", "🏆", "🥇", "📌", "📎", "🧠", "💬",
] as const;

interface ReactionUsage { readonly count: number; readonly lastUsed: number }
type ReactionUsageMap = Record<string, ReactionUsage>;
const storageKey = (userId: string) => `yuksalish:reaction-usage:${userId}`;

function readUsage(userId: string): ReactionUsageMap {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey(userId)) ?? "{}") as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([emoji, value]) => {
      if (!reactionEmojis.includes(emoji as typeof reactionEmojis[number]) || !value || typeof value !== "object") return false;
      const item = value as Partial<ReactionUsage>;
      return typeof item.count === "number" && Number.isFinite(item.count) && item.count >= 0
        && typeof item.lastUsed === "number" && Number.isFinite(item.lastUsed);
    })) as ReactionUsageMap;
  } catch { return {}; }
}

function rememberReaction(userId: string, emoji: string): ReactionUsageMap {
  const usage = readUsage(userId);
  const next = { ...usage, [emoji]: { count: (usage[emoji]?.count ?? 0) + 1, lastUsed: Date.now() } };
  try { localStorage.setItem(storageKey(userId), JSON.stringify(next)); } catch { /* optional personalization */ }
  return next;
}

function orderedReactions(usage: ReactionUsageMap): readonly string[] {
  return reactionEmojis.map((emoji, index) => ({ emoji, index, usage: usage[emoji] }))
    .sort((left, right) => (right.usage?.count ?? 0) - (left.usage?.count ?? 0)
      || (right.usage?.lastUsed ?? 0) - (left.usage?.lastUsed ?? 0) || left.index - right.index)
    .map((item) => item.emoji);
}

export function orderedReactionsForUser(userId: string): readonly string[] {
  return orderedReactions(readUsage(userId));
}

export function ReactionPicker({ userId, disabled = false, active = [], onSelect, className = "", ownMessage = false, variant = "button" }: {
  readonly userId: string; readonly disabled?: boolean; readonly active?: readonly string[];
  readonly onSelect: (emoji: string) => void; readonly className?: string; readonly ownMessage?: boolean; readonly variant?: "button" | "context";
}) {
  const [usageOwner, setUsageOwner] = useState(userId);
  const [usage, setUsage] = useState<ReactionUsageMap>(() => readUsage(userId));
  if (usageOwner !== userId) { setUsageOwner(userId); setUsage(readUsage(userId)); }
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const emojis = useMemo(() => orderedReactions(usage), [usage]);
  const search = query.trim().toLocaleLowerCase("ru");
  const sections = search
    ? [{ id: "search", label: "Результаты поиска", items: reactionCatalog.filter((item) => `${item.emoji} ${item.label}`.includes(search)) }]
    : category === "frequent"
      ? [{ id: "frequent", label: "Часто используемые", items: emojis.slice(0, 24).map((emoji) => reactionCatalog.find((item) => item.emoji === emoji)!) }]
      // The strip grows into this list, so it starts with the same reactions, in one run.
      : category === "all" && variant === "context"
        ? [{ id: "all", label: "", items: emojis.map((emoji) => reactionCatalog.find((item) => item.emoji === emoji)!) }]
      : reactionCategories.filter((item) => category === "all" || item.id === category)
        .map((item) => ({ ...item, items: reactionCatalog.filter((emoji) => emoji.category === item.id) }));
  const icons = { smile: Smile, hand: Hand, cat: Cat, party: PartyPopper, heart: Heart };
  const select = (emoji: string) => { setUsage(rememberReaction(userId, emoji)); setOpen(false); onSelect(emoji); };
  const show = (next: boolean) => {
    setOpen(next);
    if (next) { void warmReactionArtwork(); setQuery(""); setCategory("all"); setUsage(readUsage(userId)); }
  };
  const collapse = () => { setOpen(false); triggerRef.current?.focus({ preventScroll: true }); };
  // Rows appear one after another; the row lying over the strip is already there.
  const wave = (index: number): CSSProperties | undefined => category !== "all" || search || index > 71 || (variant === "context" && index < 7) ? undefined
    : { "--reaction-delay": `${Math.floor(index / 8) * 26 + index % 8 * 5}ms` } as CSSProperties;
  const catalog = <>
      <nav className="reaction-picker-categories" aria-label="Категории эмодзи">
        {[{ id: "all", label: "Все эмодзи", Icon: Grid2X2 }, { id: "frequent", label: "Частые", Icon: Clock3 }, ...reactionCategories.map((item) => ({ ...item, Icon: icons[item.icon] }))].map(({ id, label, Icon }) => <Button key={id} appearance="subtle" size="small" icon={<Icon />} aria-label={label} title={label} aria-pressed={!search && category === id} onClick={() => { setCategory(id); setQuery(""); scrollRef.current?.scrollTo?.(0, 0); }} />)}
      </nav>
      <div className="reaction-picker-header">
        <Input className="reaction-picker-search" aria-label="Поиск эмодзи" placeholder="Поиск эмодзи" contentBefore={<Search size={16} />} value={query} onChange={(_, data) => { setQuery(data.value); scrollRef.current?.scrollTo?.(0, 0); }} />
        <Button className="reaction-picker-close" appearance="subtle" size="small" icon={<X size={16} />} aria-label="Закрыть реакции" onClick={variant === "context" ? collapse : () => setOpen(false)} />
      </div>
      <div className="reaction-picker-scroll" ref={scrollRef}>
        {sections.map((section, order) => <section className="reaction-picker-section" key={section.id} aria-label={section.label || "Все эмодзи"}>
          {section.label ? <h3>{section.label}</h3> : null}
          <div className="reaction-picker-cells" onKeyDown={(event) => {
            const steps: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 8, ArrowUp: -8 };
            const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
            const index = buttons.indexOf(event.target as HTMLButtonElement);
            const step = steps[event.key];
            if (index < 0 || (step === undefined && event.key !== "Home" && event.key !== "End")) return;
            event.preventDefault();
            buttons[event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : Math.max(0, Math.min(buttons.length - 1, index + step!))]?.focus();
          }}>
            {section.items.map((item, index) => <button type="button" key={item.emoji} style={order ? undefined : wave(index)} data-wave={!order && wave(index) ? "" : undefined} aria-label={item.emoji} title={item.label} aria-pressed={active.includes(item.emoji)} onClick={() => {
              select(item.emoji);
            }}><ReactionEmoji emoji={item.emoji} size={variant === "context" ? 26 : 28} eager /></button>)}
          </div>
        </section>)}
        {!sections.some((section) => section.items.length) && <p className="reaction-picker-empty" role="status">Эмодзи не найдены</p>}
      </div>
  </>;
  if (variant === "context") return <div className="reaction-context">
    <div className={`reaction-context-strip${open ? " is-expanded" : ""}`} role="group" aria-label="Быстрые реакции" onPointerEnter={() => void warmReactionArtwork()} onKeyDown={(event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
      const index = buttons.indexOf(event.target as HTMLButtonElement);
      if (index < 0) return;
      event.preventDefault();
      buttons[event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : Math.max(0, Math.min(buttons.length - 1, index + (event.key === "ArrowRight" ? 1 : -1)))]?.focus();
    }}>
      {emojis.slice(0, 7).map((emoji) => <button type="button" key={emoji} disabled={disabled} aria-label={emoji} title={reactionCatalog.find((item) => item.emoji === emoji)?.label} aria-pressed={active.includes(emoji)} onClick={() => select(emoji)}><ReactionEmoji emoji={emoji} size={26} eager /></button>)}
      <Button ref={triggerRef} className="reaction-picker-trigger" size="small" appearance="subtle" icon={<ChevronDown size={18} />}
        aria-label="Все реакции" aria-haspopup="dialog" aria-expanded={open} disabled={disabled} onClick={() => show(true)} />
    </div>
    <AnimatePresence>{open ? <ReactionExpansion onCollapse={collapse}>{catalog}</ReactionExpansion> : null}</AnimatePresence>
  </div>;
  return <Popover open={open} onOpenChange={(event, data) => {
    show(data.open);
    if (!data.open && "key" in event && event.key === "Escape") triggerRef.current?.focus();
  }} trapFocus positioning={{ position: ownMessage ? "before" : "after", align: "top", offset: 12, overflowBoundaryPadding: 12, shiftToCoverTarget: true, fallbackPositions: ["above", "below"] }}>
    <PopoverTrigger disableButtonEnhancement><Button ref={triggerRef} className={`reaction-picker-trigger ${className}`} size="small" appearance="subtle" icon={<EmojiAdd24Regular />} aria-label="Добавить реакцию" disabled={disabled} /></PopoverTrigger>
    <PopoverSurface className="reaction-picker-popover" aria-label="Выберите реакцию">{catalog}</PopoverSurface>
  </Popover>;
}
