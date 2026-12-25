import type { PopoverProps } from "@fluentui/react-components";

/** Side lists of the message menu ("Реакции", "Прочитали") open beside it, never inside its scroll area. */
export const messageDetailsPositioning = {
  position: "after", align: "end", offset: 6, overflowBoundaryPadding: 8,
  fallbackPositions: ["before", "below", "above"],
} satisfies PopoverProps["positioning"];

/** Long enough to cross the gap, short enough that two lists never overlap. */
export const messageDetailsLeaveDelay = 140;
