const apiBase = "/api/owner";
const bytesPerGB = 1_000_000_000;
const dateTimeFormat = new Intl.DateTimeFormat("ru-RU", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Tashkent",
});
const dateParts = new Intl.DateTimeFormat("sv", { timeZone: "Asia/Tashkent" });
const quotaFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 9 });
const companySort = new Intl.Collator("ru-RU");

const byId = (id) => document.getElementById(id);
const login = byId("login-form");
const renew = byId("renew-form");
const settings = byId("settings-form");
const create = byId("create-form");
const dialog = byId("create-dialog");
const search = byId("search");
const organizationList = byId("organizations");
const state = { session: null, registry: null, selected: null, loading: false, writing: false };

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function request(path, method = "GET", data) {
  const headers = new Headers({ Accept: "application/json" });
  if (method !== "GET") headers.set("X-Workspace-Owner", "1");
  if (data !== undefined) headers.set("Content-Type", "application/json");

  let response;
  try {
    response = await fetch(apiBase + path, {
      method, headers, credentials: "same-origin", redirect: "error",
      body: data === undefined ? undefined : JSON.stringify(data),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new RequestError(0, method === "GET"
      ? "Не удалось связаться с панелью. Обновите страницу и попробуйте снова."
      : "Нет ответа от панели. Перед повтором проверьте, сохранилось ли изменение.");
  }
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new RequestError(response.status, typeof payload?.detail === "string"
      ? payload.detail : "Действие не выполнено. Проверьте данные и попробуйте снова.");
  }
  if (!payload) throw new RequestError(response.status, "Панель вернула неожиданный ответ.");
  return payload;
}

function feedback(id, text = "") {
  const target = byId(id);
  target.textContent = text;
  target.hidden = !text;
}

function bodyData(form) {
  return new FormData(form);
}

function value(data, name) {
  return data.get(name)?.toString() ?? "";
}

function storageBytes(raw) {
  const match = /^(\d+)(?:[.,](\d{1,9}))?$/.exec(raw.trim());
  if (!match) return undefined;
  const total = BigInt(match[1]) * BigInt(bytesPerGB)
    + BigInt((match[2] ?? "").padEnd(9, "0"));
  if (total < 1n || total > BigInt(Number.MAX_SAFE_INTEGER)) return undefined;
  return Number(total);
}

function quotaValue(bytes) {
  const whole = Math.floor(bytes / bytesPerGB);
  const remainder = String(bytes % bytesPerGB).padStart(9, "0").replace(/0+$/, "");
  return remainder ? whole + "," + remainder : String(whole);
}

function expirationForDate(value) {
  const begins = Date.parse(value + "T00:00:00+05:00");
  if (!Number.isFinite(begins)) throw new Error("Укажите последний день подписки.");
  return new Date(begins + 86_400_000).toISOString();
}

function formQuota(form, data) {
  const bytes = storageBytes(value(data, "quota"));
  if (bytes === undefined) {
    form.elements.quota.focus();
    throw new Error("Введите положительный лимит в ГБ, например 5 или 5,5.");
  }
  return bytes;
}

function orgPath(org) {
  return "/organizations/" + encodeURIComponent(org.slug);
}

function selectedOrg() {
  return state.registry?.organizations.find((entry) => entry.slug === state.selected);
}

function labelModules(container, selected) {
  const names = new Set(selected);
  const fields = state.registry.modules.map(({ key, title }) => {
    const label = document.createElement("label");
    label.className = "module-option";
    const control = document.createElement("input");
    control.type = "checkbox";
    control.name = "modules";
    control.value = key;
    control.disabled = key === "home";
    control.checked = key === "home" || names.has(key);
    const caption = document.createElement("span");
    caption.textContent = title;
    label.append(control, caption);
    return label;
  });
  container.replaceChildren(...fields);
}

function chosenModules(data) {
  return ["home", ...data.getAll("modules").map(String)].sort();
}

function moduleChanges(data, org) {
  return chosenModules(data).join() !== [...org.enabledModules].sort().join();
}

function syncSettingsButton() {
  const org = selectedOrg();
  const data = bodyData(settings);
  const changed = org && (storageBytes(value(data, "quota")) !== org.storageQuotaBytes
    || moduleChanges(data, org));
  byId("save-settings").disabled = state.writing || state.loading || !changed;
}

function orgButton(org) {
  const item = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "organization";
  button.dataset.slug = org.slug;
  button.setAttribute("aria-pressed", String(org.slug === state.selected));
  button.disabled = state.writing || state.loading;

  const status = document.createElement("span");
  status.className = "organization-dot" + (org.readOnly || org.accessSuspended ? " expired" : "");
  status.setAttribute("aria-hidden", "true");
  const body = document.createElement("span");
  const name = document.createElement("strong");
  name.textContent = org.companyName;
  const origin = document.createElement("small");
  origin.textContent = org.origin.replace("https://", "");
  body.append(name, origin);
  button.append(status, body);
  item.append(button);
  return item;
}

function renderDirectory() {
  const organizations = state.registry?.organizations ?? [];
  const term = search.value.trim().toLocaleLowerCase("ru");
  const filtered = term ? organizations.filter((org) =>
    [org.companyName, org.origin, org.slug].some((element) => element.toLocaleLowerCase("ru").includes(term))
  ) : organizations;
  organizationList.replaceChildren(...[...filtered]
    .sort((a, b) => companySort.compare(a.companyName, b.companyName)).map(orgButton));
  byId("registry-count").textContent = state.registry ? String(filtered.length) : "";
  if (!filtered.length) {
    feedback("registry-empty", state.registry
      ? (term ? "По запросу ничего не найдено." : "Организаций пока нет.")
      : (state.loading ? "Загружаем список…" : "Список недоступен."));
  } else {
    feedback("registry-empty");
  }
}

function renderSelected({ resetSettings = true, resetRenew = true } = {}) {
  const org = selectedOrg();
  byId("details").hidden = !org;
  feedback("detail-empty", org ? "" : "Выберите организацию, чтобы управлять подпиской, разделами и лимитом хранилища.");
  if (!org) return;

  byId("company-title").textContent = org.companyName;
  byId("company-site").textContent = org.origin;
  const status = byId("company-status");
  status.textContent = org.accessSuspended ? "Доступ приостановлен"
    : org.readOnly ? "Только чтение" : "Подписка активна";
  status.classList.toggle("expired", org.readOnly || org.accessSuspended);
  byId("box-access").hidden = !org.boxed;
  settings.elements.suspendAccess.disabled = !org.boxed;
  byId("subscription-expiry").textContent = dateTimeFormat.format(new Date(org.subscriptionExpiresAt));
  byId("quota-display").textContent = quotaFormat.format(org.storageQuotaBytes / bytesPerGB) + " ГБ";
  byId("modules-display").textContent = String(org.enabledModules.length);

  if (resetRenew) {
    renew.reset();
    syncRenewDate();
    feedback("renew-error");
    feedback("renew-success");
  }
  if (resetSettings) {
    settings.elements.quota.value = quotaValue(org.storageQuotaBytes);
    settings.elements.suspendAccess.checked = org.accessSuspended;
    labelModules(byId("settings-modules"), org.enabledModules);
    feedback("settings-error");
    feedback("settings-success");
  }
  syncSettingsButton();
}

function syncControls() {
  byId("reload").disabled = state.loading || state.writing;
  byId("open-create").disabled = state.loading || state.writing || !state.registry;
  byId("sign-out").disabled = state.writing || state.loading;
  renew.querySelector('[type="submit"]').disabled = state.writing || state.loading;
  for (const row of organizationList.querySelectorAll("button")) {
    row.disabled = state.writing || state.loading;
  }
  syncSettingsButton();
}

function showLogin(message = "") {
  state.session = null;
  state.registry = null;
  state.selected = null;
  state.loading = false;
  byId("startup").hidden = true;
  byId("profile").hidden = true;
  byId("workspace").hidden = true;
  byId("sign-in").hidden = false;
  if (dialog.open) dialog.close();
  login.reset();
  search.value = "";
  organizationList.replaceChildren();
  byId("settings-modules").replaceChildren();
  byId("create-modules").replaceChildren();
  renderSelected();
  feedback("login-error", message);
  byId("owner").focus();
}

function showWorkspace(session) {
  state.session = session;
  byId("startup").hidden = true;
  byId("sign-in").hidden = true;
  byId("workspace").hidden = false;
  byId("profile").hidden = false;
  byId("owner-name").textContent = session.owner;
}

function handleError(id, error) {
  if (error.status === 401 && state.session) {
    showLogin("Сеанс завершён. Войдите снова.");
  } else {
    feedback(id, error.status === 409 && id !== "create-error"
      ? "Данные изменились. Нажмите «Обновить» и проверьте текущие настройки."
      : error.message);
  }
}

async function loadRegistry() {
  const session = state.session;
  state.loading = true;
  feedback("workspace-error");
  feedback("announcement");
  syncControls();
  renderDirectory();
  try {
    const registry = await request("/organizations");
    if (state.session !== session) return;
    state.registry = registry;
    if (!selectedOrg()) state.selected = registry.organizations[0]?.slug ?? null;
    const warnings = byId("warnings");
    const list = document.createElement("ul");
    for (const warning of registry.warnings) {
      const item = document.createElement("li");
      item.textContent = warning;
      list.append(item);
    }
    warnings.replaceChildren(list);
    warnings.hidden = !list.children.length;
    renderSelected();
  } catch (error) {
    handleError("workspace-error", error);
  } finally {
    state.loading = false;
    if (state.session) {
      renderDirectory();
      syncControls();
    }
  }
}

async function modify(form, errorId, action) {
  if (state.writing || state.loading) return;
  const data = bodyData(form);
  const group = form.querySelector("fieldset");
  state.writing = true;
  feedback(errorId);
  feedback("announcement");
  feedback("renew-success");
  feedback("settings-success");
  group.disabled = true;
  if (form === create) byId("cancel-create").disabled = true;
  syncControls();
  form.setAttribute("aria-busy", "true");
  try {
    await action(data);
  } catch (error) {
    handleError(errorId, error);
  } finally {
    state.writing = false;
    group.disabled = false;
    if (form === create) byId("cancel-create").disabled = false;
    form.removeAttribute("aria-busy");
    syncControls();
  }
}

function remember(org, options) {
  const registry = state.registry;
  const position = registry.organizations.findIndex((entry) => entry.slug === org.slug);
  if (position < 0) registry.organizations.push(org);
  else registry.organizations[position] = org;
  state.selected = org.slug;
  renderDirectory();
  renderSelected(options);
}

function syncRenewDate() {
  const renewDate = byId("renew-date");
  const visible = byId("renew-period").value === "date";
  byId("renew-date-field").hidden = !visible;
  renewDate.required = visible;
  renewDate.min = dateParts.format(new Date());
}

login.addEventListener("submit", async (event) => {
  event.preventDefault();
  const group = login.querySelector("fieldset");
  if (group.disabled) return;
  feedback("login-error");
  const owner = login.elements.owner.value.trim();
  const passphrase = login.elements.passphrase.value;
  login.elements.passphrase.value = "";
  group.disabled = true;
  try {
    const session = await request("/session", "POST", { owner, passphrase });
    showWorkspace(session);
    await loadRegistry();
  } catch (error) {
    feedback("login-error", error.status === 401 ? "Проверьте имя владельца и парольную фразу." : error.message);
    group.disabled = false;
    login.elements.passphrase.focus();
  } finally {
    group.disabled = false;
  }
});

byId("sign-out").addEventListener("click", async () => {
  if (state.loading || state.writing) return;
  state.writing = true;
  syncControls();
  try {
    await request("/session", "DELETE");
    showLogin();
  } catch (error) {
    handleError("workspace-error", error);
  } finally {
    state.writing = false;
    syncControls();
  }
});
byId("reload").addEventListener("click", loadRegistry);
search.addEventListener("input", renderDirectory);
organizationList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-slug]");
  if (!button || state.loading || state.writing || button.dataset.slug === state.selected) return;
  state.selected = button.dataset.slug;
  feedback("announcement");
  for (const current of organizationList.querySelectorAll("button")) {
    current.setAttribute("aria-pressed", String(current === button));
  }
  renderSelected();
  if (matchMedia("(max-width: 740px)").matches) byId("company-title").focus();
});

byId("open-create").addEventListener("click", () => {
  if (!state.registry) return;
  create.reset();
  byId("box-create").hidden = !state.registry.boxesAvailable;
  create.elements.boxed.disabled = !state.registry.boxesAvailable;
  create.elements.quota.value = quotaValue(state.registry.defaultStorageQuotaBytes);
  byId("create-date").min = dateParts.format(new Date());
  labelModules(byId("create-modules"), state.registry.pilotModules);
  feedback("create-error");
  dialog.showModal();
});
byId("cancel-create").addEventListener("click", () => dialog.close());
dialog.addEventListener("cancel", (event) => {
  if (state.writing) event.preventDefault();
});
create.addEventListener("submit", (event) => {
  event.preventDefault();
  modify(create, "create-error", async (data) => {
    const record = await request("/organizations", "POST", {
      slug: value(data, "slug").trim(),
      origin: value(data, "origin").trim().replace(/\/$/, ""),
      companyName: value(data, "companyName").trim(),
      productName: value(data, "productName").trim(),
      boxed: data.has("boxed"),
      expiresAt: expirationForDate(value(data, "date")),
      storageQuotaBytes: formQuota(create, data),
      enabledModules: chosenModules(data),
    });
    search.value = "";
    remember(record);
    dialog.close();
    byId("company-title").focus();
    feedback("announcement", "Организация добавлена");
  });
});

byId("renew-period").addEventListener("change", syncRenewDate);
renew.addEventListener("submit", (event) => {
  event.preventDefault();
  const org = selectedOrg();
  if (!org) return;
  modify(renew, "renew-error", async (data) => {
    const period = value(data, "period");
    const date = period === "date" ? { expiresAt: expirationForDate(value(data, "date")) } : { period };
    remember(await request(orgPath(org) + "/renew", "POST", { expectedRevision: org.revision, ...date }),
      { resetSettings: false });
    feedback("renew-success", "Подписка продлена");
  });
});

settings.addEventListener("input", syncSettingsButton);
settings.addEventListener("submit", (event) => {
  event.preventDefault();
  const org = selectedOrg();
  if (!org) return;
  modify(settings, "settings-error", async (data) => {
    const patch = { expectedRevision: org.revision };
    const quota = formQuota(settings, data);
    if (quota !== org.storageQuotaBytes) patch.storageQuotaBytes = quota;
    if (moduleChanges(data, org)) patch.enabledModules = chosenModules(data);
    if (org.boxed && data.has("suspendAccess") !== org.accessSuspended) {
      patch.accessSuspended = data.has("suspendAccess");
    }
    if (Object.keys(patch).length === 1) return;
    remember(await request(orgPath(org), "PATCH", patch), { resetRenew: false });
    feedback("settings-success", "Изменения сохранены");
  });
});

try {
  showWorkspace(await request("/session"));
  await loadRegistry();
} catch (error) {
  showLogin(error.status === 401 ? "" : error.message);
}
