import { Avatar } from "@fluentui/react-components";
import { useEffect, useState } from "react";
import type { WorkspacePerson } from "@yuksalish/contracts";
import { loadProfileAvatar } from "./workspace-api";
import { employeeInitials } from "./employee-display-name";

type AvatarPerson = Pick<WorkspacePerson, "id" | "name" | "avatarVersion">;
type AvatarSize = 16 | 20 | 24 | 28 | 32 | 36 | 40 | 48 | 56 | 64 | 72 | 96 | 120 | 128;
type AvatarListener = (url: string | undefined) => void;
type AvatarEntry = {
  listeners: Set<AvatarListener>;
  url?: string;
  idleTimer?: number;
};

const avatarCache = new Map<string, AvatarEntry>();
const idleAvatars = new Set<string>();
const maxIdleAvatars = 48;
const avatarIdleMs = 30_000;
const avatarChangedEvent = "yuksalish:profile-avatar-changed";
const avatarChangeListeners = new Map<string, Set<(version: string) => void>>();

export function notifyProfileAvatarChanged(userId: string, avatarVersion: string) {
  window.dispatchEvent(new CustomEvent(avatarChangedEvent, { detail: { userId, avatarVersion } }));
}

function handleAvatarChange(event: Event) {
  const detail = (event as CustomEvent<{ userId: string; avatarVersion: string }>).detail;
  if (typeof detail?.avatarVersion !== "string") return;
  avatarChangeListeners.get(detail.userId)?.forEach((listener) => listener(detail.avatarVersion));
}

function subscribeToAvatarChanges(userId: string, listener: (version: string) => void) {
  if (avatarChangeListeners.size === 0) window.addEventListener(avatarChangedEvent, handleAvatarChange);
  const listeners = avatarChangeListeners.get(userId) ?? new Set();
  avatarChangeListeners.set(userId, listeners);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) avatarChangeListeners.delete(userId);
    if (avatarChangeListeners.size === 0) window.removeEventListener(avatarChangedEvent, handleAvatarChange);
  };
}

function removeIdleAvatar(key: string) {
  const entry = avatarCache.get(key);
  if (!entry || entry.listeners.size > 0) return;
  window.clearTimeout(entry.idleTimer);
  avatarCache.delete(key);
  idleAvatars.delete(key);
  if (entry.url) URL.revokeObjectURL(entry.url);
}

function subscribeToAvatar(key: string, token: string, userId: string, version: string, listener: AvatarListener) {
  let entry = avatarCache.get(key);
  if (!entry) {
    const pending: AvatarEntry = { listeners: new Set() };
    avatarCache.set(key, pending);
    entry = pending;
    void loadProfileAvatar(token, userId, version).then((blob) => {
      // A request that outlived every consumer never allocates an object URL.
      if (pending.listeners.size === 0) {
        avatarCache.delete(key);
        return;
      }
      pending.url = URL.createObjectURL(blob);
      pending.listeners.forEach((notify) => notify(pending.url));
    }).catch(() => {
      // A future mount can retry. Existing avatars keep their initials.
      avatarCache.delete(key);
    });
  }
  const subscribed = entry;
  idleAvatars.delete(key);
  window.clearTimeout(subscribed.idleTimer);
  subscribed.listeners.add(listener);
  listener(subscribed.url);
  return () => {
    subscribed.listeners.delete(listener);
    if (subscribed.listeners.size > 0 || !subscribed.url) return;
    idleAvatars.add(key);
    subscribed.idleTimer = window.setTimeout(() => removeIdleAvatar(key), avatarIdleMs);
    if (idleAvatars.size > maxIdleAvatars) {
      const oldest = idleAvatars.values().next().value;
      if (oldest !== undefined) removeIdleAvatar(oldest);
    }
  };
}

export function ProfileAvatar({ person, token, size, "aria-hidden": ariaHidden }: {
  readonly person: AvatarPerson;
  readonly token?: string;
  readonly size: AvatarSize;
  readonly "aria-hidden"?: boolean;
}) {
  const [changed, setChanged] = useState<{ userId: string; baseVersion: AvatarPerson["avatarVersion"]; version: string }>();
  useEffect(() => subscribeToAvatarChanges(person.id, (version) => {
    setChanged({ userId: person.id, baseVersion: person.avatarVersion, version });
  }), [person.id, person.avatarVersion]);
  const version = changed?.userId === person.id && changed.baseVersion === person.avatarVersion
    ? changed.version : person.avatarVersion;
  if (!version || !token) return <Avatar name={person.name} initials={employeeInitials(person.name)} size={size} color="colorful" aria-hidden={ariaHidden} />;
  const cacheKey = JSON.stringify([token, person.id, version]);
  return <LoadedProfileAvatar key={cacheKey} person={person} version={version} token={token} size={size} cacheKey={cacheKey} aria-hidden={ariaHidden} />;
}

function LoadedProfileAvatar({ person, version, token, size, cacheKey, "aria-hidden": ariaHidden }: {
  readonly person: AvatarPerson;
  readonly version: string;
  readonly token: string;
  readonly size: AvatarSize;
  readonly cacheKey: string;
  readonly "aria-hidden"?: boolean;
}) {
  const [url, setUrl] = useState(() => avatarCache.get(cacheKey)?.url);
  useEffect(() => subscribeToAvatar(cacheKey, token, person.id, version, setUrl),
    [cacheKey, version, person.id, token]);
  return <Avatar name={person.name} initials={employeeInitials(person.name)} size={size} color="colorful" image={url ? { src: url } : undefined} aria-hidden={ariaHidden} />;
}
