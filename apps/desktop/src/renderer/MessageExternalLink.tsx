import { useState, type ComponentProps, type MouseEvent } from "react";
import { validatedWebLink } from "../shared/web-link";
import { workspacePlatform } from "./platform-adapter";

export function MessageExternalLink({ href, children, ...props }: Omit<
  ComponentProps<"a">, "href" | "onClick" | "onAuxClick" | "target" | "rel"
> & { readonly href: string }) {
  const [error, setError] = useState<string>();
  const url = validatedWebLink(href);
  if (!url) return <span className={props.className}>{children}</span>;
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || (event.type === "auxclick" && event.button !== 1)
      || workspacePlatform.kind !== "electron") return;
    event.preventDefault();
    setError(undefined);
    if (!workspacePlatform.openExternalLink) {
      setError("Обновите приложение или скопируйте ссылку в браузер");
      return;
    }
    void workspacePlatform.openExternalLink(url).then(opened => {
      if (!opened) setError("Не удалось открыть браузер. Скопируйте ссылку и откройте её вручную");
    }).catch(() => setError("Не удалось открыть браузер. Скопируйте ссылку и откройте её вручную"));
  };
  return <>
    <a {...props} href={url} target="_blank" rel="noopener noreferrer" onClick={open} onAuxClick={open}>{children}</a>
    {error && <span className="message-link-error" role="alert">{error}</span>}
  </>;
}
