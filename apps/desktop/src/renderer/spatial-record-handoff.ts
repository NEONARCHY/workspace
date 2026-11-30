import { createContext, useContext } from "react";

export type SpatialRecordDestination = { readonly id: string; readonly lane: string };

export const SpatialRecordHandoffContext = createContext<{
  pending: SpatialRecordDestination | null;
  focused: SpatialRecordDestination | null;
} | null>(null);

export function useSpatialRecordHandoff(lane: string | undefined) {
  const handoff = useContext(SpatialRecordHandoffContext);
  if (lane === undefined) return undefined;
  if (handoff?.pending?.lane === lane) return handoff.pending.id;
  if (handoff?.focused?.lane === lane) return handoff.focused.id;
  return undefined;
}
