import type { ComponentPropsWithoutRef } from "react";

/** Identifies the section for tests and scoped styles; headings carry no artwork. */
export type SectionHeaderMotif = "tasks" | "employees" | "absences" | "notifications" | "hr" | "calendar" | "trips"
  | "team" | "telegram" | "feed" | "messages" | "payments" | "zoom" | "members";

type Props = ComponentPropsWithoutRef<"header"> & { readonly motif: SectionHeaderMotif };

export function WorkspaceSectionHeader({ motif, className = "", children, ...props }: Props) {
  return <header {...props} className={`ws-section-header ${className}`} data-header-motif={motif}>{children}</header>;
}
