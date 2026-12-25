import { readFileSync } from "node:fs";
import { navigationKeys, type NavigationKey } from "@yuksalish/contracts";
import { translateText } from "@yuksalish/i18n";
import { expect, it } from "vitest";
import { arrangeNavigation, navigationHeadings } from "./navigation-groups";

const schema = readFileSync("../api/src/yuksalish_api/workspace_schemas.py", "utf8");
const serverOrder = [...schema.slice(schema.indexOf("DEFAULT_NAVIGATION: list"), schema.indexOf("class PersonalPreferencesResponse"))
  .matchAll(/"([a-z_]+)"/g)].map((match) => match[1] as NavigationKey);

it("groups the server's default order without losing a section", () => {
  const arranged = arrangeNavigation(serverOrder);
  expect(arranged).not.toEqual(serverOrder);
  expect([...arranged].sort()).toEqual([...serverOrder].sort());
  expect(arrangeNavigation(navigationKeys)).toEqual(arranged);
  expect([...navigationHeadings(arranged).values()]).toEqual(["Процессы", "Общение", "Команда", "Прочее"]);
});

it("keeps a personal order untouched and drops headings when groups are mixed", () => {
  const personal: NavigationKey[] = ["messenger", ...serverOrder.filter((key) => key !== "messenger")];
  expect(arrangeNavigation(personal)).toBe(personal);
  expect(navigationHeadings(personal).size).toBe(0);
});

it("labels the visible sections only and treats the AI disclosure as a process", () => {
  expect([...navigationHeadings(["home", "tasks", "payment_requests", "ai_modules", "feed"])])
    .toEqual([["payment_requests", "Процессы"], ["feed", "Общение"]]);
  expect(navigationHeadings(["messenger", "mail"]).size).toBe(0);
});

it.each(["uz_cyrl", "uz_latn"] as const)("translates group names in %s", (locale) => {
  for (const label of ["Процессы", "Общение", "Команда", "Прочее"]) expect(translateText(label, locale)).not.toBe(label);
});
