import type { WorkItemFileOwner } from "@yuksalish/contracts";

export interface WorkItemFileTarget {
  readonly owner: WorkItemFileOwner;
  readonly id: string;
  readonly fileId?: string;
}

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function workItemFileLink(hash: string): WorkItemFileTarget | undefined {
  const params = new URLSearchParams(hash.slice(1));
  const [operation] = params.getAll("workspaceFiles");
  const [owner] = params.getAll("ownerType");
  const [id] = params.getAll("ownerId");
  const [fileId] = params.getAll("fileId");
  if (
    (owner === "task" || owner === "project") && id && uuid.test(id)
    && params.getAll("workspaceFiles").length === 1 && params.getAll("ownerType").length === 1
    && params.getAll("ownerId").length === 1
  ) {
    if (operation === "upload" && !params.has("fileId")) return { owner, id };
    if (operation === "download" && fileId && uuid.test(fileId) && params.getAll("fileId").length === 1) {
      return { owner, id, fileId };
    }
  }
  return undefined;
}
