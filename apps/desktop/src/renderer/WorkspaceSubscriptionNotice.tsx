import { WorkspaceNotice } from "./WorkspaceNotice";
import { useWorkspaceRuntime } from "./workspace-runtime-provider";
import { isSaasBuild, runtimeReadOnly, subscriptionReadOnlyMessage } from "./workspace-runtime";

export function WorkspaceSubscriptionNotice() {
  const state = useWorkspaceRuntime();
  if (!isSaasBuild() || !runtimeReadOnly(state)) return null;
  return <WorkspaceNotice tone="warning" className="workspace-feedback" role="status">
    {state.error ? "Не удалось проверить подписку. Доступен просмотр и скачивание существующих файлов; изменения приостановлены до восстановления связи." : subscriptionReadOnlyMessage}
  </WorkspaceNotice>;
}
