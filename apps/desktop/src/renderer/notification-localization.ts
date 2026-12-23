import type { WorkspaceNotification } from "@yuksalish/contracts";
import { formatInterfaceMessage, translateText, type InterfaceMessageTemplate, type Locale } from "@yuksalish/i18n";

interface NotificationMessage {
  readonly pattern: RegExp;
  readonly template: InterfaceMessageTemplate;
  readonly systemValues?: readonly number[];
}

const messageTitles: readonly NotificationMessage[] = [
  { pattern: /^Новое сообщение · ([\s\S]+)$/u, template: "Новое сообщение · {0}" },
  { pattern: /^Упоминание в чате · ([\s\S]+)$/u, template: "Упоминание в чате · {0}" },
];
const payrollTitle = /^Разрешено начисление ЗП за (\d{2}\.\d{4})$/u;
const reportTitles: readonly NotificationMessage[] = [
  { pattern: /^Отправьте ежемесячный отчёт за (\d{2}\.\d{4})$/u, template: "Отправьте ежемесячный отчёт за {0}" },
  { pattern: payrollTitle, template: "Разрешено начисление ЗП за {0}" },
];
const reportBodies: readonly NotificationMessage[] = [
  {
    pattern: /^Отчёт за (\d{2}\.\d{2}\.\d{4}) не отправлен до 21:00\.$/u,
    template: "Отчёт за {0} не отправлен до 21:00.",
  },
  {
    pattern: /^Отчёт за (\d{2}\.\d{2}\.\d{4}) не отправлен до 18:30\. Его ещё можно отправить до 21:00; он войдёт в итоговый PDF с отметкой\.$/u,
    template: "Отчёт за {0} не отправлен до 18:30. Его ещё можно отправить до 21:00; он войдёт в итоговый PDF с отметкой.",
  },
];
const payrollBodies: readonly NotificationMessage[] = [
  {
    pattern: /^(.+?) разрешил начисление заработной платы\.( [\s\S]*)?$/u,
    template: "{0} разрешил начисление заработной платы.{1}",
  },
];
const birthdayBodies: readonly NotificationMessage[] = [
  { pattern: /^Сегодня день рождения у (.+)\. Поздравьте коллегу!$/u, template: "Сегодня день рождения у {0}. Поздравьте коллегу!" },
];
const zoomTitles: readonly NotificationMessage[] = [
  { pattern: /^Через (\d+) минут конференция Zoom$/u, template: "Через {0} минут конференция Zoom" },
];

// A notification payload can contain user text. Match only the framing emitted for a known kind and title.
const systemBodies: Partial<Record<WorkspaceNotification["kind"], Record<string, readonly NotificationMessage[]>>> = {
  approval: {
    "Реестр стажа ждёт действия": [
      { pattern: /^Реестр надбавки за (\d{4}-\d{2}) передан на следующий этап\.$/u, template: "Реестр надбавки за {0} передан на следующий этап." },
    ],
  },
  calendar: {
    "Приглашение на мероприятие": [
      { pattern: /^([\s\S]+) · (\d{2}\.\d{2} \d{2}:\d{2}) \(Ташкент\)$/u, template: "{0} · {1} (Ташкент)" },
    ],
    "Событие скоро начнётся": [
      { pattern: /^([\s\S]+) · (\d{2}\.\d{2} \d{2}:\d{2}) \(Ташкент\)$/u, template: "{0} · {1} (Ташкент)" },
    ],
    "Ответ на приглашение": [
      { pattern: /^(.+?) подтвердил участие: ([\s\S]+)$/u, template: "{0} подтвердил участие: {1}" },
      { pattern: /^(.+?) отказался от участия: ([\s\S]+)$/u, template: "{0} отказался от участия: {1}" },
    ],
  },
  task: {
    "Сводка по выполнению задач в срок": [
      {
        pattern: /^Показатель был (-?\d+%|Нет данных), сейчас (-?\d+%|Нет данных)\. Сейчас вовремя: (\d+) из (\d+) задач\.$/u,
        template: "Показатель был {0}, сейчас {1}. Сейчас вовремя: {2} из {3} задач.",
        systemValues: [0, 1],
      },
    ],
    "Срок задачи приближается": [
      { pattern: /^([\s\S]+) · до (\d{2}\.\d{2} \d{2}:\d{2}) \(Ташкент\)$/u, template: "{0} · до {1} (Ташкент)" },
    ],
    "Запрос на перенос срока задачи": [
      {
        pattern: /^(.+?) просит перенести срок задачи «([\s\S]+)»\. Текущий срок: (.+?)\. Предлагаемый срок: (.+?)\. Причина: ([\s\S]*)$/u,
        template: "{0} просит перенести срок задачи «{1}». Текущий срок: {2}. Предлагаемый срок: {3}. Причина: {4}",
        systemValues: [2, 3],
      },
    ],
  },
};

const tripStage = /^([\s\S]+) · (Запуск|Согласование первого заместителя|Утверждение председателем|Кадровая служба|Утверждено|Отклонено)$/u;

function renderStoredNotification(value: string, messages: readonly NotificationMessage[], locale: Locale): string | undefined {
  for (const { pattern, template, systemValues } of messages) {
    const match = pattern.exec(value);
    if (!match) continue;
    const values = match.slice(1).map((part, index) => {
      if (part === undefined) return "";
      return locale === "uz_latn" && systemValues?.includes(index) ? translateText(part, locale) : part;
    });
    return formatInterfaceMessage(template, values, locale);
  }
  return undefined;
}

export function localizedNotificationCopy(
  { kind, title, body }: Pick<WorkspaceNotification, "kind" | "title" | "body">,
  locale: Locale,
): { title: string; body: string } {
  if (locale === "ru") return { title, body };
  const localizedTitle = translateText(title, locale);
  if (kind === "message") {
    return { title: renderStoredNotification(title, messageTitles, locale) ?? title, body };
  }
  if (kind === "hisobot") {
    const isPayroll = locale === "uz_latn" && payrollTitle.test(title);
    return {
      title: renderStoredNotification(title, reportTitles, locale) ?? localizedTitle,
      body: isPayroll
        ? (renderStoredNotification(body, payrollBodies, locale) ?? body)
        : (renderStoredNotification(body, reportBodies, locale) ?? translateText(body, locale)),
    };
  }
  if (kind === "birthday") return { title: localizedTitle, body: renderStoredNotification(body, birthdayBodies, locale) ?? body };
  if (locale !== "uz_latn") return { title: localizedTitle, body };
  if (kind === "zoom") return { title: renderStoredNotification(title, zoomTitles, locale) ?? localizedTitle, body };
  if (kind === "approval" && title === "Приём на работу: новый этап" && body === "Откройте HR → Приём на работу, чтобы проверить пакет документов.") {
    return { title: localizedTitle, body: translateText(body, locale) };
  }
  if (kind === "trip" && (title === "Приказ требует переоформления" || title === "Командировка требует действия")) {
    const [, destination, stage] = tripStage.exec(body) ?? [];
    if (destination && stage) return { title: localizedTitle, body: destination + " · " + translateText(stage, locale) };
  }
  const messages = Object.hasOwn(systemBodies, kind) ? systemBodies[kind] : undefined;
  const rules = messages && Object.hasOwn(messages, title) ? messages[title] : undefined;
  return { title: localizedTitle, body: rules ? (renderStoredNotification(body, rules, locale) ?? body) : body };
}
