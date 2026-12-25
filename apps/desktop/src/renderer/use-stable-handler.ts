import { useCallback, useInsertionEffect, useRef } from "react";

/** Keep one function identity while always calling the latest handler. For events and async work, not for render. */
export function useStableHandler<Args extends unknown[], Result>(handler: (...args: Args) => Result): (...args: Args) => Result;
export function useStableHandler<Args extends unknown[], Result>(handler: ((...args: Args) => Result) | undefined): ((...args: Args) => Result) | undefined;
export function useStableHandler<Args extends unknown[], Result>(handler: ((...args: Args) => Result) | undefined) {
  const latest = useRef(handler);
  useInsertionEffect(() => { latest.current = handler; });
  const stable = useCallback((...args: Args) => latest.current!(...args), []);
  return handler ? stable : undefined;
}
