import { useInterfaceMessages } from "./useInterfaceLocale";
import type { HTMLAttributes, ReactNode } from "react";
import { Button } from "@fluentui/react-components";
import { useSpatialRecordHandoff } from "./spatial-record-handoff";
import { PROGRESSIVE_BATCH_SIZE, useProgressiveList } from "./useProgressiveList";
import "./progressive-record-list.css";

type ProgressiveRecordListProps<T> = Omit<HTMLAttributes<HTMLDivElement>, "children"> & {
  readonly items: readonly T[];
  readonly resetKey: string;
  readonly focusSelector: string;
  readonly boardLane?: string;
  readonly empty?: ReactNode;
  readonly children: (item: T) => ReactNode;
};

export function ProgressiveRecordList<T extends { readonly id: string }>({
  items, resetKey, focusSelector, boardLane, empty, children, ...props
}: ProgressiveRecordListProps<T>) {
  const interfaceMessage = useInterfaceMessages();
  const handoffId = useSpatialRecordHandoff(boardLane);
  const retainedIndex = handoffId ? items.findIndex((item) => item.id === handoffId) : -1;
  const { stream, sentinel, shown, hasMore, loadMore } = useProgressiveList(
    items.length, resetKey, focusSelector, PROGRESSIVE_BATCH_SIZE, { retainedIndex, useAncestorScroll: true },
  );
  if (items.length === 0) return <div {...props} ref={stream}>{empty}</div>;

  const records = items.slice(0, shown);
  const handoff = retainedIndex >= shown ? items[retainedIndex] : undefined;
  const rendered = handoff ? [...records, handoff] : records;
  return <div {...props} ref={stream}>
    {rendered.map(children)}
    {hasMore ? <div className="progressive-record-footer" ref={sentinel}>
      <span aria-live="polite">{interfaceMessage("Показано {0} из {1}", [rendered.length, items.length])}</span>
      <Button size="small" appearance="subtle" onClick={() => loadMore(true)}>
        {interfaceMessage("Показать ещё {0}", [Math.min(PROGRESSIVE_BATCH_SIZE, items.length - shown)])}
      </Button>
    </div> : null}
  </div>;
}
