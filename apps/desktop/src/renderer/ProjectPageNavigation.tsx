import { Button } from "@fluentui/react-components";
import { ArrowLeft20Regular, ArrowRight20Regular } from "@fluentui/react-icons";
import type { ProjectHubPagination } from "@yuksalish/contracts";

export function ProjectPageNavigation({page, busy = false, label, onChange}: {
  readonly page: ProjectHubPagination;
  readonly busy?: boolean;
  readonly label: string;
  readonly onChange: (offset: number) => void;
}) {
  return <nav className="project-page-navigation" aria-label={label}>
    <span aria-live="polite">{page.total ? `${page.offset + 1}–${Math.min(page.offset + page.limit, page.total)} из ${page.total}` : "0 проектов"}</span>
    <div><Button appearance="subtle" shape="circular" className="ws-navigation-arrow" icon={<ArrowLeft20Regular />} aria-label={`${label}: предыдущие 15`} disabled={busy || page.offset === 0} onClick={() => onChange(Math.max(0, page.offset - page.limit))} />
      <Button appearance="subtle" shape="circular" className="ws-navigation-arrow" icon={<ArrowRight20Regular />} aria-label={`${label}: следующие 15`} disabled={busy || !page.hasMore} onClick={() => onChange(page.offset + page.limit)} /></div>
  </nav>;
}
