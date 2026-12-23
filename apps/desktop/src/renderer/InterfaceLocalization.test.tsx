import { render, screen, waitFor } from "@testing-library/react";
import { defaultLocale, getInterfaceLocale, localeNames, setInterfaceLocale } from "@yuksalish/i18n";
import { afterEach, describe, expect, it } from "vitest";
import { localizeSystemChatMessage } from "./chat-system-localization";
import { localizedNotificationCopy } from "./notification-localization";
import { useInterfaceMessages } from "./useInterfaceLocale";
import { InterfaceLocalization } from "./InterfaceLocalization";

function DynamicChatAction({ name }: { name: string }) {
  const interfaceMessage = useInterfaceMessages();
  return <button aria-label={interfaceMessage("Действия чата: {0}", [name])}>⋯</button>;
}

describe("InterfaceLocalization", () => {
  afterEach(() => setInterfaceLocale(defaultLocale));

  it("starts in Uzbek Latin and preserves original content when switching the interface language", () => {
    expect(defaultLocale).toBe("uz_latn");
    setInterfaceLocale(defaultLocale);
    expect(getInterfaceLocale()).toBe(defaultLocale);
    render(<>
      <InterfaceLocalization />
      <button>Годовой отчёт</button>
      <p translate="no">Годовой отчёт</p>
      <textarea aria-label="Комментарий к отчёту (необязательно)" defaultValue="Годовой отчёт" />
      <select aria-label="Виды отчётов"><option>Годовой отчёт</option></select>
      <select defaultValue={defaultLocale} aria-label="Язык">
        <option value="uz_cyrl">{localeNames.uz_cyrl}</option>
        <option value="uz_latn">{localeNames.uz_latn}</option>
      </select>
    </>);
    expect(document.documentElement).toHaveAttribute("lang", "uz-Latn");
    expect(screen.getByRole("button", { name: "Yillik hisobot" })).toBeVisible();
    expect(screen.getByRole("paragraph")).toHaveTextContent("Годовой отчёт");
    expect(screen.getByRole("textbox", { name: "Hisobotga izoh (ixtiyoriy)" })).toHaveValue("Годовой отчёт");
    expect(screen.getByRole("combobox", { name: "Hisobot turlari" })).toHaveValue("Годовой отчёт");
    expect(screen.getByRole("option", { name: "O‘zbekcha (kirill)" })).toHaveValue("uz_cyrl");
    expect(screen.getByRole("option", { name: "O‘zbekcha (lotin)" })).toHaveValue("uz_latn");
    setInterfaceLocale("ru");
    expect(screen.getByRole("button", { name: "Годовой отчёт" })).toBeVisible();
  });

  it("translates message templates while preserving inserted values and the active profile locale", async () => {
    const chat = "Годовой отчёт {0} · 12";
    render(<><InterfaceLocalization /><DynamicChatAction name={chat} /></>);
    expect(screen.getByRole("button", { name: "Действия чата: " + chat })).toBeVisible();
    setInterfaceLocale("uz_latn");
    expect(await screen.findByRole("button", { name: "Chat amallari: " + chat })).toBeVisible();
    setInterfaceLocale("uz_cyrl");
    expect(await screen.findByRole("button", { name: "Действия чата: " + chat })).toBeVisible();
  });

  it("localizes notification framing without translating correspondence", () => {
    const notification = { kind: "message", title: "Новое сообщение · Годовой отчёт", body: "Алишер: Годовой отчёт {0}" } as const;
    expect(localizedNotificationCopy(notification, "uz_latn")).toEqual({
      title: "Yangi xabar · Годовой отчёт",
      body: notification.body,
    });
    expect(localizedNotificationCopy({
      kind: "hisobot", title: "Отправьте ежемесячный отчёт за 01.2026", body: "",
    }, "uz_latn").title).toBe("01.2026 uchun oylik hisobotni yuboring");
  });

  it("translates newly covered labels without translating a record with the same title", () => {
    setInterfaceLocale("uz_latn");
    render(<>
      <InterfaceLocalization />
      <button>Управление состоянием сотрудника</button>
      <article><h2 translate="no">Управление состоянием сотрудника</h2></article>
    </>);
    expect(screen.getByRole("button", { name: "Xodim holatini boshqarish" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Управление состоянием сотрудника" })).toBeVisible();
  });

  it("localizes the payroll notice while keeping the approver, month and original comment", () => {
    const author = "Сотрудник {0} О’Тест";
    const comment = "Заявка 0042. Оставить текст как есть.\nСрок 04.12.";
    const notification = {
      kind: "hisobot",
      title: "Разрешено начисление ЗП за 01.2026",
      body: author + " разрешил начисление заработной платы. " + comment,
    } as const;
    expect(localizedNotificationCopy(notification, "uz_latn")).toEqual({
      title: "01.2026 uchun ish haqini hisoblashga ruxsat berildi",
      body: author + " ish haqini hisoblashga ruxsat berdi. " + comment,
    });
    expect(localizedNotificationCopy({ ...notification, body: author + " разрешил начисление заработной платы." }, "uz_latn").body)
      .toBe(author + " ish haqini hisoblashga ruxsat berdi.");
    expect(localizedNotificationCopy(notification, "ru").body).toBe(notification.body);
    expect(localizedNotificationCopy(notification, "uz_cyrl").body).toBe(notification.body);
  });

  it("keeps the original event and task names and preserves all numbers in system notices", () => {
    const name = "План {1} · 008";
    expect(localizedNotificationCopy({
      kind: "calendar", title: "Приглашение на мероприятие", body: name + " · 04.12 18:00 (Ташкент)",
    }, "uz_latn").body).toBe(name + " · 04.12 18:00 (Toshkent vaqti)");
    expect(localizedNotificationCopy({
      kind: "task", title: "Срок задачи приближается", body: name + " · до 04.12 18:00 (Ташкент)",
    }, "uz_latn").body).toBe(name + " · 04.12 18:00 gacha (Toshkent vaqti)");
    const metrics = "Показатель был Нет данных, сейчас 50%. Сейчас вовремя: 2 из 4 задач.";
    expect(localizedNotificationCopy({
      kind: "task", title: "Сводка по выполнению задач в срок", body: metrics,
    }, "uz_latn").body).toBe("Avvalgi ko‘rsatkich: Ma’lumot yo‘q, hozirgi: 50%. 4 ta vazifadan 2 tasi o‘z vaqtida bajarilgan.");
    expect(localizedNotificationCopy({
      kind: "message", title: "Сводка по выполнению задач в срок", body: metrics,
    }, "uz_latn").body).toBe(metrics);
    expect(localizedNotificationCopy({
      kind: "zoom", title: "Через 015 минут конференция Zoom", body: name,
    }, "uz_latn")).toEqual({ title: "Zoom konferensiyasi 015 daqiqadan keyin boshlanadi", body: name });
  });

  it("translates a stored system chat event while preserving its title and supplied reason", () => {
    const title = "Согласование №12». Причина: описание";
    const reason = "Перенос до 18:00";
    const body = "Прошу перенести срок задачи «" + title + "». Причина: " + reason;
    expect(localizeSystemChatMessage({ systemKind: "task_deadline_request", body }, "uz_latn", reason)).toBe(
      "«" + title + "» vazifasi muddatini ko‘chirishingizni so‘rayman. Sabab: " + reason,
    );
    expect(localizeSystemChatMessage({ body }, "uz_latn")).toBe(body);
  });

  it("translates visible and accessible interface text and restores Russian", async () => {
    render(<><InterfaceLocalization /><button title="Настройки">Заявки на оплату</button></>);
    setInterfaceLocale("uz_latn");
    await waitFor(() => expect(screen.getByText("To‘lov arizalari")).toHaveAttribute("title", "Sozlamalar"));
    setInterfaceLocale("ru");
    await waitFor(() => expect(screen.getByText("Заявки на оплату")).toHaveAttribute("title", "Настройки"));
  });
});
