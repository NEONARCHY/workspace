import { useInterfaceMessages } from "./useInterfaceLocale";
import { useState } from "react";
import { Button, Field, Input } from "@fluentui/react-components";
import { Copy20Regular, Checkmark20Regular } from "@fluentui/react-icons";
import { WorkspaceNotice } from "./WorkspaceNotice";

const connectorUrl = "https://workspace.opinions.uz/mcp";
const examples = [
  { section: "Задачи", text: "Создай мне задачу: подготовить отчёт до пятницы, 17:00." },
  { section: "Сроки задач", text: "Покажи запросы на продление сроков моих задач, которые ждут моего решения." },
  { section: "Мессенджер", text: "Напиши в чат проекта: встреча перенесена на 15:00." },
  { section: "Заявки на оплату", text: "Покажи заявки, которые ждут моего решения." },
  { section: "Проекты", text: "Создай направление в выбранном проекте и добавь задачу с исполнителем и сроком." },
  { section: "Гранты", text: "Покажи доступные действия по выбранной заявке на грант." },
  { section: "Календарь", text: "Запланируй встречу с командой завтра с 10:00 до 11:00." },
  { section: "Отсутствия и поездки", text: "Подай больничный на завтра и послезавтра." },
  { section: "Письма", text: "Подготовь исходящее письмо. Сначала уточни получателя, тему и текст." },
] as const;

export function ClaudeConnectionGuide() {
  const interfaceMessage = useInterfaceMessages();
  const [copyStatus, setCopyStatus] = useState<{ key: string; ok: boolean }>();
  const copy = async (key: string, text: string) => {
    setCopyStatus(undefined);
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus({ key, ok: true });
    } catch {
      setCopyStatus({ key, ok: false });
    }
  };

  return <div className="claude-connection-guide">
    <div className="claude-guide-setup">
      <section aria-labelledby="claude-guide-connect" className="claude-guide-connect">
        <header className="claude-guide-heading">
          <span className="claude-guide-relationship">Workspace <span aria-hidden="true">→</span> Claude</span>
          <h4 id="claude-guide-connect">Подключите свой рабочий аккаунт</h4>
          <p>Пишите или диктуйте команды в Claude. Доступ к данным и действиям вы выбираете сами.</p>
        </header>
        <div className="claude-guide-address">
          <Field label="Адрес коннектора"><Input readOnly value={connectorUrl} /></Field>
          <Button icon={copyStatus?.key === "address" && copyStatus.ok ? <Checkmark20Regular /> : <Copy20Regular />}
            onClick={() => void copy("address", connectorUrl)}>Скопировать адрес</Button>
        </div>
        {copyStatus?.key === "address" && <WorkspaceNotice tone={copyStatus.ok ? "success" : "warning"} role={copyStatus.ok ? "status" : "alert"}>
          <p>{copyStatus.ok ? "Адрес скопирован." : "Не удалось скопировать адрес. Выделите его в поле и скопируйте вручную."}</p>
        </WorkspaceNotice>}
        <ol className="claude-guide-steps">
          <li><h5>Добавьте коннектор в Claude</h5><p>В <strong>Plugins / Connectors</strong> выберите <strong>Add custom connector</strong>. Название — <strong>Yuksalish Workspace</strong>, адрес — из поля выше.</p></li>
          <li><h5>Войдите в Workspace</h5><p>Выберите <strong>OAuth</strong>, если предлагается способ входа. <strong>Client ID</strong> и <strong>Client Secret</strong> оставьте пустыми. Нажмите <strong>Connect</strong> и войдите на странице Workspace.</p></li>
          <li><h5>Выберите разрешения</h5><p>Проверьте своё имя. Отметьте категории чтения и отдельно — нужные действия. Подтвердите доступ, вернитесь в Claude и дождитесь статуса <strong>Connected</strong>.</p></li>
        </ol>
        <details className="claude-guide-help">
          <summary>Уже подключено или не получается войти?</summary>
          <p>Для новых команд нажмите <strong>Disconnect</strong>, затем <strong>Connect</strong> в Claude и выберите новые разрешения. Ранее выданный доступ сам не расширяется.</p>
          <p>Код подтверждения вводите, если его запросил Workspace. Если подключение отклонено, обратитесь к администратору: нужны активный аккаунт и право просмотра ассистента.</p>
        </details>
      </section>
      <section aria-labelledby="claude-guide-access" className="claude-guide-access">
        <h4 id="claude-guide-access">Вы управляете доступом</h4>
        <dl>
          <div><dt>Только ваши права</dt><dd>Claude работает от вашего имени и видит только доступные вам данные выбранных разделов.</dd></div>
          <div><dt>Действия — по выбору</dt><dd>Для продления и согласования переноса отметьте «Сроки задач». Для приёмки и возврата результата отметьте «Задачи». Действия других разделов включаются отдельно.</dd></div>
          <div><dt>Обычные согласования</dt><dd>Маршруты, обязательные документы и подписи сохраняются. Личная почта требует подключения; официальные письма проходят AI Referent.</dd></div>
        </dl>
        <p className="claude-guide-private">Пароль и коды вводите только на странице Workspace. Не отправляйте их в чат Claude.</p>
        <p>Отключить доступ можно через <strong>Disconnect</strong> в меню коннектора Claude. Выгрузка файлов, подписей и банковских реквизитов через коннектор закрыта.</p>
      </section>
    </div>
    <section aria-labelledby="claude-guide-prompts" className="claude-guide-prompts">
      <header className="claude-guide-heading"><h4 id="claude-guide-prompts">Начните с команды</h4><p>Скопируйте пример и уточните проект, получателя и срок в Claude. Здесь команды не выполняются.</p></header>
      <div className="claude-guide-examples">{examples.map(example => <button type="button" key={example.section}
        onClick={() => void copy(example.section, example.text)} aria-label={interfaceMessage("Скопировать пример: {0}", [example.section])}>
        <span><strong>{example.section}</strong><span>{example.text}</span></span>
        {copyStatus?.key === example.section && copyStatus.ok ? <Checkmark20Regular aria-hidden="true" /> : <Copy20Regular aria-hidden="true" />}
      </button>)}</div>
      {copyStatus && copyStatus.key !== "address" && <p role={copyStatus.ok ? "status" : "alert"} className="claude-guide-copy-status">{copyStatus.ok ? "Пример скопирован. Вставьте его в чат Claude." : "Не удалось скопировать пример. Выделите его текст и скопируйте вручную."}</p>}
    </section>
  </div>;
}
