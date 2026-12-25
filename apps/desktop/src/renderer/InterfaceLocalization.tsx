import { useEffect } from "react";
import { getInterfaceLocale, locales, translateText, type Locale } from "@yuksalish/i18n";

const sourceText = new WeakMap<Text, string>();
const sourceAttributes = new WeakMap<Element, Map<string, string>>();
const userContent = '[translate="no"], [data-message-text]';
const sourceTextOnly = `${userContent}, [contenteditable="true"], [contenteditable="plaintext-only"], script, style, textarea, option:not([value])`;
const attributes = ["aria-label", "aria-description", "placeholder", "title", "alt"] as const;
// Only Cyrillic source text is ever translated (see translateText).
const translatable = /[А-Яа-яЁёЎўҚқҒғҲҳ]/u;
const isKnownRendering = (source: string, current: string) => locales.some((candidate) => translateText(source, candidate) === current);

function localizeTextNode(node: Text, locale: Locale): void {
  const current = node.nodeValue ?? "";
  const remembered = sourceText.get(node);
  if (remembered === undefined && !translatable.test(current)) return;
  if (node.parentElement?.closest(sourceTextOnly)) return;
  if (remembered === undefined || !isKnownRendering(remembered, current)) {
    sourceText.set(node, current);
  }
  const source = sourceText.get(node) ?? current;
  const translated = translateText(source, locale);
  if (translated !== current) node.nodeValue = translated;
}

function localizeElement(element: Element, locale: Locale): void {
  if (!attributes.some((attribute) => element.hasAttribute(attribute)) || element.closest(userContent)) return;
  let remembered = sourceAttributes.get(element);
  if (!remembered) { remembered = new Map(); sourceAttributes.set(element, remembered); }
  for (const attribute of attributes) {
    const current = element.getAttribute(attribute);
    if (current === null) continue;
    const source = remembered.get(attribute);
    if (source === undefined || !isKnownRendering(source, current)) remembered.set(attribute, current);
    const translated = translateText(remembered.get(attribute) ?? current, locale);
    if (translated !== current) element.setAttribute(attribute, translated);
  }
}

function localizeTree(root: Node, locale: Locale): void {
  if (root instanceof Text) localizeTextNode(root, locale);
  if (root instanceof Element) localizeElement(root, locale);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
  let node = walker.nextNode();
  while (node) {
    if (node instanceof Text) localizeTextNode(node, locale);
    else if (node instanceof Element) localizeElement(node, locale);
    node = walker.nextNode();
  }
}

export function InterfaceLocalization() {
  useEffect(() => {
    let locale = getInterfaceLocale();
    const apply = (root: Node = document.body) => localizeTree(root, locale);
    apply();
    const localizeMutations = (mutations: readonly MutationRecord[]) => {
      // An added parent already covers its added children: visit each root once.
      const trees = new Set<Node>();
      for (const mutation of mutations) {
        if (mutation.type === "attributes") localizeElement(mutation.target as Element, locale);
        else if (mutation.type === "characterData") { if (mutation.target instanceof Text) localizeTextNode(mutation.target, locale); }
        else mutation.addedNodes.forEach((node) => trees.add(node));
      }
      for (const node of trees) {
        let parent = node.parentNode;
        while (parent && !trees.has(parent)) parent = parent.parentNode;
        if (!parent) apply(node);
      }
      // Everything queued during this synchronous pass is our own translation.
      observer.takeRecords();
    };
    const observer = new MutationObserver(localizeMutations);
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...attributes] });
    const onLocale = (event: Event) => { locale = (event as CustomEvent<Locale>).detail; apply(); observer.takeRecords(); };
    window.addEventListener("yuksalish:locale", onLocale);
    return () => { observer.disconnect(); window.removeEventListener("yuksalish:locale", onLocale); };
  }, []);
  return null;
}
