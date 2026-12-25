import { useEffect, useMemo, useState } from "react";
import { Button, PopoverSurface, PopoverTrigger } from "@fluentui/react-components";
import { CheckCheck } from "lucide-react";
import type { MessageReadReceipt, WorkspacePerson } from "@yuksalish/contracts";
import { formatRussianDateTime } from "./date-time-format";
import { EmployeeAvatar } from "./EmployeeAvatar";
import { ProfileAvatar } from "./ProfileAvatar";
import { messageDetailsLeaveDelay, messageDetailsPositioning } from "./message-details-popover";
import { loadMessageReadReceipts } from "./workspace-api";
import { Popover } from "./workspace-motion";
import "./message-read-receipts.css";

export function MessageReadReceipts({ token, chatId, messageId, people }: {
  readonly token: string;
  readonly chatId: string;
  readonly messageId: string;
  readonly people: readonly WorkspacePerson[];
}) {
  const [readers, setReaders] = useState<readonly MessageReadReceipt[]>();
  const [failed, setFailed] = useState(false);
  const peopleById = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);

  useEffect(() => {
    const controller = new AbortController();
    void loadMessageReadReceipts(token, chatId, messageId, controller.signal).then((result) => {
      if (!controller.signal.aborted) setReaders(result);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [token, chatId, messageId]);

  const avatar = (reader: MessageReadReceipt, size: 20 | 28) => {
    const person = peopleById.get(reader.userId);
    return person ? <ProfileAvatar person={person} token={token} size={size} />
      : <EmployeeAvatar name={reader.name} size={size} color="colorful" />;
  };

  return <Popover openOnHover mouseLeaveDelay={messageDetailsLeaveDelay} positioning={messageDetailsPositioning}>
    <PopoverTrigger disableButtonEnhancement>
      <Button className="message-read-receipts-trigger" appearance="subtle" icon={<CheckCheck size={20} />}
        aria-label={readers ? `Кто прочитал · ${readers.length}` : "Кто прочитал"}>
        <span className="message-read-receipts-label">{readers ? `Прочитали · ${readers.length}` : "Кто прочитал"}</span>
        {readers && readers.length > 0 ? <span className="message-read-receipts-avatars" aria-hidden="true">
          {readers.slice(0, 3).map((reader) => <span key={reader.userId}>{avatar(reader, 20)}</span>)}
        </span> : null}
      </Button>
    </PopoverTrigger>
    <PopoverSurface className="message-read-receipts-popover" aria-label="Кто прочитал сообщение"
      onPointerDown={(event) => event.stopPropagation()}>
      {failed ? <p className="message-read-receipts-note" role="alert">Не удалось загрузить список.</p>
        : readers === undefined ? <p className="message-read-receipts-note" role="status">Загружаем…</p>
        : !readers.length ? <p className="message-read-receipts-note">Пока никто не прочитал.</p>
        : <ul className="message-read-receipts-list" aria-label="Прочитавшие сотрудники" tabIndex={0}>
          {readers.map((reader) => <li key={reader.userId}>
            {avatar(reader, 28)}
            <span className="message-read-receipts-person">
              <strong>{reader.name}</strong>
              <time dateTime={reader.readAt}>{formatRussianDateTime(new Date(reader.readAt), {
                day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
              })}</time>
            </span>
          </li>)}
        </ul>}
    </PopoverSurface>
  </Popover>;
}
