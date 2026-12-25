import { useInterfaceMessages } from "./useInterfaceLocale";
import { Button, PopoverSurface, PopoverTrigger } from "@fluentui/react-components";
import { Building20Regular, ChatHelp20Regular, ChevronDown16Regular, MailInbox20Regular, Mail20Regular, Person20Regular, PlugConnected20Regular, Settings20Regular, SignOut20Regular } from "@fluentui/react-icons";
import { useState } from "react";
import type { WorkspacePerson } from "@yuksalish/contracts";
import { ProfileAvatar } from "./ProfileAvatar";
import { ReleaseHistoryDialog } from "./ReleaseHistoryDialog";
import { AdminModeControl, useAdministratorMode } from "./AdminModeToggle";
import { MessageExternalLink as ExternalLink } from "./MessageExternalLink";
import { Popover } from "./workspace-motion";

interface WorkspaceIdentityProps {
  readonly person: WorkspacePerson;
  readonly token: string;
  readonly adminModeEnabled?: boolean | null;
  readonly ownerConsoleUrl?: string | null;
  readonly onProfile?: () => void;
  readonly onSupport: () => void;
  readonly onLeadershipSuggestions?: () => void;
  readonly supportMode: "support" | "inbox";
  readonly supportIndicator?: "positive" | "negative" | null;
  readonly supportUnreadCount?: number;
  readonly onSettings: () => void;
  readonly onLogout: () => void;
}

export function WorkspaceIdentity({ person, token, adminModeEnabled, ownerConsoleUrl, onProfile, onSupport, onLeadershipSuggestions, supportMode, supportIndicator, supportUnreadCount = 0, onSettings, onLogout }: WorkspaceIdentityProps) {
  const interfaceMessage = useInterfaceMessages();
  const [open, setOpen] = useState(false);
  // Keep pending/error state when the profile popover closes and reopens.
  const adminMode = useAdministratorMode(token, adminModeEnabled === true);
  const close = (afterClose?: () => void) => {
    setOpen(false);
    afterClose?.();
  };
  return <div className={`workspace-identity${open ? " is-open" : ""}`}>
    <Popover open={open} onOpenChange={(_event, data) => {
      setOpen(data.open);
    }} positioning="below-end" withArrow>
      <PopoverTrigger disableButtonEnhancement>
        <button className="workspace-identity-menu" type="button" aria-expanded={open} aria-label={interfaceMessage("Открыть меню профиля: {0}{1}", [person.name, supportIndicator ? interfaceMessage(". Есть {0} {1} ответов по обращениям", [supportUnreadCount || 1, supportIndicator === "negative" ? "отклонённых" : "новых"]) : ""])}>
          <ProfileAvatar person={person} token={token} size={40} />
          <span translate="no" className="workspace-identity-name">{person.name}</span>
          {supportIndicator ? <i className={`identity-support-indicator tone-${supportIndicator}`} title={supportIndicator === "negative" ? "Есть отклонённое обращение" : "Есть новый ответ по обращению"} /> : null}
          <ChevronDown16Regular />
        </button>
      </PopoverTrigger>
      <PopoverSurface className="identity-popover">
        {open ? <>
        <div className="identity-popover-profile"><span className="identity-popover-avatar"><ProfileAvatar person={person} token={token} size={48} /></span><span><h3 translate="no">{person.name}</h3><p>{person.jobTitle ?? person.role}</p></span></div>
        <div className="identity-popover-actions">
          {onProfile ? <Button appearance="subtle" icon={<Person20Regular />} onClick={() => close(onProfile)}>Профиль сотрудника</Button> : null}
          <Button appearance="subtle" icon={supportMode === "inbox" ? <MailInbox20Regular /> : <ChatHelp20Regular />} onClick={() => close(onSupport)}>
            {supportMode === "inbox" ? "Обращения" : "Поддержка"}
          </Button>
          {onLeadershipSuggestions && <Button appearance="subtle" icon={<Mail20Regular />}
            onClick={() => close(onLeadershipSuggestions)}>Предложения руководству</Button>}
          <Button appearance="subtle" icon={<Settings20Regular />} onClick={() => close(onSettings)}>Настройки</Button>
          {ownerConsoleUrl?.startsWith("https://") ? <ExternalLink href={ownerConsoleUrl} className="fui-Button identity-owner-console-link">
            <span className="fui-Button__icon" aria-hidden="true"><Building20Regular /></span>
            Управление организациями
          </ExternalLink> : null}
          {adminModeEnabled != null ? <AdminModeControl enabled={adminModeEnabled} state={adminMode} /> : null}
          <Button className="identity-signout" appearance="subtle" icon={<SignOut20Regular />} onClick={() => close(onLogout)}>Выйти</Button>
        </div>
        </> : null}
      </PopoverSurface>
    </Popover>
  </div>;
}

export function ConnectionIndicator({ detail, error, updateAvailable = false, onSwitchNetwork, switchingNetwork = false }: {
  detail: string;
  error: boolean;
  updateAvailable?: boolean;
  onSwitchNetwork?: () => void;
  switchingNetwork?: boolean;
}) {
  const interfaceMessage = useInterfaceMessages();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  return <>
    <Popover open={popoverOpen} onOpenChange={(_event, data) => setPopoverOpen(data.open)} positioning="below-end">
      <PopoverTrigger disableButtonEnhancement><button type="button" className={`connection-indicator ${error ? "has-error" : ""}`} aria-label={interfaceMessage("Подключение: {0}", [detail])} title={interfaceMessage("Подключение: {0}", [detail])} aria-expanded={popoverOpen}><PlugConnected20Regular aria-hidden="true" /><i aria-hidden="true" /><span>{detail}</span></button></PopoverTrigger>
      <PopoverSurface className="connection-popover">
        <strong>Связь с рабочим сервером</strong><p>{detail}</p>
        <small>Изменения появляются в рабочем пространстве после подтверждения сервером.</small>
        {onSwitchNetwork ? <Button appearance="subtle" disabled={switchingNetwork} onClick={() => { setPopoverOpen(false); onSwitchNetwork(); }}>
          {switchingNetwork ? "Проверяем другой канал…" : "Переключить сеть"}
        </Button> : null}
        {updateAvailable ? <Button appearance="primary" onClick={() => { setPopoverOpen(false); window.dispatchEvent(new Event("yuksalish:show-web-update")); }}>Обновить</Button> : null}
        <Button appearance="subtle" onClick={() => { setPopoverOpen(false); setHistoryOpen(true); }}>Ранние обновления</Button>
      </PopoverSurface>
    </Popover>
    <ReleaseHistoryDialog open={historyOpen} onOpenChange={setHistoryOpen} />
  </>;
}
