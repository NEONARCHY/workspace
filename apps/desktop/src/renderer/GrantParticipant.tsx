import type { WorkspacePerson } from "@yuksalish/contracts";
import { EmployeeProfileLink } from "./EmployeeProfileLink";
import { TaskPersonAvatar } from "./TaskPersonAvatar";

export function GrantParticipant({ person, fallbackName, label, token, size = 32 }: {
  readonly person?: WorkspacePerson;
  readonly fallbackName?: string;
  readonly label: string;
  readonly token: string;
  readonly size?: 28 | 32 | 48;
}) {
  const name = person?.name ?? fallbackName ?? "Сотрудник недоступен";
  return <EmployeeProfileLink userId={person?.id} personName={name} className="grant-participant">
    <TaskPersonAvatar person={person} fallbackName={name} token={token} size={size} />
    <span><small>{label}</small><strong>{name}</strong></span>
  </EmployeeProfileLink>;
}
