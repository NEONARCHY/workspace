/**
 * Chromium indexes a rule by the class in its last compound selector. A rule
 * ending in `:is(.a, .b)` has no single class there, so it is tried against
 * every element on each style recalculation. Expanding the alternatives into an
 * ordinary selector list restores the index without changing which elements
 * match or how specific the rule is.
 */
type Specificity = readonly [number, number, number];

export function splitTopLevel(value: string, separator: RegExp): { parts: string[]; separators: string[] } {
  const parts: string[] = [], separators: string[] = [];
  let depth = 0, quote = "", current = "";
  for (let index = 0; index < value.length; index++) {
    const char = value[index]!;
    if (char === "\\") { current += char + (value[++index] ?? ""); continue; }
    if (quote) { current += char; if (char === quote) quote = ""; continue; }
    if (char === '"' || char === "'") { quote = char; current += char; continue; }
    if (char === "(" || char === "[") depth++;
    if (char === ")" || char === "]") depth--;
    if (depth === 0 && separator.test(char)) { parts.push(current); separators.push(char); current = ""; }
    else current += char;
  }
  parts.push(current);
  return { parts, separators };
}

const add = (left: Specificity, right: Specificity): Specificity => [left[0] + right[0], left[1] + right[1], left[2] + right[2]];

/** Undefined means "not understood": such a rule is left exactly as written. */
function specificity(selector: string): Specificity | undefined {
  let total: Specificity = [0, 0, 0], rest = selector;
  while (rest) {
    const token = /^(?:[\s>+~]+|\*|#[\w-]+|\.[\w-]+|::[\w-]+|:[\w-]+|\[|[a-z][\w-]*)/i.exec(rest)?.[0];
    if (!token) return undefined;
    if (token === "[") {
      const close = rest.indexOf("]");
      if (close < 0) return undefined;
      total = add(total, [0, 1, 0]);
      rest = rest.slice(close + 1);
      continue;
    }
    rest = rest.slice(token.length);
    if (token.startsWith("#")) total = add(total, [1, 0, 0]);
    else if (token.startsWith(".")) total = add(total, [0, 1, 0]);
    else if (token.startsWith(":") && !token.startsWith("::") && rest.startsWith("(")) {
      const { inside, length } = argument(rest);
      if (length < 0) return undefined;
      rest = rest.slice(length);
      if (/^:(is|not|has)$/.test(token)) {
        const values = splitTopLevel(inside, /,/).parts.map((part) => specificity(part.trim()));
        if (values.some((value) => value === undefined)) return undefined;
        total = add(total, highestOf(values as Specificity[]));
      } else if (token !== ":where") return undefined;
    } else if (token.startsWith("::")) total = add(total, [0, 0, 1]);
    else if (token.startsWith(":")) total = add(total, [0, 1, 0]);
    else if (/^[a-z]/i.test(token)) total = add(total, [0, 0, 1]);
  }
  return total;
}

/** Contents of the leading "(…)" and the length including both brackets. */
function argument(value: string): { inside: string; length: number } {
  let depth = 0;
  for (let index = 0; index < value.length; index++) {
    if (value[index] === "(") depth++;
    if (value[index] === ")" && --depth === 0) return { inside: value.slice(1, index), length: index + 1 };
  }
  return { inside: "", length: -1 };
}

const compare = (left: Specificity, right: Specificity) => left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
const highestOf = (values: readonly Specificity[]) => values.reduce((best, value) => compare(value, best) > 0 ? value : best);

/** Never present in markup: `:not(…)` with it adds weight and changes nothing else. */
const absent = "ws-weight";
const weigh = ([ids, classes, types]: Specificity) => ids + classes + types === 0 ? ""
  : `:not(${[...Array<string>(types).fill(absent), `${`#${absent}`.repeat(ids)}${`.${absent}`.repeat(classes)}`].filter(Boolean).join(" ")})`;

const lastCompound = (selector: string) => splitTopLevel(selector, /[\s>+~]/).parts.at(-1)!;

/** A class, id, type or attribute the browser can look the rule up by. `[class…]` is on every element. */
const indexed = (compound: string) => /^(?:[a-z][\w-]*|[.#][\w-]+|\[(?!class\b)[\w-]+)/i.test(compound);

/** Inside `:where()` weight does not matter, so nested lists open up freely. */
function alternatives(selector: string): string[] {
  const last = lastCompound(selector), list = /^:(?:is|where)(?=\()/.exec(last)?.[0];
  if (!list) return [selector];
  const { inside, length } = argument(last.slice(list.length));
  const rest = last.slice(list.length + length), prefix = selector.slice(0, selector.length - last.length);
  if (length < 0 || /^[.#]/.test(rest)) return [selector];
  return splitTopLevel(inside, /,/).parts.map((part) => part.trim()).filter(Boolean)
    .flatMap((part) => alternatives(part).map((option) => `${prefix}${prefix || rest ? `:is(${option})` : option}${rest}`));
}

const lookedUp = (selector: string): boolean => {
  const last = lastCompound(selector), wrapped = last.startsWith(":is(") ? argument(last.slice(3)).inside : undefined;
  return wrapped === undefined ? indexed(last) : lookedUp(wrapped);
};

export function expandTrailingIs(selector: string): string[] {
  const trimmed = selector.trim();
  // Walk back to the beginning of the last compound.
  const last = lastCompound(trimmed), list = /^:(?:is|where)(?=\()/.exec(last)?.[0];
  if (!list) return [trimmed];
  const prefix = trimmed.slice(0, trimmed.length - last.length);
  const { inside, length } = argument(last.slice(list.length));
  if (length < 0) return [trimmed];
  const rest = last.slice(list.length + length);
  // Another class in the same compound already gives the browser an index key.
  if (/^[.#]/.test(rest)) return [trimmed];
  const options = splitTopLevel(inside, /,/).parts.map((part) => part.trim());
  if (options.length < 2) return [trimmed];
  const measured = options.map(specificity);
  if (measured.some((value) => value === undefined)) return [trimmed];
  const highest: Specificity = list === ":where" ? [0, 0, 0] : highestOf(measured as Specificity[]);
  const weight = weigh(highest), expanded: string[] = [], kept: string[] = [];
  options.forEach((option, index) => {
    const own = measured[index]!, key = /^(?:[a-z][\w-]*)?(\.[\w-]+)/i.exec(option)?.[1];
    // `:is()` weighs as its most specific argument; repeating a class brings the
    // lighter alternatives to the same weight.
    if (key && lastCompound(option) === option && own[0] === highest[0] && own[1] <= highest[1] && own[2] === highest[2]) {
      expanded.push(`${prefix}${option}${key.repeat(highest[1] - own[1])}${rest}`);
      return;
    }
    // Chains and type selectors drop their own weight and take the list's.
    // A chain stays wrapped: the order of its ancestors and the outer ones is open.
    for (const choice of alternatives(option)) {
      if (lookedUp(choice)) expanded.push(`${prefix}:where(${choice})${weight}${rest}`);
      else kept.push(choice);
    }
  });
  if (!expanded.length) return [trimmed];
  if (kept.length) expanded.push(`${prefix}:where(${kept.join(", ")})${weight}${rest}`);
  return expanded;
}

export function expandSelectorList(selector: string): string {
  if (!/:(?:is|where)\(/.test(selector)) return selector;
  const list = splitTopLevel(selector, /,/).parts;
  const expanded = list.flatMap(expandTrailingIs);
  return expanded.length === list.length ? selector : expanded.join(",\n");
}

interface StyleRule { selector: string; parent?: { type: string; name?: string } }

/** PostCSS plugin; Vite applies it in development, tests and production alike. */
export const cssClassBuckets = {
  postcssPlugin: "workspace-css-class-buckets",
  OnceExit(root: { walkRules: (visit: (rule: StyleRule) => void) => void }) {
    root.walkRules((rule) => {
      if (rule.parent?.type === "atrule" && /keyframes$/.test(rule.parent.name ?? "")) return;
      const next = expandSelectorList(rule.selector);
      if (next !== rule.selector) rule.selector = next;
    });
  },
};
