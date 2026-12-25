import type { ChatMessage } from "@yuksalish/contracts";

/** A persisted message is sent; only a server receipt can make it read. */
export function MessageMetadata({ message, own, pending = false }: { readonly message: ChatMessage; readonly own: boolean; readonly pending?: boolean }) {
  if (pending) return <span className="message-meta">
    <time className="message-timestamp">{message.time}</time>
    <span className="message-delivery is-pending" role="img" aria-label="Сообщение отправляется" title="Отправляется">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="5.75" stroke="currentColor" strokeWidth="1.4" />
        <path d="M8 4.9V8l2.1 1.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  </span>;
  const read = message.readByRecipient === true;
  return <span className="message-meta">
    <time className="message-timestamp">{message.editedAt && !message.deletedAt ? "изменено · " : ""}{message.time}</time>
    {own && !message.deletedAt && <span className={`message-delivery${read ? " is-read" : ""}`} role="img"
      aria-label={read ? "Сообщение прочитано" : "Сообщение отправлено"} title={read ? "Прочитано" : "Отправлено"}>
      <svg width="18" height="14" viewBox="0 0 20 16" fill="none" aria-hidden="true">
        <path d="M2 8.5 6 12.5 14 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        {read && <path d="m10 11.5 2 2 7-9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />}
      </svg>
    </span>}
  </span>;
}
