import { useInterfaceMessages } from "./useInterfaceLocale";
import { Tooltip } from "@fluentui/react-components";
import { Alert24Regular } from "@fluentui/react-icons";

export function NotificationBell({ unreadCount, active, onOpen }: {
  readonly unreadCount: number;
  readonly active: boolean;
  readonly onOpen: () => void;
}) {
  const interfaceMessage = useInterfaceMessages();
  const unread = unreadCount > 0;
  const label = unread ? interfaceMessage("Уведомления: непрочитанных {0}", [unreadCount]) : "Уведомления";
  return <div className="notification-bell-wrap">
    <Tooltip content={label} relationship="description">
      <button type="button" className="notification-bell" aria-label="Уведомления" aria-description={label} aria-pressed={active}
        data-unread={unread ? "true" : undefined} onClick={onOpen}>
        <span className="notification-bell-icon" aria-hidden="true"><Alert24Regular /></span>
        {unread && <span className="notification-bell-dot" aria-hidden="true" />}
      </button>
    </Tooltip>
  </div>;
}
