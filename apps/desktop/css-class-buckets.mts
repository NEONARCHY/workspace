/**
 * Chromium indexes a rule by the class in its last compound selector. A rule
 * ending in `:is(.a, .b)` has no single class there, so it is tried against
 * every element on each style recalculation. Expanding the simple alternatives
 * into an ordinary selector list restores the index without changing which
 * elements match or how specific the rule is.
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

export function expandTrailingIs(selector: string): string[] {
  const trimmed = selector.trim();
  // Walk back to the beginning of the last compound.
  const { parts } = splitTopLevel(trimmed, /[\s>+~]/);
  const last = parts.at(-1)!;
  if (!last.startsWith(":is(")) return [trimmed];
  const prefix = trimmed.slice(0, trimmed.length - last.length);
  const { inside, length } = argument(last.slice(3));
  if (length < 0) return [trimmed];
  const rest = last.slice(3 + length);
  // Another class in the same compound already gives the browser an index key.
  if (rest.startsWith(".")) return [trimmed];
  const options = splitTopLevel(inside, /,/).parts.map((part) => part.trim());
  if (options.length < 2) return [trimmed];
  const measured = options.map(specificity);
  if (measured.some((value) => value === undefined)) return [trimmed];
  const highest = highestOf(measured as Specificity[]);
  const expanded: string[] = [], kept: string[] = [];
  options.forEach((option, index) => {
    const own = measured[index]!, key = /^(?:[a-z][\w-]*)?(\.[\w-]+)/i.exec(option)?.[1];
    // A chain (`:is(.x .y)`) leaves the order of outer ancestors open, so only
    // single compounds expand. `:is()` weighs as its most specific argument;
    // repeating a class brings the lighter alternatives to the same weight.
    const single = splitTopLevel(option, /[\s>+~]/).parts.length === 1;
    if (single && key && own[0] === highest[0] && own[1] <= highest[1] && own[2] === highest[2]) {
      expanded.push(`${prefix}${option}${key.repeat(highest[1] - own[1])}${rest}`);
    }
    else kept.push(options[index]!);
  });
  if (!expanded.length) return [trimmed];
  if (kept.length) {
    if (!kept.some((option) => compare(specificity(option)!, highest) === 0)) {
      kept.push(options[measured.findIndex((value) => compare(value!, highest) === 0)]!);
    }
    expanded.push(`${prefix}:is(${kept.join(", ")})${rest}`);
  }
  return expanded;
}

export function expandSelectorList(selector: string): string {
  if (!selector.includes(":is(")) return selector;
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
