import { useEffect, useState } from "react";
import type { ControllerControl, ControllerSnapshot } from "../shared/controllerTypes";
import { api } from "./api";
import { Cable, Plus } from "lucide-react";
import { EmptyState, Loading, PageHeader, Stat, useDialog } from "./ui";

export function ControllerPage() {
  const dialog = useDialog();
  const [snapshot, setSnapshot] = useState<ControllerSnapshot>();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let disposed = false;
    let timer: number | undefined;
    const refresh = () => void api.getController().then(value => { if (!disposed) { setSnapshot(value); setError(""); } })
      .catch(error => { if (!disposed) setError(String(error.message)); });
    refresh();
    const events = new EventSource("/api/v1/events");
    events.addEventListener("controller.changed", () => {
      if (timer !== undefined) return;
      timer = window.setTimeout(() => { timer = undefined; refresh(); }, 250);
    });
    // Also recover after an SSE reconnect or events missed while the tab was asleep.
    events.onopen = refresh;
    return () => { disposed = true; window.clearTimeout(timer); events.close(); };
  }, []);

  const run = async (action: () => Promise<ControllerSnapshot>, success: string) => {
    setBusy(true); setError(""); setNotice("");
    try { await action(); setNotice(success); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally {
      try { setSnapshot(await api.getController()); } catch { /* Preserve the action error. */ }
      setBusy(false);
    }
  };
  const disabled = busy || Boolean(snapshot?.busy) || !snapshot?.started;

  return <>
    <PageHeader eyebrow="Matter → Wiren Board" title="Сторонние Matter" description="Подключите Matter-устройства и управляйте ими через каналы Wiren Board." />
    <div className="stats device-stats"><Stat label="Подключённые устройства" value={snapshot?.devices.length ?? "—"} /><Stat label="На связи" value={snapshot?.devices.filter(device => device.connected).length ?? "—"} good /><Stat label="Контроллер" value={snapshot ? snapshot.started ? "Запущен" : "Недоступен" : "Загрузка…"} /></div>
    {(error || snapshot?.error) && <div className="alert" role="alert">{error || snapshot?.error}</div>}
    {notice && <p className="notice" role="status">{notice}</p>}
    <form className="panel controller-pair" onSubmit={event => {
      event.preventDefault();
      void run(async () => {
        try {
          const result = await api.commissionDevice(name, code);
          setName("");
          return result;
        } finally { setCode(""); }
      }, "Устройство подключено. MQTT-каналы будут опубликованы при соединении с брокером.");
    }}>
      <div className="controller-heading"><Plus size={18} /><h2>Добавить устройство</h2></div>
      <details className="controller-help"><summary>Как подготовить устройство к подключению</summary>
      <p>Устройство должно быть в локальной IP-сети. Для Wi-Fi сначала настройте сеть в приложении производителя; для Thread нужен пограничный маршрутизатор. BLE здесь не используется.</p>
      <p>Откройте режим подключения на устройстве. Если оно уже добавлено в умный дом, получите новый код через функцию «Поделиться устройством» существующего контроллера.</p>
      </details>
      <div className="field-grid">
        <label>Название<input required maxLength={80} value={name} onChange={event => setName(event.target.value)} placeholder="Лампа в спальне" disabled={disabled} /></label>
        <label>Код Matter<input required type="password" autoComplete="off" maxLength={256} value={code} onChange={event => setCode(event.target.value)} placeholder="Ручной код или MT:…" disabled={disabled} /></label>
        <button className="button primary" disabled={disabled || !name.trim() || !code.trim()}>{busy || snapshot?.busy ? "Выполняется операция…" : "Подключить"}</button>
      </div>
      <small>Подключение может занять несколько минут. Добавление и удаление выполняются сразу, независимо от черновика устройств моста.</small>
    </form>
    {!snapshot && !error && <Loading label="Загрузка сторонних устройств…" />}
    {snapshot && !snapshot.devices.length && <EmptyState icon={Cable} title="Нет подключённых устройств"><p>Введите название и код Matter, чтобы добавить первое устройство.</p></EmptyState>}
    {snapshot?.devices.map(device => <section className="panel controller-device" key={device.id}>
      <header><div><h2>{device.name}</h2><code>/devices/{device.mqttId}</code></div><span className={`pill ${device.connected ? "ok" : "warn"}`}>{device.connected ? "На связи" : "Нет связи"}</span>
        <button className="button ghost" disabled={disabled} onClick={async () => {
          const name = await dialog({ title: "Переименовать устройство", body: "MQTT ID и имена каналов сохранятся.", initialValue: device.name, confirm: "Сохранить" });
          if (name?.trim()) void run(() => api.renameControllerDevice(device.id, name), "Название сохранено.");
        }}>Переименовать</button>
        <button className="button danger-button" disabled={disabled} onClick={async () => {
          if (await dialog({ title: `Удалить «${device.name}»?`, body: "Будет удалено подключение к этому контроллеру и виртуальное устройство WB. Подключения к другим умным домам сохранятся. Устройство должно быть на связи.", danger: true, confirm: "Удалить подключение" })) {
            void run(() => api.removeControllerDevice(device.id), "Подключение удалено. MQTT-топики очищаются при доступности брокера.");
          }
        }}>Удалить</button>
      </header>
      {!device.controls.length && <p className="controller-pair">Устройство подключено, но поддерживаемые каналы пока не найдены. Поддерживаются свет, розетки, датчики, отопление и шторы; набор каналов зависит от возможностей устройства.</p>}
      {device.controls.map(control => <ControlRow key={control.id} control={control} disabled={disabled || !device.connected || !control.reachable}
        onCommand={value => void run(() => api.controlDevice(device.id, control.id, value), "Команда выполнена; отображаются данные, полученные от устройства.")} />)}
    </section>)}
  </>;
}

function ControlRow({ control, disabled, onCommand }: { control: ControllerControl; disabled: boolean; onCommand(value: string): void }) {
  const [input, setInput] = useState("");
  return <div className="controller-control">
    <div><strong>{control.name}</strong><small className="mono">{control.stateTopic}</small>{control.commandTopic && <small className="mono">Команда: {control.commandTopic}</small>}</div>
    <span>{control.choices?.[control.value ?? ""] ?? control.value ?? "—"} {control.units}<br />{control.error && <span className="pill warn">Ошибка: {control.error}</span>}</span>
    {control.readonly ? <small>Только чтение</small> : control.type === "switch" ? <div className="controller-actions">
      <button className="button ghost" disabled={disabled} onClick={() => onCommand("1")}>Вкл</button>
      <button className="button ghost" disabled={disabled} onClick={() => onCommand("0")}>Выкл</button>
    </div> : <form className="controller-actions" onSubmit={event => { event.preventDefault(); onCommand(input); setInput(""); }}>
      {control.choices ? <select aria-label={control.name} required value={input} disabled={disabled} onChange={event => setInput(event.target.value)}>
        <option value="">Выбрать…</option>{Object.entries(control.choices).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select> : <input aria-label={control.name} type={control.type === "rgb" ? "text" : "number"} step="any" min={control.min} max={control.max} required value={input} placeholder={control.type === "rgb" ? "R;G;B" : control.value ?? "Значение"} disabled={disabled} onChange={event => setInput(event.target.value)} />}
      <button className="button ghost" disabled={disabled || !input}>Задать</button>
    </form>}
  </div>;
}
