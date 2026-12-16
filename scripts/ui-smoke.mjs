// Browser QA against a running build. All mutations and live traffic use synthetic fixtures.
// WB_PLAYWRIGHT_MODULE may point to a temporary playwright-core installation.
// WB_UI_URL=http://127.0.0.1:18787 WB_UI_ARTIFACTS=/tmp/wb-ui node scripts/ui-smoke.mjs
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
const { chromium } = await import(process.env.WB_PLAYWRIGHT_MODULE || "playwright-core");
const output = process.env.WB_UI_ARTIFACTS || "/tmp/wb-ui-review";
const baseURL = process.env.WB_UI_URL || "http://127.0.0.1:18787";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.WB_CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: "dark", locale: "ru-RU", timezoneId: "Europe/Moscow", permissions: ["clipboard-read", "clipboard-write"] });
const page = await context.newPage();
const errors = [];
page.on("pageerror", error => errors.push(error.message));
page.on("console", message => { if (message.type() === "error" && !message.text().includes("status of 503")) errors.push(message.text()); });
const results = [];
const check = (name, extra = {}) => { results.push({ name, ...extra }); console.log(`PASS ${name}`, JSON.stringify(extra)); };
const screenshot = name => page.screenshot({ path: `${output}/${name}.png`, fullPage: true });
const navLink = label => page.getByRole("navigation").getByRole("link", { name: label, exact: true });
const nav = label => navLink(label).click();
const deviceGroup = name => page.locator(".device-table > tbody").filter({ has: page.getByText(name, { exact: true }) });
const emit = name => page.evaluate(event => window.__streams.forEach(stream => stream.dispatchEvent(new Event(event))), name);
const wait = ms => page.waitForTimeout(ms);
try {
  await page.goto(baseURL);
  await page.getByRole("button", { name: "Создать устройство", exact: true }).waitFor({ state: "visible" });
  await page.waitForFunction(() => !document.querySelector('button.button.primary')?.disabled);
  assert.equal(await page.locator(".device-table .device-row").count(), 11);
  check("Production server renders real isolated runtime: 11 device types");
  await page.addInitScript(() => {
    window.__streams = [];
    window.EventSource = class extends EventTarget {
      constructor() { super(); window.__streams.push(this); setTimeout(() => this.onopen?.(new Event("open")), 20); }
      close() { window.__streams = window.__streams.filter(stream => stream !== this); }
    };
  });
  const fixtureTime = "2026-12-04T09:42:16.000Z";
  let topics = Array.from({ length: 32 }, (_, i) => ({ topic: `/devices/${["wb-msw-v4_21", "wb-mr6c_37", "wb-mdm3_11", "wb-map3e_42"][Math.floor(i / 8)]}/controls/${["Temperature", "Humidity", "CO2", "Illuminance", "Noise", "Input 1", "Input 2", "Supply Voltage"][i % 8]}`, value: ["23.6", "42.8", "612", "320", "28.4", "0", "1", "24.1"][i % 8], metadata: { title: { ru: ["Температура в гостиной", "Относительная влажность", "Уровень CO₂", "Освещённость", "Уровень шума", "Дискретный вход 1", "Дискретный вход 2", "Напряжение питания"][i % 8] }, type: i % 8 === 0 ? "temperature" : "value", readonly: i % 3 !== 0 }, updatedAt: fixtureTime, ...(i === 10 ? { error: "r" } : {}) }));
  let draft = { devices: [
    ["Свет в гостиной", "Гостиная", "on_off_light"], ["Подсветка кухни", "Кухня", "dimmable_light"], ["Климат в спальне", "Спальня", "environment_sensor"], ["Тёплый пол", "Ванная", "heating_thermostat"], ["Шторы в кабинете", "Кабинет", "window_covering"], ["Розетка у окна", "Гостиная", "on_off_outlet"]
  ].map(([name, room, type], i) => ({
    id: `fixture-${i}`, name, room, type, endpointId: i + 2,
    attributes: {
      onOff: { stateTopic: topics[i].topic, commandTopic: `${topics[i].topic}/on`, valueType: "boolean" },
      ...(type === "dimmable_light" ? { level: { stateTopic: topics[7].topic, commandTopic: `${topics[7].topic}/on`, valueType: "number" } } : {}),
    },
  })), configRevision: 12, draftRevision: 14, dirty: false };
  let controller = { started: true, busy: false, devices: [{ id: "fixture-node", name: "Торшер в гостиной", mqttId: "matter_a31f", connected: true, controls: [{ id: "ep1_on", endpoint: 1, name: "Питание", type: "switch", readonly: false, reachable: true, value: "1", stateTopic: "/devices/matter_a31f/controls/ep1_on", commandTopic: "/devices/matter_a31f/controls/ep1_on/on" }, { id: "ep1_level", endpoint: 1, name: "Яркость", type: "range", readonly: false, reachable: true, value: "65", min: 0, max: 100, units: "%", stateTopic: "/devices/matter_a31f/controls/ep1_level", commandTopic: "/devices/matter_a31f/controls/ep1_level/on" }] }] };
  let topicRequests = 0; let statusRequests = 0; let fail = false; let saveFail = false; let applied = 0;
  const mutations = [];
  await page.route("**/api/v1/**", async route => {
    const request = route.request(); const path = new URL(request.url()).pathname.replace("/api/v1", "");
    const body = request.postDataJSON(); let payload = {};
    if (request.method() !== "GET") mutations.push({ path, body, method: request.method() });
    if (fail) return route.fulfill({ status: 503, json: { error: "Тест потери соединения" } });
    if (path === "/mqtt/topics") { topicRequests++; payload = topics; }
    else if (path === "/status") { statusRequests++; payload = { mqtt: { connected: true, url: "mqtt://wb.local:1883", topics: topics.length }, matter: { started: true, commissioned: false, fabrics: 0 } }; }
    else if (path === "/config") payload = { mqtt: { url: "mqtt://wb.local:1883" }, bridge: { name: "Matter Bridge" } };
    else if (path === "/matter/commissioning") payload = { commissioned: false, fabrics: 0, qrPairingCode: "MT:FIXTURE-ONLY-NOT-A-PAIRING-CODE", manualPairingCode: "0000-000-0000" };
    else if (path === "/devices" && request.method() === "GET") payload = draft;
    else if (path === "/devices" && request.method() === "POST") {
      if (saveFail) return route.fulfill({ status: 400, json: { error: "Укажите точный MQTT state topic" } });
      draft = { ...draft, dirty: true, draftRevision: draft.draftRevision + 1, devices: [...draft.devices, { ...body.device, id: "fixture-new", endpointId: null }] }; payload = { draft };
    } else if (path.startsWith("/devices/") && request.method() === "DELETE") { draft = { ...draft, dirty: true, draftRevision: draft.draftRevision + 1, devices: draft.devices.filter(device => device.id !== path.split("/")[2]) }; payload = draft; }
    else if (path === "/config/validate") payload = { valid: true, errors: [], warnings: [], diff: { added: [{ id: "fixture-new", name: "Тестовая лампа", endpointId: 9 }], updated: [], replaced: [], removed: [{ id: "fixture-0", name: "Свет в гостиной", endpointId: 2 }] } };
    else if (path === "/config/apply") { applied++; draft = { ...draft, dirty: false, configRevision: draft.configRevision + 1 }; payload = { draft }; }
    else if (path === "/controller/devices") payload = controller;
    else if (path === "/controller/devices/fixture-node" && request.method() === "PUT") { controller.devices[0].name = body.name; payload = controller; }
    else if (path.includes("/controls/")) payload = controller;
    await route.fulfill({ json: payload });
  });
  await page.reload();
  await page.getByText("Свет в гостиной", { exact: true }).waitFor();
  const light = deviceGroup("Свет в гостиной");
  const lightBinding = light.getByRole("table", { name: "MQTT-топики" }).locator(".device-binding");
  assert.deepEqual(await lightBinding.locator(":scope > *").allTextContents(), ["Состояние", topics[0].topic, "23.6"]);
  const dimmer = deviceGroup("Подсветка кухни");
  assert.equal(await dimmer.locator(".device-row + .device-bindings-row").count(), 1);
  const dimmerBindings = dimmer.locator(".device-binding");
  assert.equal(await dimmerBindings.count(), 2);
  assert.deepEqual(await dimmerBindings.last().locator(":scope > *").allTextContents(), ["Яркость", topics[7].topic, "24.1"]);
  topics[0] = { ...topics[0], value: "0" };
  await emit("mqtt.topic");
  await light.getByText("0", { exact: true }).waitFor();
  check("Devices display only the attribute, State topic and live value for each MQTT binding");
  for (const [label, path] of [["Сторонние Matter", "/controller"], ["Подключение Matter", "/commissioning"], ["MQTT-топики", "/mqtt"]]) {
    await nav(label);
    assert.equal(new URL(page.url()).pathname, path);
    assert.equal(await navLink(label).getAttribute("aria-current"), "page");
    const response = await page.reload();
    assert.equal(response?.status(), 200);
    await page.getByRole("heading", { name: label, exact: true }).waitFor();
  }
  await page.getByRole("link", { name: "Matter Bridge — Устройства" }).click();
  assert.equal(new URL(page.url()).pathname, "/");
  await page.getByRole("heading", { name: "Устройства", exact: true }).waitFor();
  await page.goBack();
  await page.getByRole("heading", { name: "MQTT-топики", exact: true }).waitFor();
  await page.goForward();
  await page.getByRole("heading", { name: "Устройства", exact: true }).waitFor();
  check("Section URLs survive reload, logo opens Devices, and browser history restores sections");
  for (const theme of ["dark", "light"]) {
    await page.getByLabel("Тема интерфейса").selectOption(theme);
    for (const [label, slug] of [["Устройства", "devices"], ["Сторонние Matter", "controller"], ["MQTT-топики", "mqtt"], ["Подключение Matter", "commissioning"]]) {
      await nav(label); await wait(150); await page.evaluate(() => document.fonts.ready); await screenshot(`${slug}-${theme}`);
    }
  }
  check("Eight desktop screenshots: all pages in both themes, local fonts loaded");
  await page.getByLabel("Тема интерфейса").selectOption("dark");
  await nav("MQTT-топики");
  await page.getByLabel("Поиск MQTT-топиков").fill("температура");
  assert.equal(await page.locator(".topic-table tbody tr").count(), 4);
  assert.equal(await page.locator("mark").count(), 4);
  await page.getByLabel("Очистить поиск").click();
  await page.getByLabel("Фильтр MQTT-топиков").selectOption("errors");
  assert.equal(await page.locator(".topic-table tbody tr").count(), 1);
  await page.getByLabel("Фильтр MQTT-топиков").selectOption("all");
  await page.getByRole("columnheader", { name: "Значение" }).getByRole("button").click();
  assert.equal(await page.locator(".value-cell").first().textContent(), "0");
  await page.getByRole("button", { name: "По устройствам", exact: true }).click();
  assert.equal(await page.locator(".topic-group").count(), 4);
  await page.locator(".topic-group button").first().click();
  assert.equal(await page.locator(".topic-group button").first().getAttribute("aria-expanded"), "false");
  await screenshot("mqtt-grouped-dark");
  await page.getByRole("button", { name: "Плоский список", exact: true }).click();
  await page.getByRole("button", { name: "Копировать MQTT-топик", exact: true }).first().click();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^\/devices\//);
  await page.locator(".topic-link").first().click();
  await page.getByRole("heading", { name: "Исходные metadata" }).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("dialog[open]").count(), 0);
  check("Search highlights, filters, sorting, device groups, clipboard, metadata, Escape");
  await page.getByLabel("Поиск MQTT-топиков").fill("no-such-topic");
  await page.getByRole("heading", { name: "Ничего не найдено" }).waitFor();
  await page.getByRole("button", { name: "Сбросить фильтры" }).click();
  await nav("Устройства");
  await page.getByRole("button", { name: "Создать устройство", exact: true }).click();
  await page.getByLabel("Название", { exact: true }).fill("Тестовая лампа");
  saveFail = true;
  await page.getByRole("button", { name: "Сохранить в черновик" }).click();
  await page.getByRole("dialog").getByRole("alert").waitFor();
  saveFail = false;
  await page.getByLabel("State topic", { exact: true }).fill("/devices/test/controls/on");
  assert.equal(await page.getByLabel("Command topic").inputValue(), "/devices/test/controls/on/on");
  await screenshot("editor-dark");
  await page.getByRole("button", { name: "Сохранить в черновик" }).click();
  await page.getByText("Тестовая лампа", { exact: true }).waitFor();
  const newDevice = deviceGroup("Тестовая лампа");
  await newDevice.getByText("/devices/test/controls/on", { exact: true }).waitFor();
  await newDevice.locator(".device-binding").getByText("Нет данных", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Удалить Свет в гостиной", exact: true }).click();
  await page.getByRole("button", { name: "Удалить из черновика", exact: true }).click();
  await page.getByRole("button", { name: "Проверить и применить" }).click();
  await page.getByRole("dialog").waitFor(); assert.equal(applied, 0);
  assert.match(await page.getByRole("dialog").textContent(), /endpoint 2/);
  await screenshot("apply-confirmation-dark");
  await page.getByRole("button", { name: "Применить", exact: true }).click();
  await wait(150); assert.equal(applied, 1);
  assert.equal(mutations.find(item => item.path === "/config/apply").body.expectedConfigRevision, 12);
  check("Editor validation is visible inside modal; draft/delete/apply preserve confirmation and revisions");
  await nav("Сторонние Matter");
  await page.getByRole("button", { name: "Выкл", exact: true }).click();
  await wait(150);
  assert.match(await page.locator(".controller-control").first().textContent(), /1/);
  assert.equal(mutations.at(-1).body.value, "0");
  await page.getByRole("button", { name: "Переименовать", exact: true }).click();
  await page.getByLabel("Название устройства", { exact: true }).fill("Торшер — новое имя");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await page.getByRole("heading", { name: "Торшер — новое имя" }).waitFor();
  check("Controller commands retain confirmed state; rename uses shared dialog");
  await nav("MQTT-топики");
  topics = Array.from({ length: 10000 }, (_, i) => ({ topic: `/devices/load_${Math.floor(i / 100)}/controls/channel_${i}`, value: String(i), metadata: { title: `Канал ${i}` }, updatedAt: fixtureTime }));
  await emit("mqtt.topic"); await wait(500);
  assert.match(await page.locator(".table-footer").textContent(), /10000/);
  const rendered = await page.locator(".topic-link").count(); assert.ok(rendered < 80);
  await page.locator(".topic-scroll").evaluate(element => { element.scrollTop = element.scrollHeight; });
  await wait(150); await page.getByRole("button", { name: "/devices/load_99/controls/channel_9999", exact: true }).waitFor();
  await page.locator(".topic-scroll").evaluate(element => { element.scrollTop = 0; });
  const statusBefore = statusRequests; const topicBefore = topicRequests;
  const start = performance.now();
  for (let i = 0; i < 20; i++) { topics[0] = { ...topics[0], value: `live-${i}`, updatedAt: new Date().toISOString() }; await emit("mqtt.topic"); await wait(40); }
  await wait(500);
  await page.getByText("live-19", { exact: true }).waitFor();
  assert.equal(statusRequests, statusBefore);
  assert.ok(topicRequests - topicBefore <= 5);
  check("10000 topics virtualized; continuous SSE updates visible without full refresh", { renderedRows: rendered, mqttRequests: topicRequests - topicBefore, durationMs: Math.round(performance.now() - start) });
  await screenshot("mqtt-10000-dark");
  await page.evaluate(() => window.__streams.forEach(stream => stream.onerror?.()));
  await page.getByText(/Нет связи с сервером/).waitFor();
  await screenshot("connection-lost-dark");
  await page.evaluate(() => window.__streams.forEach(stream => stream.onopen?.()));
  await wait(400);
  await page.getByRole("button", { name: "Свернуть меню", exact: true }).click();
  await wait(200); assert.equal(await page.locator(".sidebar").evaluate(el => el.getBoundingClientRect().width), 64);
  await page.getByRole("button", { name: "Развернуть меню", exact: true }).click();
  await page.getByLabel("Тема интерфейса").selectOption("system");
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.locator('html[data-theme="light"]').waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [label, slug] of [["Устройства", "devices"], ["Сторонние Matter", "controller"], ["MQTT-топики", "mqtt"], ["Подключение Matter", "commissioning"]]) {
    await nav(label); await wait(150);
    await screenshot(`${slug}-mobile-light`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Mobile overflow: ${label}`);
  }
  check("Sidebar collapse, system theme, reduced motion, four mobile pages without page overflow");
  await page.setViewportSize({ width: 1440, height: 1000 });
  fail = true; await emit("config.applied"); await wait(400);
  await page.getByRole("button", { name: "Повторить", exact: true }).waitFor();
  fail = false; await page.getByRole("button", { name: "Повторить", exact: true }).click();
  await wait(300); assert.equal(await page.getByRole("alert").count(), 0);
  check("Load failure preserves last snapshot and retry recovers");
  assert.deepEqual(errors.filter(error => !error.includes("status of 400")), []);
  await writeFile(`${output}/results.json`, JSON.stringify({ results, browserErrors: errors.filter(error => !error.includes("status of 400")) }, null, 2));
} finally { await browser.close(); }
