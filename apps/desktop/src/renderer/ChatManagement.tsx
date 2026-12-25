import { useInterfaceMessages } from "./useInterfaceLocale";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { useState } from "react";
import type {
  ChatMember,
  ChatAvatarIconKey,
  ChatPermissions,
  ChatSummary,
  CreateChatInput,
  WorkspacePerson,
  WorkspaceDepartment,
} from "@yuksalish/contracts";
import {
  Button,
  Checkbox,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Switch,
  Textarea,
} from "@fluentui/react-components";
import { Input } from "./WorkspaceInput";
import { Dismiss24Regular, PeopleTeam24Regular, Sparkle24Regular } from "@fluentui/react-icons";
import { WorkspaceDialog as Dialog } from "./WorkspaceDialog";
import { WorkspaceSelect as Select } from "./WorkspaceSelect";
import { EmployeeProfileLink } from "./EmployeeProfileLink";
import { ProfileAvatar } from "./ProfileAvatar";
import { EmployeeScopeSwitch } from "./EmployeeScopeSwitch";
import { employeeScope, type EmployeeScope } from "./employee-scope";
import { ChatIconPicker } from "./ChatAvatar";

export interface ChatActions {
  readonly setAvatar?: (id: string, key: ChatAvatarIconKey | null) => Promise<ChatSummary>;
  readonly create: (input: CreateChatInput) => Promise<ChatSummary>;
  readonly update: (
    id: string,
    title: string,
    description: string,
  ) => Promise<ChatSummary>;
  readonly add: (id: string, ids: readonly string[], showHistory: boolean) => Promise<ChatSummary>;
  readonly setMember: (id: string, member: ChatMember) => Promise<ChatSummary>;
  readonly remove: (id: string, userId: string) => Promise<void>;
  readonly transfer: (id: string, userId: string) => Promise<ChatSummary>;
  readonly delete: (id: string) => Promise<void>;
  readonly dismiss?: (id: string) => Promise<void>;
}

const permissionLabels: Record<keyof ChatPermissions, string> = {
  sendMessages: "Отправлять сообщения",
  uploadFiles: "Прикреплять файлы",
  inviteMembers: "Добавлять сотрудников",
  manageMembers: "Исключать участников",
  editInfo: "Менять название и описание",
  manageMessages: "Удалять чужие сообщения",
};
const adminPermissions: ChatPermissions = {
  sendMessages: true,
  uploadFiles: true,
  inviteMembers: true,
  manageMembers: true,
  editInfo: true,
  manageMessages: true,
};
const memberPermissions: ChatPermissions = {
  ...adminPermissions,
  inviteMembers: false,
  manageMembers: false,
  editInfo: false,
};
const roleLabels = {
  owner: "Владелец",
  moderator: "Администратор",
  member: "Участник",
};

function PeoplePicker({
  token,
  people,
  departments,
  selected,
  onChange,
  single = false,
  disabled = false,
}: {
  readonly token: string;
  readonly people: readonly WorkspacePerson[];
  readonly departments?: readonly WorkspaceDepartment[];
  readonly selected: readonly string[];
  readonly onChange: (ids: readonly string[]) => void;
  readonly single?: boolean;
  readonly disabled?: boolean;
}) {
  const interfaceMessage = useInterfaceMessages();
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<EmployeeScope>("central");
  const found = people.filter((person) =>
    (!departments || employeeScope(person.departmentId, departments) === scope)
    && `${person.name} ${person.jobTitle ?? ""}`
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  return (
    <div className="chat-people-picker">
      {departments ? <EmployeeScopeSwitch value={scope} onChange={setScope} label="Группа сотрудников для чата" /> : null}
      <Input
        aria-label="Найти сотрудника"
        placeholder="Имя или должность"
        value={query}
        onChange={(_, data) => setQuery(data.value)}
      />
      <div className="chat-people-options">
        {found.map((person) => (
          <button
            type="button"
            key={person.id}
            className="chat-person-option"
            aria-label={person.name}
            aria-pressed={selected.includes(person.id)}
            disabled={disabled}
            onClick={() => onChange(
              selected.includes(person.id)
                ? selected.filter((id) => id !== person.id)
                : single ? [person.id] : [...selected, person.id],
            )}
          >
            <span className="chat-person-identity">
              <ProfileAvatar person={person} token={token} size={36} />
              <span>
                <strong translate="no">{person.name}</strong>
                <small>{person.jobTitle || "Сотрудник"}</small>
              </span>
            </span>
          </button>
        ))}
        {!found.length && <p className="muted">Сотрудники не найдены</p>}
      </div>
      <small>{interfaceMessage("Выбрано: {0}", [selected.length])}</small>
    </div>
  );
}

function MemberEditor({
  member,
  name,
  busy,
  onSave,
  onCancel,
}: {
  readonly member: ChatMember;
  readonly name: string;
  readonly busy: boolean;
  readonly onSave: (member: ChatMember) => void;
  readonly onCancel: () => void;
}) {
  const interfaceMessage = useInterfaceMessages();
  const [draft, setDraft] = useState(member);
  return (
    <div
      className="chat-member-editor"
      role="region"
      aria-label={interfaceMessage("Права: {0}", [name])}
    >
      <Field label="Роль в группе">
        <Select
          value={draft.role}
          disabled={busy}
          onChange={(event) =>
            setDraft({
              ...draft,
              role: event.target.value as "moderator" | "member",
              permissions:
                event.target.value === "moderator"
                  ? adminPermissions
                  : memberPermissions,
            })
          }
        >
          <option value="member">Участник</option>
          <option value="moderator">Администратор</option>
        </Select>
      </Field>
      <p className="muted">
        Права действуют только в этой группе. Назначать роли и передавать
        владение может только владелец. Закреплять сообщения могут все участники группы.
      </p>
      {(Object.keys(permissionLabels) as (keyof ChatPermissions)[]).map(
        (key) => (
          <Checkbox
            key={key}
            disabled={
              busy || (key === "uploadFiles" && !draft.permissions.sendMessages)
            }
            label={permissionLabels[key]}
            checked={draft.permissions[key]}
            onChange={(_, data) =>
              setDraft({
                ...draft,
                permissions: {
                  ...draft.permissions,
                  [key]: !!data.checked,
                  ...(key === "sendMessages" && !data.checked
                    ? { uploadFiles: false }
                    : {}),
                },
              })
            }
          />
        ),
      )}
      <div className="chat-dialog-actions">
        <Button
          appearance="primary"
          disabled={busy}
          onClick={() => onSave(draft)}
        >
          Сохранить права
        </Button>
        <Button disabled={busy} onClick={onCancel}>
          Отмена
        </Button>
      </div>
    </div>
  );
}

export function ChatManagement({
  token,
  chat,
  currentUserId,
  people,
  departments,
  actions,
  onClose,
  onCreated,
  onRequestDelete,
  onRequestLeave,
  allowDelete = false,
}: {
  readonly token: string;
  readonly chat?: ChatSummary;
  readonly currentUserId: string;
  readonly people: readonly WorkspacePerson[];
  readonly departments?: readonly WorkspaceDepartment[];
  readonly actions: ChatActions;
  readonly onClose: () => void;
  readonly onCreated: (chat: ChatSummary) => void;
  readonly onRequestDelete?: (chat: ChatSummary) => void;
  readonly onRequestLeave?: (chat: ChatSummary) => void;
  readonly allowDelete?: boolean;
}) {
  const interfaceMessage = useInterfaceMessages();
  const [title, setTitle] = useState(chat?.title ?? "");
  const [description, setDescription] = useState(chat?.description ?? "");
  const [avatarIconKey, setAvatarIconKey] = useState<ChatAvatarIconKey>("team");
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [editing, setEditing] = useState<string>();
  const [confirmation, setConfirmation] = useState<{
    type: "remove" | "transfer";
    userId: string;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isOwner = chat?.ownerId === currentUserId;
  const isGroup = chat?.kind === "group";
  const canAdd = isGroup ? chat.permissions.inviteMembers : Boolean(chat?.canAddMembers);
  const canRemove = (member: ChatMember) => member.userId !== currentUserId && (isGroup
    ? member.role !== "owner" && chat.permissions.manageMembers && (member.role === "member" || isOwner)
    : Boolean(chat?.canRemoveMembers));
  const isUserManagedChat = Boolean(chat && !chat.contextType && (chat.kind === "direct" || chat.kind === "group"));
  const personName = (id: string) =>
    people.find((person) => person.id === id)?.name ?? "Сотрудник";
  const personFor = (id: string) => people.find((person) => person.id === id);
  const run = async (
    operation: () => Promise<unknown>,
    complete?: () => void,
  ) => {
    setBusy(true);
    setError("");
    try {
      await operation();
      complete?.();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Не удалось сохранить изменения",
      );
    } finally {
      setBusy(false);
    }
  };
  const eligible = people.filter(
    (person) =>
      person.id !== currentUserId &&
      !chat?.members.some((member) => member.userId === person.id),
  );
  return (
    <Dialog
      open
      onOpenChange={(_, data) => {
        if (!data.open && !busy) onClose();
      }}
    >
      <DialogSurface className="chat-settings-dialog">
        <DialogBody>
          <DialogTitle action={<Button appearance="subtle" icon={<Dismiss24Regular />} aria-label="Закрыть окно группы" disabled={busy} onClick={onClose} />}>
            {chat
              ? isGroup
                ? "Управление группой"
                : "Участники чата"
              : "Новая группа"}
          </DialogTitle>
          <DialogContent className="chat-settings-content">
            {error && (
              <WorkspaceNotice tone="error" role="alert" className="inline-error">
                {error}
              </WorkspaceNotice>
            )}
            {!chat && (
              <div className="chat-create-intro">
                <span className="chat-create-icon" aria-hidden="true"><PeopleTeam24Regular /></span>
                <div>
                  <span className="chat-create-kicker"><Sparkle24Regular /> Новая команда</span>
                  <strong>Соберите рабочую группу</strong>
                  <p>Вы станете владельцем, а переписку увидят только выбранные сотрудники.</p>
                </div>
              </div>
            )}
            {(isGroup || !chat) && (
              <>
                {!chat && <Field label="Иконка группы"><ChatIconPicker value={avatarIconKey} onChange={setAvatarIconKey} disabled={busy} /></Field>}
                <Field label="Название группы" required>
                  <Input
                    maxLength={240}
                    value={title}
                    disabled={busy || (!!chat && !chat.permissions.editInfo)}
                    onChange={(_, data) => setTitle(data.value)}
                  />
                </Field>
                <Field label="Описание группы">
                  <Textarea
                    maxLength={4000}
                    resize="vertical"
                    value={description}
                    disabled={busy || (!!chat && !chat.permissions.editInfo)}
                    onChange={(_, data) => setDescription(data.value)}
                  />
                </Field>
                {chat?.permissions.editInfo && (
                  <Button
                    disabled={busy || !title.trim()}
                    onClick={() =>
                      void run(() =>
                        actions.update(chat.id, title.trim(), description),
                      )
                    }
                  >
                    Сохранить описание
                  </Button>
                )}
              </>
            )}
            {chat && (
              <section
                className="chat-members-section"
                aria-label="Участники группы"
              >
                <h3>{interfaceMessage("Участники · {0}", [chat.members.length])}</h3>
                {chat.members.map((member) => (
                  <div className="chat-member" key={member.userId}>
                    <div className="chat-member-heading">
                      <EmployeeProfileLink userId={member.userId} personName={personName(member.userId)}>
                        {personFor(member.userId) ? (
                          <ProfileAvatar person={personFor(member.userId)!} token={token} size={32} />
                        ) : (
                          <span className="chat-member-avatar-fallback" aria-hidden="true" />
                        )}
                      </EmployeeProfileLink>
                      <EmployeeProfileLink userId={member.userId} personName={personName(member.userId)}>
                      <div>
                        <strong>{personName(member.userId)}</strong>
                        <small>
                          {roleLabels[member.role]}
                          {member.permissions.sendMessages
                            ? ""
                            : " · Только чтение"}
                        </small>
                      </div>
                      </EmployeeProfileLink>
                      <div className="chat-member-actions">
                        {isGroup &&
                          isOwner &&
                          member.userId !== currentUserId && (
                            <Button
                              size="small"
                              disabled={busy}
                              aria-label={interfaceMessage("Права: {0}", [personName(member.userId)])}
                              onClick={() => setEditing(member.userId)}
                            >
                              Права
                            </Button>
                          )}
                        {canRemove(member) && (
                            <Button
                              size="small"
                              disabled={busy}
                              onClick={() =>
                                setConfirmation({
                                  type: "remove",
                                  userId: member.userId,
                                })
                              }
                            >
                              Исключить
                            </Button>
                          )}
                      </div>
                    </div>
                    {editing === member.userId && isOwner && (
                      <>
                        <MemberEditor
                          key={JSON.stringify(member)}
                          member={member}
                          name={personName(member.userId)}
                          busy={busy}
                          onCancel={() => setEditing(undefined)}
                          onSave={(updated) =>
                            void run(
                              () => actions.setMember(chat.id, updated),
                              () => setEditing(undefined),
                            )
                          }
                        />
                        <Button
                          appearance="subtle"
                          disabled={busy}
                          onClick={() =>
                            setConfirmation({
                              type: "transfer",
                              userId: member.userId,
                            })
                          }
                        >
                          Передать владение группой
                        </Button>
                      </>
                    )}
                  </div>
                ))}
              </section>
            )}
            {(!chat || canAdd) && (
              <section>
                <h3>{chat ? "Добавить сотрудников" : "Сотрудники"}</h3>
                {chat && !isGroup ? <p className="muted">Новый участник увидит только этот чат. Права в самой задаче, поездке, проекте или заявке не изменятся.</p> : null}
                <PeoplePicker
                  token={token}
                  people={eligible}
                  departments={departments}
                  selected={selected}
                  onChange={setSelected}
                  disabled={busy}
                />
                {chat && <div className="chat-history-choice">
                  <Switch checked={showHistory} disabled={busy} label="Показывать новым участникам предыдущую историю" onChange={(_, data) => setShowHistory(data.checked)} />
                  <p className="muted">{showHistory ? "Они увидят и прежние сообщения и вложения." : "Они увидят только сообщения, отправленные после добавления."}</p>
                </div>}
                {chat && (
                  <Button
                    disabled={busy || !selected.length}
                    onClick={() =>
                      void run(
                        () => actions.add(chat.id, selected, showHistory),
                        () => { setSelected([]); setShowHistory(false); },
                      )
                    }
                  >
                    Добавить выбранных
                  </Button>
                )}
              </section>
            )}
            {confirmation && chat && (
              <div className="chat-confirmation" role="alert">
                <p>
                  {confirmation.type === "transfer"
                    ? interfaceMessage("Передать владение сотруднику {0}? Вы станете администратором и больше не сможете назначать права.", [personName(confirmation.userId)])
                    : interfaceMessage("{0} потеряет доступ к переписке и файлам группы. Продолжить?", [personName(confirmation.userId)])}
                </p>
                <Button
                  disabled={busy}
                  appearance="primary"
                  onClick={() =>
                    void run(
                      () =>
                        confirmation.type === "transfer"
                          ? actions.transfer(chat.id, confirmation.userId)
                          : actions.remove(chat.id, confirmation.userId),
                      () => {
                        if (
                          confirmation.type === "remove" &&
                          confirmation.userId === currentUserId
                        )
                          onClose();
                        setConfirmation(undefined);
                      },
                    )
                  }
                >
                  Подтвердить
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => setConfirmation(undefined)}
                >
                  Отмена
                </Button>
              </div>
            )}
            <div className="chat-dialog-actions">
              {chat && isUserManagedChat && onRequestDelete && (isGroup ? chat.canDelete : allowDelete) ? (
                <Button appearance="primary" disabled={busy} onClick={() => onRequestDelete(chat)}>
                  {isGroup ? "Удалить группу" : "Удалить чат"}
                </Button>
              ) : null}
              {chat && isGroup && onRequestLeave ? (
                <Button disabled={busy || (isOwner && chat.members.length < 2)} onClick={() => onRequestLeave(chat)}>
                  Выйти из группы
                </Button>
              ) : null}
              {!chat && (
                <Button
                  appearance="primary"
                  disabled={
                    busy ||
                    !selected.length ||
                    !title.trim()
                  }
                  onClick={() =>
                    void run(async () => {
                      const created = await actions.create({
                        kind: "group",
                        avatarIconKey,
                        title: title.trim(),
                        description,
                        memberIds: selected,
                      });
                      onCreated(created);
                    })
                  }
                >
                  {busy ? "Создаём…" : "Создать группу"}
                </Button>
              )}
            </div>
            {chat && isGroup && isOwner && chat.members.length < 2 ? <p className="chat-leave-hint muted">Чтобы выйти, сначала добавьте участника, которому можно передать владение.</p> : null}
          </DialogContent>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
