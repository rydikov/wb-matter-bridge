import { useEffect, useMemo, useState } from "react";
import { Activity, Boxes, Cable, Check, ChevronRight, CircleDot, Cpu, House, Lightbulb, Monitor, Moon, PanelLeftClose, PanelLeftOpen, Pencil, Plus, Radio, Search, Sun, Thermometer, Trash2, Unplug, Blinds, Waves, type LucideIcon } from "lucide-react";
import { MqttPage } from "./MqttPage";
import { EmptyState, Loading, Modal, PageHeader, Stat, StatusDot, readPreference, savePreference, useDialog, CopyButton } from "./ui";
import { isReadonly } from "./mqttModel";
import { useBridgeData } from "./useBridgeData";
import QRCode from "qrcode";
import { deviceTemplates, templateFor, type AttributeDefinition } from "../shared/deviceTemplates";
import type { AttributeBinding, DeviceDraftResponse, MatterDeviceConfig, MatterDeviceType, MqttTopicInfo } from "../shared/types";
import { api } from "./api";
import { ControllerPage } from "./ControllerPage";

type Tab = "devices" | "mqtt" | "commissioning" | "controller";
type EditableDevice = Omit<MatterDeviceConfig, "id" | "endpointId"> & { id?: string; endpointId?: number | null };

export function App() {
  const [tab, setTab] = useState<Tab>("devices");
  const { draft, setDraft, topics, status, config, commissioning, setCommissioning, loadError, live, refresh } = useBridgeData();
  const [editor, setEditor] = useState<EditableDevice>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState(() => readPreference("wb-sidebar", "expanded") === "collapsed");
  const [theme, setTheme] = useState(() => readPreference("wb-theme", "system"));
  const dialog = useDialog();
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const applyTheme = () => { const resolved = theme === "system" ? media.matches ? "dark" : "light" : theme; document.documentElement.dataset.theme = resolved; document.querySelector('meta[name="theme-color"]')?.setAttribute("content", resolved === "dark" ? "#101113" : "#f7f8fa"); };
    applyTheme(); savePreference("wb-theme", theme); media.addEventListener("change", applyTheme);
    return () => media.removeEventListener("change", applyTheme);
  }, [theme]);
  const sections = { devices: "Устройства", controller: "Сторонние Matter", mqtt: "MQTT-топики", commissioning: "Подключение Matter" };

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
      <div className="brand"><span className="brand-mark"><WayBridge /></span><div className="sidebar-label"><strong>Matter Bridge</strong><small>WIREN BOARD</small></div></div>
      <div className="workspace-label sidebar-label">Локальный мост <span>WB 8</span></div>
      <nav aria-label="Основная навигация">
        <Nav active={tab === "devices"} onClick={() => setTab("devices")} icon={Boxes}>Устройства</Nav>
        <Nav active={tab === "controller"} onClick={() => setTab("controller")} icon={Cable}>Сторонние Matter</Nav>
        <Nav active={tab === "mqtt"} onClick={() => setTab("mqtt")} icon={Activity}>MQTT-топики</Nav>
        <Nav active={tab === "commissioning"} onClick={() => setTab("commissioning")} icon={CircleDot}>Подключение Matter</Nav>
      </nav>
      <div className="sidebar-bottom"><div className="connection-summary" aria-label="Состояние сервисов">
        <div title={status?.mqtt.connected ? "MQTT подключён" : "MQTT недоступен"}><Radio size={15} /><span className="sidebar-label">MQTT</span><StatusDot ok={status?.mqtt.connected} label={status?.mqtt.connected ? "На связи" : "Нет связи"} /></div>
        <div title={status?.matter.started ? "Matter запущен" : "Matter недоступен"}><Cpu size={15} /><span className="sidebar-label">Matter</span><StatusDot ok={status?.matter.started} label={status?.matter.started ? "Запущен" : "Ожидание"} /></div>
      </div><div className="sidebar-footer"><span className="sidebar-label">Локальная инфраструктура</span><button className="icon-button collapse-button" title={collapsed ? "Развернуть меню" : "Свернуть меню"} aria-label={collapsed ? "Развернуть меню" : "Свернуть меню"} aria-expanded={!collapsed} onClick={() => { setCollapsed(!collapsed); savePreference("wb-sidebar", collapsed ? "expanded" : "collapsed"); }}>{collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}</button></div></div>
    </aside>
    <div className="workspace"><header className="toolbar"><div className="breadcrumbs"><House size={14} /><span>Matter Bridge</span><ChevronRight size={12} /><strong>{sections[tab]}</strong></div><div className="toolbar-right"><span className="toolbar-live"><StatusDot ok={live} label={live ? "Синхронизировано" : "Соединение…"} /></span><div className="theme-control">{theme === "dark" ? <Moon size={14} /> : theme === "light" ? <Sun size={14} /> : <Monitor size={14} />}<select aria-label="Тема интерфейса" value={theme} onChange={event => setTheme(event.target.value)}><option value="system">Системная</option><option value="dark">Тёмная</option><option value="light">Светлая</option></select></div></div></header>
    <main className="content" id="main-content">
      {error && !editor && <div className="alert" role="alert"><pre>{error}</pre><button className="icon-button" aria-label="Закрыть ошибку" onClick={() => setError("")}>×</button></div>}
      {loadError && <div className="alert" role="alert"><span>Не удалось обновить данные: {loadError}</span><button className="button ghost" onClick={() => void refresh()}>Повторить</button></div>}
      {!live && draft && <div className="connection-banner" role="status"><Unplug size={16} />Поток событий недоступен. Показаны последние полученные данные. Переподключение автоматически.</div>}
      {!draft && !loadError && <Loading label="Подключение к Matter Bridge…" />}
      {tab === "devices" && <DevicesPage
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
      {tab === "mqtt" && <MqttPage topics={topics} status={status} config={config} live={live} />}
      {tab === "controller" && <ControllerPage />}
      {tab === "commissioning" && <CommissioningPage data={commissioning} busy={busy} onOpen={() => run(async () => {
        setCommissioning(await api.openCommissioning());
      })} onReset={() => run(async () => {
        if (!await dialog({ title: "Сбросить Matter fabrics?", body: "Мост будет отключён от умных домов. Список устройств, endpoint registry и сторонние Matter-устройства сохранятся.", confirm: "Сбросить Matter", danger: true })) return;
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
  const healthy = devices.filter(device => deviceHealth(device, byTopic).ok && props.mqttConnected).length;
  return <>
    <PageHeader eyebrow="Matter-модель" title="Устройства" description="Только созданные здесь устройства публикуются в Matter.">
      <button className="button primary" disabled={!props.draft || props.busy} onClick={props.onCreate}><Plus size={16} />Создать устройство</button>
    </PageHeader>
    <div className="stats device-stats"><Stat label="Устройства моста" value={devices.length} detail="Созданы вручную" /><Stat label="Получают MQTT-данные" value={healthy} good={healthy > 0} /><Stat label="Ревизия конфигурации" value={<span className="mono">{props.draft ? `r${props.draft.configRevision}` : "—"}</span>} detail={props.draft?.dirty ? "Есть изменения в черновике" : "Конфигурация применена"} /></div>
    {props.draft?.dirty && <div className="draft-bar">
      <span><strong>Есть неприменённые изменения</strong><small>Проверьте изменения endpoints перед применением.</small></span>
      <div><button className="button ghost" disabled={props.busy} onClick={props.onDiscard}>Отменить</button><button className="button accent" disabled={props.busy} onClick={props.onApply}>Проверить и применить</button></div>
    </div>}
    {!props.draft ? <div className="empty"><p>Данные устройств ещё не загружены.</p></div> : !devices.length ? <EmptyState icon={Boxes} title="Пока нет Matter-устройств"><p>Создайте устройство и свяжите его атрибуты с MQTT-топиками.</p><button className="button primary" onClick={props.onCreate}><Plus size={16} />Создать первое устройство</button></EmptyState>
      : <section className="panel"><div className="panel-toolbar"><div className="search-field"><Search size={16} /><input aria-label="Поиск устройств" placeholder="Найти устройство или помещение…" value={search} onChange={event => setSearch(event.target.value)} /></div><span className="muted-text">{visible.length} устройств</span></div><div className="table-overflow"><table className="device-table"><thead><tr><th>Устройство</th><th>Тип</th><th>Endpoint</th><th>Атрибуты</th><th>Состояние</th><th><span className="sr-only">Действия</span></th></tr></thead><tbody>
        {visible.map(device => {
          const health = deviceHealth(device, byTopic);
          const Icon = iconFor(device.type);
          return <tr key={device.id}>
            <td><span className="device-name"><span className="device-icon"><Icon size={18} /></span><span><strong>{device.name}</strong><small>{device.room || "Помещение не указано"}</small></span></span></td>
            <td>{deviceTemplates[device.type].label}</td>
            <td className="mono">{device.endpointId === null ? <span className="muted-text">Не назначен</span> : <span className="endpoint-id">{device.endpointId}</span>}</td>
            <td className="mono">{Object.keys(device.attributes).length}</td>
            <td><div className="device-status"><span className={`pill ${health.ok && props.mqttConnected ? "ok" : "warn"}`}>{props.mqttConnected ? health.label : "MQTT недоступен"}</span>{device.endpointId !== null && <span className={`pill ${props.matterStarted ? "ok" : "warn"}`}>{props.matterStarted ? "Matter" : "Matter недоступен"}</span>}</div></td>
            <td><span className="row-actions"><button className="icon-button" disabled={props.busy} title={`Редактировать ${device.name}`} aria-label={`Редактировать ${device.name}`} onClick={() => props.onEdit(device)}><Pencil size={15} /></button><button className="icon-button danger" disabled={props.busy} title={`Удалить ${device.name}`} aria-label={`Удалить ${device.name}`} onClick={() => props.onDelete(device)}><Trash2 size={15} /></button></span></td>
          </tr>;
        })}
        </tbody></table></div>{!visible.length && <EmptyState icon={Search} title="Устройства не найдены"><p>Попробуйте другое название или помещение.</p></EmptyState>}<footer className="table-footer"><span>Только явно созданные устройства</span><span>MQTT → Matter</span></footer></section>}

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
        <section className="form-section"><div className="section-number">2</div><div className="section-content"><h3>Отслеживаемые атрибуты</h3><p className="muted">Каждый атрибут получает собственный state topic и, если он управляемый, command topic.</p>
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
            {(!initial.id || initial.type === device.type) && <small>{initial.id ? "Имя и MQTT bindings сохраняют endpoint ID." : "Endpoint ID будет назначен при проверке черновика."}</small>}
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

function CommissioningPage({ data, busy, onOpen, onReset }: { data: any; busy: boolean; onOpen(): void; onReset(): void }) {
  const [qr, setQr] = useState("");
  useEffect(() => { let disposed = false; setQr(""); if (data?.qrPairingCode) void QRCode.toDataURL(data.qrPairingCode, { width: 260, margin: 2 }).then(value => { if (!disposed) setQr(value); }).catch(() => { /* Manual pairing code remains available. */ }); return () => { disposed = true; }; }, [data?.qrPairingCode]);
  return <><PageHeader eyebrow="Matter fabric" title="Подключение Matter" description="Добавьте bridge по Ethernet/mDNS в Apple Home, Google Home или Home Assistant." />
    <div className="commissioning-grid"><section className="panel pairing-card"><div className={`big-status ${data?.commissioned ? "connected" : ""}`}>{data?.commissioned ? <Check size={25} /> : <CircleDot size={25} />}</div><h2>{data?.commissioned ? "Bridge подключён" : data ? "Готов к подключению" : "Ожидание Matter"}</h2><p>{data?.commissioned ? `Активных fabrics: ${data.fabrics}` : "Отсканируйте код в приложении Matter-контроллера."}</p>{qr && !data?.commissioned && <img src={qr} alt="Matter QR code" />}<div className="manual-code"><span>{data?.manualPairingCode ?? "Код появится после запуска Matter"}</span>{data?.manualPairingCode && <CopyButton value={data.manualPairingCode} label="Копировать код подключения" />}</div></section>
      <section className="panel instructions"><h3>Как подключить</h3><ol><li>Убедитесь, что телефон и WB 8 находятся в одной локальной сети.</li><li>Откройте добавление Matter-устройства в контроллере.</li><li>Отсканируйте QR или введите код подключения.</li><li>Дождитесь появления созданных endpoints.</li></ol><button className="button ghost" disabled={busy || !data} onClick={onOpen}>Открыть окно подключения</button><hr /><h3>Сброс fabrics</h3><p>Конфигурация устройств и endpoint registry сохранятся.</p><button className="button danger-button" disabled={busy || !data} onClick={onReset}>Сбросить Matter</button></section></div>
  </>;
}

function Nav({ active, icon: Icon, onClick, children }: { active: boolean; icon: LucideIcon; onClick(): void; children: string }) { return <button className={active ? "active" : ""} aria-label={children} aria-current={active ? "page" : undefined} title={children} onClick={onClick}><Icon size={17} /><span className="sidebar-label">{children}</span></button>; }
function WayBridge() { return <svg width="26" height="26" viewBox="0 0 28 28" fill="none" aria-hidden="true"><path d="M4 21V8l5 5 5-6 5 6 5-5v13M4 17h20M9 13v8m10-8v8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>; }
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
