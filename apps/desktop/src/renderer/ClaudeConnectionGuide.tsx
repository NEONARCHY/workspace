import { useState } from "react";
import { Button, Field, Input } from "@fluentui/react-components";
import { Copy24Regular } from "@fluentui/react-icons";
import { WorkspaceNotice } from "./WorkspaceNotice";

const connectorUrl = "https://workspace.opinions.uz/mcp";

export function ClaudeConnectionGuide() {
  const [copyStatus, setCopyStatus] = useState<"success" | "error">();

  const copyUrl = async () => {
    setCopyStatus(undefined);
    try {
      await navigator.clipboard.writeText(connectorUrl);
      setCopyStatus("success");
    } catch {
      setCopyStatus("error");
    }
  };

  return <div className="claude-connection-guide">
    <section aria-labelledby="claude-guide-connect">
      <h4 id="claude-guide-connect">Как подключить свой Workspace</h4>
      <ol>
        <li>В Claude откройте <strong>Plugins / Connectors</strong> и выберите <strong>Add custom connector</strong> — добавление своего коннектора.</li>
        <li>Укажите название <strong>Yuksalish Workspace</strong> и этот адрес:
          <div className="claude-guide-address">
            <Field label="Адрес коннектора">
              <Input readOnly value={connectorUrl} />
            </Field>
            <Button icon={<Copy24Regular />} onClick={() => void copyUrl()}>Скопировать адрес</Button>
          </div>
          {copyStatus && <WorkspaceNotice tone={copyStatus === "success" ? "success" : "warning"} role={copyStatus === "success" ? "status" : "alert"}>
            <p>{copyStatus === "success" ? "Адрес скопирован." : "Не удалось скопировать адрес. Выделите его в поле и скопируйте вручную."}</p>
          </WorkspaceNotice>}
        </li>
        <li>Если предлагается выбор авторизации, выберите <strong>OAuth</strong>. Поля <strong>Client ID</strong> и <strong>Client Secret</strong> оставьте пустыми.</li>
        <li>Нажмите <strong>Connect</strong>. На странице Workspace войдите под своим логином и паролем; введите код подтверждения, если он запрошен.</li>
        <li>Проверьте своё имя и выберите категории данных. Чтобы Claude выполнял команды, отдельно отметьте нужные разрешения на действия. Подтвердите доступ и вернитесь в Claude. Дождитесь статуса <strong>Connected</strong>.</li>
      </ol>
      <p>Если Workspace уже подключён, нажмите <strong>Disconnect</strong>, затем <strong>Connect</strong> и отметьте нужные новые категории на странице согласия.</p>
    </section>
    <section aria-labelledby="claude-guide-prompts">
      <h4 id="claude-guide-prompts">Что можно спросить у Claude</h4>
      <ul>
        <li>«Покажи мои просроченные задачи».</li>
        <li>«Какие задачи нужно завершить на этой неделе?»</li>
        <li>«На каком этапе мои заявки на оплату?»</li>
        <li>«Какие проекты и направления мне доступны?»</li>
        <li>«Что в рабочем календаре на этой неделе?»</li>
        <li>«Найди в AI Referent письма по теме отчёта».</li>
        <li>«Кратко перескажи последние сообщения из чата проекта».</li>
        <li>«Покажи статусы моих командировок, отпусков и заявок на гранты».</li>
        <li>«Создай мне задачу: подготовить отчёт до пятницы, 17:00».</li>
        <li>«Напиши в чат проекта: встреча перенесена на 15:00».</li>
        <li>«Согласуй заявку №… на текущем этапе».</li>
        <li>«Подай больничный на завтра и послезавтра».</li>
        <li>«Подготовь письмо на name@example.org с темой и текстом…».</li>
      </ul>
    </section>
    <section aria-labelledby="claude-guide-access">
      <h4 id="claude-guide-access">Ваш доступ и безопасность</h4>
      <p>Каждый сотрудник подключает свой аккаунт Workspace к своему Claude. Claude получает данные только в пределах ваших прав и выбранных категорий.</p>
      <p>Разрешения на действия выключены по умолчанию. Если включить их, Claude выполняет команды от вашего имени: действуют те же права, согласования, обязательные документы и подписи, что и в Workspace. Выгрузка файлов, подписей и банковских реквизитов через коннектор закрыта.</p>
      <p>Команду можно написать или надиктовать как текст в Claude. Укажите точного получателя, задачу или заявку и желаемое действие. Для отправки через личную почту нужна её действующая связь с Workspace; официальное письмо проходит обычный маршрут AI Referent.</p>
      <p>Пароль и коды подтверждения вводите только на странице входа Workspace. Не отправляйте их в чат Claude.</p>
      <p>Отключить доступ можно в меню коннектора Claude — <strong>Disconnect</strong>. Если Workspace отклоняет подключение, обратитесь к администратору: нужны активный аккаунт и право просмотра ассистента.</p>
    </section>
  </div>;
}
