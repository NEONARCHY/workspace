import { validatedWebLink } from "../shared/web-link";

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"']+/giu;
const TRAILING = /[),.!?:;\]}»”’]$/u;
const OPENING: Partial<Record<string, string>> = { ")": "(", "]": "[", "}": "{" };

function trimPunctuation(value: string): string {
  let url = value;
  while (TRAILING.test(url)) {
    const last = url.at(-1)!;
    const opening = OPENING[last];
    if (opening && url.split(last).length <= url.split(opening).length) break;
    url = url.slice(0, -1);
  }
  return url;
}

/** UTF-16 offsets match message entities; bound work for very link-heavy messages. */
export function messageLinks(text: string, limit = 100): readonly {
  url: string; offset: number; length: number;
}[] {
  const links: { url: string; offset: number; length: number }[] = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    const candidate = trimPunctuation(match[0]);
    const url = validatedWebLink(candidate);
    if (!url) continue;
    links.push({ url, offset: match.index, length: candidate.length });
    if (links.length >= limit) break;
  }
  return links;
}
