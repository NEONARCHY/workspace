import { useCallback, useSyncExternalStore } from "react";
import { defaultLocale, formatInterfaceMessage, getInterfaceLocale, type InterfaceMessageTemplate } from "@yuksalish/i18n";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("yuksalish:locale", onChange);
  return () => window.removeEventListener("yuksalish:locale", onChange);
}

export function useInterfaceLocale() {
  return useSyncExternalStore(subscribe, getInterfaceLocale, () => defaultLocale);
}

export function useInterfaceMessages() {
  const locale = useInterfaceLocale();
  return useCallback(
    (template: InterfaceMessageTemplate, values: readonly unknown[]) => formatInterfaceMessage(template, values, locale),
    [locale],
  );
}
