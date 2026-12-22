import { useInterfaceMessages } from "./useInterfaceLocale";
import { useEffect, useRef, useState } from "react";

import type { DesktopRelease, DesktopUpdatePolicy } from "@yuksalish/contracts";
import { Button } from "@fluentui/react-components";

import {
  loadDesktopReleases,
  loadDesktopUpdatePolicy,
  publishDesktopRelease,
  setMandatoryDesktopUpdate,
  stageDesktopRelease,
} from "./workspace-api";
import { workspacePlatform } from "./platform-adapter";

interface DesktopUpdateSettingsProps {
  readonly token: string;
  readonly canPublish: boolean;
}

function versionFromFile(file: File): string | null {
  return /^Yuksalish-Workspace-Setup-(\d+\.\d+\.\d+)\.exe$/.exec(file.name)?.[1] ?? null;
}

export function DesktopUpdateSettings({ token, canPublish }: DesktopUpdateSettingsProps) {
  const interfaceMessage = useInterfaceMessages();
  const [policy, setPolicy] = useState<DesktopUpdatePolicy>();
  const [releases, setReleases] = useState<readonly DesktopRelease[]>([]);
  const [file, setFile] = useState<File>();
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<"publish" | "mandatory" | "disable" | null>(null);
  const [selectedVersion, setSelectedVersion] = useState("");
  const [feedback, setFeedback] = useState("");

  const refresh = async () => {
    const [nextPolicy, nextReleases] = await Promise.all([
      loadDesktopUpdatePolicy(token), loadDesktopReleases(token),
    ]);
    setPolicy(nextPolicy);
    setReleases(nextReleases);
  };

  useEffect(() => {
    let active = true;
    void Promise.all([loadDesktopUpdatePolicy(token), loadDesktopReleases(token)])
      .then(([nextPolicy, nextReleases]) => {
        if (!active) return;
        setPolicy(nextPolicy);
        setReleases(nextReleases);
      })
      .catch((error: unknown) => {
        if (active) setFeedback(error instanceof Error ? error.message : "Не удалось загрузить обновления");
      });
    return () => { active = false; };
  }, [token]);

  const run = async (operation: () => Promise<void>) => {
    setBusy(true);
    setFeedback("");
    try {
      await operation();
      await refresh();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Операция не выполнена");
    } finally {
      setBusy(false);
      setConfirmation(null);
    }
  };

  const fileVersion = file ? versionFromFile(file) : null;

  return <section className="account-section desktop-update-settings" data-account-section="updates">
    <div className="account-section-title">
      <div>
        <h3>Обновления приложения</h3>
        <p>{canPublish ? "Загрузите и опубликуйте проверенную сборку, затем выберите режим обновления." : "Администратор может переключить режим уже опубликованного обновления."}</p>
      </div>
      <span className={policy?.mandatory ? "security-warning" : "security-ok"}>
        {policy?.mandatory ? "Обязательно" : "Свободный режим"}
      </span>
    </div>
    <p>На сервере: <strong>{policy?.publishedVersion ?? "нет опубликованной версии"}</strong>. Текущий клиент: <strong>{workspacePlatform.kind === "web" ? `web ${workspacePlatform.version}` : workspacePlatform.version}</strong>.</p>
    {workspacePlatform.kind === "web" ? <p className="security-ok">Установщики относятся только к Electron. Браузерная версия обновляется отдельной web-выкладкой.</p> : null}

    {canPublish ? <><div className="desktop-update-step">
      <strong>1. Загрузить готовый установщик</strong>
      <p>Сначала проверьте сборку на тестовом ПК. Имя файла должно быть вида Yuksalish-Workspace-Setup-1.2.3.exe.</p>
      <input ref={fileInput} type="file" accept=".exe" aria-label="Готовый установщик Yuksalish" disabled={busy}
        onChange={(event) => setFile(event.target.files?.[0])} />
      {file && !fileVersion ? <small role="alert">Имя файла не содержит корректный номер версии.</small> : null}
      {fileVersion ? <Button disabled={busy} onClick={() => void run(async () => {
        await stageDesktopRelease(
          token, fileVersion, file!,
          __YUKSALISH_RELEASE_NOTES__.title, __YUKSALISH_RELEASE_NOTES__.items,
        );
        setFile(undefined);
        if (fileInput.current) fileInput.current.value = "";
        setFeedback(interfaceMessage("Версия {0} загружена, но ещё не опубликована.", [fileVersion]));
      })}>{busy ? "Загрузка…" : interfaceMessage("Загрузить версию {0}", [fileVersion])}</Button> : null}
    </div>

    <div className="desktop-update-step">
      <strong>2. Опубликовать после проверки</strong>
      <p>Клиенты смогут скачать опубликованную версию. Принудительная блокировка включается отдельно.</p>
      {releases.filter((release) => !release.publishedAt).map((release) => <div key={release.version} className="desktop-update-release">
        <span>{interfaceMessage("{0} · {1} · {2} МиБ", [release.version, release.title, (release.sizeBytes / 1024 / 1024).toFixed(1)])}</span>
        <Button size="small" disabled={busy} onClick={() => { setSelectedVersion(release.version); setConfirmation("publish"); }}>Опубликовать</Button>
      </div>)}
      {releases.every((release) => release.publishedAt) ? <small>Неопубликованных сборок нет.</small> : null}
    </div></> : null}

    <div className="desktop-update-step">
      <strong>{canPublish ? "3. Обязательное обновление" : "Режим обновления"}</strong>
      <p>На старых версиях появится экран обновления, который закроет рабочие разделы. Включайте режим только после проверки установки и доступности файла для коллег.</p>
      <Button disabled={busy || !policy?.publishedVersion} onClick={() => setConfirmation(policy?.mandatory ? "disable" : "mandatory")}>
        {policy?.mandatory ? "Выключить обязательное обновление" : "Сделать обновление обязательным"}
      </Button>
    </div>

    {confirmation ? <div className="desktop-update-confirm" role="alertdialog" aria-label="Подтверждение публикации обновления">
      <strong>{confirmation === "publish" ? interfaceMessage("Опубликовать версию {0}?", [selectedVersion]) : confirmation === "mandatory" ? "Заблокировать работу на старых версиях?" : "Выключить обязательное обновление?"}</strong>
      <div>
        <Button appearance="primary" disabled={busy} onClick={() => void run(async () => {
          if (confirmation === "publish") await publishDesktopRelease(token, selectedVersion);
          else await setMandatoryDesktopUpdate(token, confirmation === "mandatory");
          setFeedback("Настройка обновлений сохранена.");
        })}>Подтвердить</Button>
        <Button disabled={busy} onClick={() => setConfirmation(null)}>Отмена</Button>
      </div>
    </div> : null}
    {feedback ? <p role="status">{feedback}</p> : null}
  </section>;
}
