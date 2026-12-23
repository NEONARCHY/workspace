import { useEffect, useMemo, useRef, useState } from "react";
import { Button, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Spinner } from "@fluentui/react-components";
import { ArrowDownload20Regular } from "@fluentui/react-icons";
import type { WorkItemFile, WorkItemFilesPage } from "@yuksalish/contracts";
import { downloadBlob } from "./download-blob";
import { useInterfaceMessages } from "./useInterfaceLocale";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { WorkspaceFileDropzone } from "./WorkspaceFileDropzone";
import { WorkspaceNotice } from "./WorkspaceNotice";
import { ApiHttpError, downloadWorkItemFile, loadWorkItemFiles, uploadWorkspaceAttachment } from "./workspace-api";
import type { WorkItemFileTarget } from "./work-item-file-link";

export function WorkItemFilesDialog({ token, target, onClose }: {
  readonly token: string;
  readonly target: WorkItemFileTarget;
  readonly onClose: () => void;
}) {
  const { owner, id, fileId } = target;
  const interfaceMessage = useInterfaceMessages();
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const query = useMemo(() => ({ token, owner, id, fileId, offset, revision }),
    [token, owner, id, fileId, offset, revision]);
  const [loaded, setLoaded] = useState<{
    query: typeof query;
    page?: WorkItemFilesPage;
    error?: string;
  }>();
  const loading = loaded?.query !== query;
  const page = loading ? undefined : loaded.page;
  const loadError = loading ? undefined : loaded.error;
  const [actionError, setActionError] = useState("");
  const [saved, setSaved] = useState(false);
  const [chosen, setChosen] = useState<File>();
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    void loadWorkItemFiles(query.token, query.owner, query.id, query.offset, query.fileId, controller.signal)
      .then(page => { if (!controller.signal.aborted) setLoaded({ query, page }); })
      .catch(error => {
        if (controller.signal.aborted) return;
        setLoaded({
          query,
          error: error instanceof ApiHttpError && [403, 404].includes(error.status)
            ? "Этот файл или запись недоступны." : "Не удалось загрузить список файлов.",
        });
      });
    return () => controller.abort();
  }, [query]);

  const upload = async () => {
    if (!chosen || !page?.canUpload || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setActionError("");
    setSaved(false);
    try {
      await uploadWorkspaceAttachment(token, owner, id, chosen);
      setChosen(undefined);
      setSaved(true);
      setOffset(0);
      setRevision(value => value + 1);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Не удалось прикрепить файл.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const download = async (file: WorkItemFile) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setActionError("");
    try {
      downloadBlob(await downloadWorkItemFile(token, owner, id, file.id), file.name);
    } catch {
      setActionError("Не удалось скачать файл. Проверьте доступ к записи и повторите.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return <WorkspaceDialog open onOpenChange={(_, data) => { if (!data.open && !busy) onClose(); }}>
    <DialogSurface>
      <DialogBody>
        <DialogTitle>{fileId ? "Скачать файл" : owner === "task" ? "Файлы задачи" : "Файлы проекта"}</DialogTitle>
        <DialogContent>
          {page ? <p translate="no">{page.title}</p> : null}
          {loading ? <Spinner size="small" label="Загружаем файлы…" /> : null}
          {loadError ? <WorkspaceNotice tone="error" role="alert" actions={
            <Button onClick={() => setRevision(value => value + 1)}>Повторить</Button>
          }>{loadError}</WorkspaceNotice> : null}
          {page?.canUpload && !fileId ? <WorkspaceFileDropzone
            label="Добавить файл"
            actionLabel="Выбрать файл"
            hint="До 25 МБ для обычного файла"
            files={chosen ? [chosen] : []}
            disabled={busy || loading}
            onFiles={files => { setChosen(files[0]); setSaved(false); setActionError(""); }}
          /> : null}
          {actionError ? <WorkspaceNotice tone="error" role="alert">{actionError}</WorkspaceNotice> : null}
          {saved ? <WorkspaceNotice tone="success" role="status">Файл прикреплён.</WorkspaceNotice> : null}
          {page?.items.length ? <ul>
            {page.items.map(file => <li key={file.id}><Button
              appearance="subtle"
              icon={<ArrowDownload20Regular />}
              aria-label={interfaceMessage("Скачать {0}", [file.name])}
              disabled={busy || loading}
              onClick={() => void download(file)}
            ><span translate="no">{file.name}</span></Button></li>)}
          </ul> : page && !loading ? <p>Файлов пока нет.</p> : null}
          {offset > 0 && !loadError ? <Button size="small" disabled={busy || loading}
            onClick={() => setOffset(Math.max(0, offset - 50))}>Назад</Button> : null}
          {page?.nextOffset != null ? <Button size="small" disabled={busy || loading}
            onClick={() => { if (page.nextOffset != null) setOffset(page.nextOffset); }}>Дальше</Button> : null}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={onClose}>Закрыть</Button>
          {page?.canUpload && !fileId ? <Button appearance="primary" disabled={!chosen || busy || loading}
            onClick={() => void upload()}>Прикрепить файл</Button> : null}
        </DialogActions>
      </DialogBody>
    </DialogSurface>
  </WorkspaceDialog>;
}
