import { useCallback, useEffect, useMemo, useState, type MouseEvent } from "react";
import { Activity, Boxes, Cable, Check, ChevronRight, CircleDot, Cpu, House, Lightbulb, Monitor, Moon, PanelLeftClose, PanelLeftOpen, Pencil, Plus, Radio, Search, Sun, Thermometer, Trash2, Unplug, Blinds, Waves, type LucideIcon } from "lucide-react";
import { MqttPage } from "./MqttPage";
import { EmptyState, Loading, Modal, PageHeader, StatusDot, readPreference, savePreference, useDialog, CopyButton } from "./ui";
import { isReadonly, mqttTitle } from "./mqttModel";
import { useBridgeData } from "./useBridgeData";
import QRCode from "qrcode";
import { deviceTemplates, templateFor, type AttributeDefinition } from "../shared/deviceTemplates";
import type { AttributeBinding, DeviceDraftResponse, MatterCommissioningInfo, MatterDeviceConfig, MatterDeviceType, MqttTopicInfo } from "../shared/types";
import { api } from "./api";
import { ControllerPage } from "./ControllerPage";

const sections = {
  devices: { path: "/", label: "Устройства", icon: Boxes },
  controller: { path: "/controller", label: "Сторонние Matter", icon: Cable },
  mqtt: { path: "/mqtt", label: "MQTT-топики", icon: Activity },
  commissioning: { path: "/commissioning", label: "Подключение Matter", icon: CircleDot },
};
const navigation = Object.values(sections);

function currentSection() {
  const pathname = window.location.pathname.replace(/\/$/, "") || "/";
  return navigation.find(section => section.path === pathname) ?? sections.devices;
}

type EditableDevice = Omit<MatterDeviceConfig, "id" | "endpointId"> & { id?: string; endpointId?: number | null };

export function App() {
  const [section, setSection] = useState(currentSection);
  const { draft, setDraft, topics, status, config, commissioning, setCommissioning, loadError, live, refresh } = useBridgeData();
  const [editor, setEditor] = useState<EditableDevice>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState(() => readPreference("wb-sidebar", "expanded") === "collapsed");
  const [theme, setTheme] = useState(() => readPreference("wb-theme", "system"));
  const dialog = useDialog();
  const syncSection = useCallback(() => {
    const nextSection = currentSection();
    setSection(nextSection);
    if (nextSection !== sections.devices) setEditor(undefined);
  }, []);
  useEffect(() => {
    window.addEventListener("popstate", syncSection);
    return () => window.removeEventListener("popstate", syncSection);
  }, [syncSection]);
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const applyTheme = () => { const resolved = theme === "system" ? media.matches ? "dark" : "light" : theme; document.documentElement.dataset.theme = resolved; document.querySelector('meta[name="theme-color"]')?.setAttribute("content", resolved === "dark" ? "#101113" : "#f7f8fa"); };
    applyTheme(); savePreference("wb-theme", theme); media.addEventListener("change", applyTheme);
    return () => media.removeEventListener("change", applyTheme);
  }, [theme]);

  const navigate = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const { href, pathname } = event.currentTarget;
    if (href === window.location.href) return;
    window.history.pushState(null, "", pathname);
    syncSection();
    window.scrollTo(0, 0);
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await action(); } catch (e) { setError(messageOf(e)); }
    finally { setBusy(false); }
  };

  const saveDevice = (device: EditableDevice) => run(async () => {
    if (!draft) return;
    const { id, endpointId: _endpointId, ...payload } = device;
    const result = id
      ? await api.updateDevice(id, payload, draft.draftRevision)
      : await api.createDevice(payload, draft.draftRevision);
    setDraft(result.draft); setEditor(undefined);
  });

  const apply = () => run(async () => {
    if (!draft) return;
    const validation = await api.validate();
    if (!validation.valid) {
      setError(validation.errors.map(issue => `${issue.path}: ${issue.message}`).join("\n"));
      return;
    }
    const diff = validation.diff;
    const lines = [
      ...diff.added.map(item => `＋ ${item.name}: endpoint ${item.endpointId}`),
      ...diff.updated.map(item => `~ ${item.name}: endpoint ${item.endpointId}`),
      ...diff.replaced.map(item => `↻ ${item.name}: endpoint ${item.oldEndpointId} → ${item.newEndpointId}`),
      ...diff.removed.map(item => `− ${item.name}: endpoint ${item.endpointId}`),
    ];
    const summary = lines.length ? lines.join("\n") : "Изменений endpoints нет";
    if (!await dialog({ title: "Применить изменения?", body: summary, confirm: "Применить" })) return;
    const result = await api.apply(draft.draftRevision, draft.configRevision);
    setDraft(result.draft);
    await refresh();
  });

  return <div className={`app-shell ${collapsed ? "sidebar-collapsed" : ""}`}>
    <a className="skip-link" href="#main-content">Перейти к содержимому</a>
    <aside className="sidebar">
      <a className="brand" href={sections.devices.path} aria-label="Matter Bridge — Устройства" onClick={navigate}><span className="brand-mark"><MatterMark /></span><div className="sidebar-label"><strong>Matter Bridge</strong><small>WIREN BOARD</small></div></a>
      <nav aria-label="Основная навигация">
        {navigation.map(({ path, label, icon: Icon }) => (
          <a key={path} href={path} aria-label={label} aria-current={section.path === path ? "page" : undefined} title={label} onClick={navigate}>
            <Icon size={17} /><span className="sidebar-label">{label}</span>
          </a>
        ))}
      </nav>
      <div className="sidebar-bottom"><div className="connection-summary" aria-label="Состояние сервисов">
        <div title={status?.mqtt.connected ? "MQTT подключён" : "MQTT недоступен"}><Radio size={15} /><span className="sidebar-label">MQTT</span><StatusDot ok={status?.mqtt.connected} label={status?.mqtt.connected ? "На связи" : "Нет связи"} /></div>
        <div title={status?.matter.started ? "Matter запущен" : "Matter недоступен"}><Cpu size={15} /><span className="sidebar-label">Matter</span><StatusDot ok={status?.matter.started} label={status?.matter.started ? "Запущен" : "Ожидание"} /></div>
      </div><div className="sidebar-footer"><button className="icon-button collapse-button" title={collapsed ? "Развернуть меню" : "Свернуть меню"} aria-label={collapsed ? "Развернуть меню" : "Свернуть меню"} aria-expanded={!collapsed} onClick={() => { setCollapsed(!collapsed); savePreference("wb-sidebar", collapsed ? "expanded" : "collapsed"); }}>{collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}</button></div></div>
    </aside>
    <div className="workspace"><header className="toolbar"><div className="breadcrumbs"><House size={14} /><span>Matter Bridge</span><ChevronRight size={12} /><strong>{section.label}</strong></div><div className="toolbar-right"><span className="toolbar-live"><StatusDot ok={live} label={live ? "Синхронизировано" : "Соединение…"} /></span><div className="theme-control">{theme === "dark" ? <Moon size={14} /> : theme === "light" ? <Sun size={14} /> : <Monitor size={14} />}<select aria-label="Тема интерфейса" value={theme} onChange={event => setTheme(event.target.value)}><option value="system">Системная</option><option value="dark">Тёмная</option><option value="light">Светлая</option></select></div></div></header>
    <main className="content" id="main-content">
      {error && !editor && <div className="alert" role="alert"><pre>{error}</pre><button className="icon-button" aria-label="Закрыть ошибку" onClick={() => setError("")}>×</button></div>}
      {loadError && <div className="alert" role="alert"><span>Не удалось обновить данные: {loadError}</span><button className="button ghost" onClick={() => void refresh()}>Повторить</button></div>}
      {!live && draft && <div className="connection-banner" role="status"><Unplug size={16} />Нет связи с сервером. Переподключение…</div>}
      {!draft && !loadError && <Loading label="Подключение к Matter Bridge…" />}
      {section === sections.devices && <DevicesPage
        draft={draft} topics={topics} matterStarted={Boolean(status?.matter.started)} mqttConnected={Boolean(status?.mqtt.connected)} busy={busy}
        onCreate={() => setEditor(newDevice("on_off_light"))}
        onEdit={device => setEditor(structuredClone(device))}
        onDelete={device => run(async () => {
          if (!draft || !await dialog({ title: `Удалить «${device.name}»?`, body: "Устройство будет удалено из черновика. После применения изменений endpoint будет удалён из Matter.", confirm: "Удалить из черновика", danger: true })) return;
          setDraft(await api.deleteDevice(device.id, draft.draftRevision));
        })}
        onApply={apply}
        onDiscard={() => run(async () => { if (draft) setDraft(await api.discard(draft.draftRevision)); })}
      />}
      {section === sections.mqtt && <MqttPage topics={topics} status={status} config={config} live={live} />}
      {section === sections.controller && <ControllerPage />}
      {section === sections.commissioning && <CommissioningPage data={commissioning} busy={busy} onReset={() => run(async () => {
        if (!await dialog({ title: "Сбросить подключения Matter?", body: "Мост будет отключён от умных домов. Список устройств, endpoint registry и сторонние Matter-устройства сохранятся.", confirm: "Сбросить Matter", danger: true })) return;
        setCommissioning(await api.resetMatter());
      })} />}
    </main></div>
    {editor && draft && <DeviceEditor device={editor} topics={topics} busy={busy} error={error} onCancel={() => setEditor(undefined)} onSave={saveDevice} />}
  </div>;
}

function DevicesPage(props: {
  draft?: DeviceDraftResponse; topics: MqttTopicInfo[]; matterStarted: boolean; mqttConnected: boolean; busy: boolean;
  onCreate(): void; onEdit(device: MatterDeviceConfig): void; onDelete(device: MatterDeviceConfig): void; onApply(): void; onDiscard(): void;
}) {
  const devices = props.draft?.devices ?? [];
  const [search, setSearch] = useState("");
  const visible = devices.filter(device => `${device.name} ${device.room ?? ""} ${deviceTemplates[device.type].label}`.toLowerCase().includes(search.toLowerCase()));
  const byTopic = useMemo(() => new Map(props.topics.map(topic => [topic.topic, topic])), [props.topics]);
  return <>
    <PageHeader title="Устройства">
      <button className="button primary" disabled={!props.draft || props.busy} onClick={props.onCreate}><Plus size={16} />Создать устройство</button>
    </PageHeader>
    {props.draft?.dirty && <div className="draft-bar">
      <span><strong>Есть неприменённые изменения</strong></span>
      <div><button className="button ghost" disabled={props.busy} onClick={props.onDiscard}>Отменить</button><button className="button accent" disabled={props.busy} onClick={props.onApply}>Проверить и применить</button></div>
    </div>}
    {!props.draft ? <div className="empty"><p>Данные устройств ещё не загружены.</p></div> : !devices.length ? <EmptyState icon={Boxes} title="Пока нет Matter-устройств"><button className="button primary" onClick={props.onCreate}><Plus size={16} />Создать первое устройство</button></EmptyState>
      : <section className="panel"><div className="panel-toolbar"><div className="search-field"><Search size={16} /><input aria-label="Поиск устройств" placeholder="Найти устройство или помещение…" value={search} onChange={event => setSearch(event.target.value)} /></div><span className="muted-text">{visible.length} устройств</span></div><div className="table-overflow"><table className="device-table"><thead><tr><th>Устройство</th><th>Тип</th><th>Endpoint</th><th>Атрибуты</th><th>Состояние</th><th><span className="sr-only">Действия</span></th></tr></thead><tbody>
        {visible.map(device => {
          const template = templateFor(device.type);
          const bindings = Object.entries(device.attributes);
          const health = deviceHealth(device, byTopic);
          const Icon = iconFor(device.type);
          return <tr key={device.id}>
            <td className="device-cell">
              <span className="device-name"><span className="device-icon"><Icon size={18} /></span><span><strong>{device.name}</strong>{device.room && <small>{device.room}</small>}</span></span>
              {bindings.length > 0 && <ul className="device-bindings" aria-label="MQTT-топики">
                {bindings.map(([key, binding]) => {
                  const label = template.attributes.find(attribute => attribute.key === key)?.label ?? key;
                  const topic = byTopic.get(binding.stateTopic);
                  const title = topic && mqttTitle(topic, "");
                  return <li className="device-binding" key={key}>
                    <div className="device-binding-summary">
                      <span>{label}</span>
                      {topic?.value === undefined ? <span className="muted-text">Нет данных</span> : <code className="device-binding-value">{topic.value === "" ? '""' : topic.value}</code>}
                    </div>
                    {title && title !== label && <span className="device-binding-title">{title}</span>}
                    {binding.stateTopic && <code className="device-binding-topic">{binding.stateTopic}</code>}
                    {binding.commandTopic && <div className="device-binding-command">Команда <code>{binding.commandTopic}</code></div>}
                  </li>;
                })}
              </ul>}
            </td>
            <td>{template.label}</td>
            <td className="mono">{device.endpointId === null ? <span className="muted-text">Не назначен</span> : <span className="endpoint-id">{device.endpointId}</span>}</td>
            <td className="mono">{bindings.length}</td>
            <td><div className="device-status"><span className={`pill ${health.ok && props.mqttConnected ? "ok" : "warn"}`}>{props.mqttConnected ? health.label : "MQTT недоступен"}</span>{device.endpointId !== null && <span className={`pill ${props.matterStarted ? "ok" : "warn"}`}>{props.matterStarted ? "Matter" : "Matter недоступен"}</span>}</div></td>
            <td><span className="row-actions"><button className="icon-button" disabled={props.busy} title={`Редактировать ${device.name}`} aria-label={`Редактировать ${device.name}`} onClick={() => props.onEdit(device)}><Pencil size={15} /></button><button className="icon-button danger" disabled={props.busy} title={`Удалить ${device.name}`} aria-label={`Удалить ${device.name}`} onClick={() => props.onDelete(device)}><Trash2 size={15} /></button></span></td>
          </tr>;
        })}
        </tbody></table></div>{!visible.length && <EmptyState icon={Search} title="Устройства не найдены" />}</section>}

  </>;
}

function DeviceEditor({ device: initial, topics, busy, error, onCancel, onSave }: { device: EditableDevice; topics: MqttTopicInfo[]; busy: boolean; error: string; onCancel(): void; onSave(device: EditableDevice): void }) {
  const [device, setDevice] = useState(initial);
  const template = templateFor(device.type);
  const topicNames = topics.map(topic => topic.topic);

  const changeType = (type: MatterDeviceType) => {
    const next = newDevice(type);
    setDevice({ ...device, type, attributes: next.attributes });
  };
  const toggleAttribute = (definition: AttributeDefinition, enabled: boolean) => {
    const attributes = { ...device.attributes };
    if (enabled) attributes[definition.key] = defaultBinding(definition);
    else delete attributes[definition.key];
    setDevice({ ...device, attributes });
  };
  const updateBinding = (key: string, patch: Partial<AttributeBinding>) => {
    setDevice({ ...device, attributes: { ...device.attributes, [key]: { ...device.attributes[key], ...patch } } });
  };

  return <Modal title={device.name || "Matter-устройство"} eyebrow={device.id ? "Редактирование" : "Новое устройство"} className="editor-modal" busy={busy} onClose={onCancel} footer={<><button className="button ghost" disabled={busy} onClick={onCancel}>Отмена</button><button className="button primary" disabled={busy || !device.name.trim()} onClick={() => onSave(device)}>Сохранить в черновик</button></>}>
      <div className="editor-body">
        {error && <div className="alert" role="alert"><pre>{error}</pre></div>}
        <section className="form-section"><div className="section-number">1</div><div className="section-content"><h3>Тип и название</h3>
          <div className="field-grid"><label>Тип Matter<select value={device.type} onChange={e => changeType(e.target.value as MatterDeviceType)}>{Object.values(deviceTemplates).map(item => <option key={item.type} value={item.type}>{item.label}</option>)}</select></label>
            <label>Название<input maxLength={32} value={device.name} onChange={e => setDevice({ ...device, name: e.target.value })} placeholder="Свет в гостиной" /></label>
            <label>Помещение<input maxLength={32} value={device.room ?? ""} onChange={e => setDevice({ ...device, room: e.target.value })} placeholder="Гостиная" /></label></div>
        </div></section>
        <section className="form-section"><div className="section-number">2</div><div className="section-content"><h3>Атрибуты</h3>
          <datalist id="mqtt-topics">{topicNames.map(topic => <option key={topic} value={topic} />)}</datalist>
          <div className="bindings">{template.attributes.map(definition => {
            const binding = device.attributes[definition.key];
            return <div className={`binding ${binding ? "enabled" : ""}`} key={definition.key}>
              <div className="binding-title"><span><strong>{definition.label}</strong><small>{definition.required ? "Обязательный" : "Опциональный"} · {definition.writable ? "чтение и управление" : "только чтение"}</small></span>
                {!definition.required && <label className="switch"><input type="checkbox" aria-label={definition.label} checked={Boolean(binding)} onChange={e => toggleAttribute(definition, e.target.checked)} /><span /></label>}</div>
              {binding && <BindingFields definition={definition} binding={binding} topics={topics} onChange={patch => updateBinding(definition.key, patch)} />}
            </div>;
          })}</div>
        </div></section>
        <section className="form-section"><div className="section-number">3</div><div className="section-content"><h3>Предпросмотр endpoint</h3>
          <div className="endpoint-preview"><span className="mono">{initial.endpointId ?? "новый ID после применения"}</span><span>{deviceTemplates[device.type].label}</span>
            {initial.id && initial.type !== device.type && <strong>Endpoint {initial.endpointId} будет удалён, затем будет создан новый endpoint.</strong>}
          </div>
        </div></section>
      </div>
  </Modal>;
}

function BindingFields({ definition, binding, topics, onChange }: { definition: AttributeDefinition; binding: AttributeBinding; topics: MqttTopicInfo[]; onChange(patch: Partial<AttributeBinding>): void }) {
  const converter = binding.converter ?? {};
  const topic = topics.find(item => item.topic === binding.stateTopic);
  const updateConverter = (patch: Record<string, unknown>) => onChange({ converter: { ...converter, ...patch } });
  const stateChanged = (stateTopic: string) => onChange({ stateTopic, commandTopic: definition.writable && (!binding.commandTopic || binding.commandTopic === `${binding.stateTopic}/on`) ? `${stateTopic}/on` : binding.commandTopic });
  return <div className="binding-fields">
    <label>State topic<input list="mqtt-topics" value={binding.stateTopic} onChange={e => stateChanged(e.target.value)} placeholder="/devices/.../controls/..." /></label>
    {definition.writable && <label>Command topic<input list="mqtt-topics" value={binding.commandTopic ?? ""} onChange={e => onChange({ commandTopic: e.target.value })} placeholder="/devices/.../controls/.../on" /></label>}
    {topic && <div className="topic-hint"><code>{topic.value ?? "нет значения"}</code><span>{isReadonly(topic) ? "readonly" : "writable"}</span><span>{topic.error ? `error: ${topic.error}` : "без ошибок"}</span><time>{topic.updatedAt ? new Date(topic.updatedAt).toLocaleString("ru") : "ещё не обновлялся"}</time><small>{JSON.stringify(topic.metadata)}</small></div>}
    <details><summary>Преобразование значения</summary><div className="converter-grid">
      {binding.valueType === "boolean" && <><label>Значение true<input value={converter.trueValue ?? "1"} onChange={e => updateConverter({ trueValue: e.target.value })} /></label><label>Значение false<input value={converter.falseValue ?? "0"} onChange={e => updateConverter({ falseValue: e.target.value })} /></label></>}
      {binding.valueType === "number" && <><label>Scale<input type="number" step="any" value={converter.scale ?? 1} onChange={e => updateConverter({ scale: Number(e.target.value) })} /></label><label>Offset<input type="number" step="any" value={converter.offset ?? 0} onChange={e => updateConverter({ offset: Number(e.target.value) })} /></label><label>Min<input type="number" step="any" value={converter.min ?? ""} onChange={e => updateConverter({ min: optionalNumber(e.target.value) })} /></label><label>Max<input type="number" step="any" value={converter.max ?? ""} onChange={e => updateConverter({ max: optionalNumber(e.target.value) })} /></label></>}
      {binding.valueType === "enum" && <label className="wide">Enum JSON<input value={JSON.stringify(converter.enum ?? {})} onChange={e => { try { updateConverter({ enum: JSON.parse(e.target.value) }); } catch { /* allow correction without replacing last valid value */ } }} /></label>}
      <label className="check"><input type="checkbox" checked={converter.invert ?? false} onChange={e => updateConverter({ invert: e.target.checked })} /> Инвертировать</label>
    </div></details>
  </div>;
}

function CommissioningPage({ data, busy, onReset }: { data?: MatterCommissioningInfo; busy: boolean; onReset(): void }) {
  const commissioned = data?.commissioned ?? false;
  const qrCode = commissioned ? undefined : data?.qrPairingCode;
  const manualCode = commissioned ? undefined : data?.manualPairingCode;
  const canPair = Boolean(qrCode || manualCode);
  const [qr, setQr] = useState<{ code: string; url: string }>();
  useEffect(() => {
    if (!qrCode) {
      setQr(undefined);
      return;
    }
    let disposed = false;
    void QRCode.toDataURL(qrCode, { width: 260, margin: 2 }).then(url => {
      if (!disposed) setQr({ code: qrCode, url });
    }).catch(() => { /* Manual pairing code remains available. */ });
    return () => { disposed = true; };
  }, [qrCode]);
  return <><PageHeader title="Подключение Matter" />
    <div className="commissioning-grid">
      <section className="panel pairing-card">
        <div className={`big-status ${commissioned ? "connected" : ""}`}>{commissioned ? <Check size={25} /> : <CircleDot size={25} />}</div>
        <h2>{commissioned ? "Мост подключён" : canPair ? "Готов к подключению" : "Ожидание Matter"}</h2>
        {commissioned && <p>Подключено Matter-сетей: {data?.fabrics}</p>}
        {qrCode && qr?.code === qrCode && <img src={qr.url} alt="QR-код подключения Matter" />}
        {manualCode && <div className="manual-code">
          <span>{manualCode.replace(/^(\d{4})(\d{3})(\d{4})$/, "$1-$2-$3")}</span>
          <CopyButton value={manualCode} label="Копировать код подключения" />
        </div>}
        {!commissioned && !canPair && <p>Код появится после запуска Matter.</p>}
      </section>
      <section className="panel instructions">
        {commissioned ? <>
          <h3>Как добавить мост в другой умный дом</h3>
          <ol>
            <li>Откройте настройки моста в приложении умного дома, к которому он уже подключён.</li>
            <li>Включите режим сопряжения или выберите добавление в другую систему. Скопируйте код, который выдаст приложение.</li>
            <li>В новом приложении добавьте Matter-устройство и введите этот код, пока действует режим сопряжения.</li>
          </ol>
        </> : <>
          <h3>Первое подключение</h3>
          <ol>
            <li>Подключите телефон к сети WB.</li>
            <li>Выберите добавление Matter-устройства в приложении умного дома.</li>
            <li>Отсканируйте QR-код или введите код с этой страницы.</li>
          </ol>
        </>}
        <hr />
        <h3>Сброс подключений Matter</h3>
        <p id="matter-reset-description">Сброс отключит мост от всех умных домов. Чтобы снова управлять его устройствами через Matter, добавьте мост заново в нужных приложениях.</p>
        <button className="button danger-button" aria-describedby="matter-reset-description" disabled={busy || (!commissioned && !canPair)} onClick={onReset}>Сбросить Matter</button>
      </section>
    </div>
  </>;
}

function MatterMark() {
  return <svg width="24" height="24" viewBox="0 0 74.325 72.644" fill="currentColor" aria-hidden="true">
    <path d="M65.715 32.905c-7.996 2.19-15.164 7.406-19.636 15.152s-5.407 16.568-3.306 24.587l7.835-4.526a23.9 23.9 0 0 1 1.105-11.836l18.309 10.569 4.303-2.487v-4.967L56.016 48.829a23.92 23.92 0 0 1 9.699-6.879z" />
    <path d="M8.607 32.905v9.045a23.91 23.91 0 0 1 9.699 6.879L0 59.398v4.967l4.303 2.487 18.306-10.569c1.39 3.868 1.726 7.938 1.108 11.836l7.832 4.526c2.101-8.02 1.167-16.841-3.306-24.587A32.52 32.52 0 0 0 8.607 32.905z" />
    <path d="M37.161 0l-4.303 2.484v21.138c-4.046-.731-7.736-2.476-10.804-4.961l-7.838 4.522c5.895 5.83 14 9.429 22.946 9.429s17.051-3.599 22.946-9.429l-7.835-4.522a23.92 23.92 0 0 1-10.807 4.961V2.484z" />
  </svg>;
}
function messageOf(error: unknown) { return error instanceof Error ? error.message : String(error); }
function optionalNumber(value: string) { return value === "" ? undefined : Number(value); }
function iconFor(type: MatterDeviceType): LucideIcon { return type.includes("light") ? Lightbulb : type === "humidity_sensor" ? Waves : type.includes("sensor") ? Thermometer : type === "heating_thermostat" ? Thermometer : type === "window_covering" ? Blinds : Unplug; }
function deviceHealth(device: MatterDeviceConfig, byName: Map<string, MqttTopicInfo>) { const values = Object.values(device.attributes).map(binding => byName.get(binding.stateTopic)); return values.length && values.every(topic => topic?.value !== undefined && !topic.error) ? { ok: true, label: "MQTT OK" } : { ok: false, label: "Нет данных" }; }

function defaultBinding(definition: AttributeDefinition): AttributeBinding {
  let enumMap: Record<string, string | number | boolean> | undefined;
  if (definition.key === "systemMode") enumMap = { "0": 0, "1": 4 };
  if (definition.key === "operationalStatus") enumMap = { "0": "stopped", "1": "opening", "2": "closing" };
  return {
    stateTopic: "", commandTopic: definition.writable ? "/on" : undefined, valueType: definition.valueType,
    converter: { unit: definition.defaultUnit, min: definition.min, max: definition.max, scale: 1, offset: 0, ...(enumMap ? { enum: enumMap } : {}) },
  };
}

function newDevice(type: MatterDeviceType): EditableDevice {
  const template = templateFor(type);
  return {
    name: "", room: "", type,
    attributes: Object.fromEntries(template.attributes.filter(attribute => attribute.required).map(attribute => [attribute.key, defaultBinding(attribute)])),
  };
}
