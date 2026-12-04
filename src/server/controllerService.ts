import { randomUUID } from "node:crypto";
import type { ControllerDevice, ControllerSnapshot } from "../shared/controllerTypes.js";
import type { ControllerAdapter } from "./controllerAdapter.js";
import { controlAction, mapControls } from "./controllerMapping.js";
import { ControllerStore, type ControllerRegistry } from "./controllerStore.js";
import type { BridgeEventBus } from "./eventBus.js";
import type { MqttService } from "./mqttService.js";

export class ControllerService {
  private registry: ControllerRegistry = { version: 1, devices: [] };
  private devices: ControllerDevice[] = [];
  private started = false;
  private busy = false;
  private closing = false;
  private error?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private tail: Promise<void> = Promise.resolve();
  private operation?: Promise<unknown>;
  private readonly published = new Map<string, string>();
  private readonly writeErrors = new Set<string>();

  constructor(private readonly adapter: ControllerAdapter, private readonly mqtt: MqttService,
    private readonly store: ControllerStore, private readonly events: BridgeEventBus) {}

  private readonly changed = () => this.scheduleSync();
  private readonly reconnected = () => { this.published.clear(); this.scheduleSync(); };
  private readonly received = ({ topic, value }: { topic: string; value: string }) => {
    const device = this.devices.find(device => device.controls.some(control => control.commandTopic === topic));
    const control = device?.controls.find(control => control.commandTopic === topic);
    if (!device || !control) return;
    void this.command(device.id, control.id, value).catch(error => {
      this.writeErrors.add(control.stateTopic);
      this.scheduleSync();
      this.events.emitEvent("controller.command-error", { id: device.id, control: control.id, message: message(error) });
    });
  };

  async start(): Promise<void> {
    this.registry = await this.store.load();
    this.adapter.on("change", this.changed);
    this.mqtt.on("connect", this.reconnected);
    this.mqtt.on("command", this.received);
    try {
      await this.adapter.start();
      this.started = true;
      await this.sync();
    } catch (error) {
      this.started = false;
      this.error = message(error);
      await this.adapter.stop();
      this.events.emitEvent("controller.changed");
    }
  }

  snapshot(): ControllerSnapshot {
    return structuredClone({ started: this.started, busy: this.busy, error: this.error, devices: this.devices });
  }

  async commission(name: string, pairingCode: string): Promise<ControllerSnapshot> {
    const label = validateName(name);
    if (typeof pairingCode !== "string" || pairingCode.length > 256) throw new Error("Некорректный код подключения Matter");
    const raw = pairingCode.trim();
    const code = raw.startsWith("MT:") ? raw : raw.replace(/[ -]/g, "");
    if (!/^(?:\d{11}|\d{21}|MT:[A-Z0-9.-]{5,200})$/.test(code)) throw new Error("Введите ручной код Matter или содержимое QR-кода MT:…");
    return this.exclusive(async () => {
      const id = `matter_${randomUUID().replaceAll("-", "")}`;
      // Persist the name before pairing. Native Matter storage owns the actual membership.
      this.registry.devices.push({ id, name: label, topics: [] });
      await this.store.save(this.registry);
      try {
        await this.adapter.commission(id, code);
      } catch {
        // Do not expose an SDK error containing pairing material. A partially completed
        // commissioning remains recoverable from the native peer store and this registry.
        throw new Error("Не удалось подключить устройство. Проверьте код, окно подключения и доступность в локальной сети.");
      } finally { await this.sync(); }
      return this.snapshot();
    });
  }

  async rename(id: string, name: string): Promise<ControllerSnapshot> {
    const label = validateName(name);
    return this.exclusive(async () => {
      this.requireDevice(id);
      const record = this.registry.devices.find(device => device.id === id)!;
      const previous = record.name;
      record.name = label;
      try { await this.store.save(this.registry); } catch (error) { record.name = previous; throw error; }
      await this.sync();
      return this.snapshot();
    });
  }

  async remove(id: string): Promise<ControllerSnapshot> {
    return this.exclusive(async () => {
      this.requireDevice(id);
      // Keep the record and topics until decommissioning AND retained cleanup succeed.
      await this.adapter.remove(id);
      await this.sync();
      return this.snapshot();
    });
  }

  async command(id: string, controlId: string, value: string): Promise<ControllerSnapshot> {
    return this.exclusive(async () => {
      const device = this.requireDevice(id);
      const control = device.controls.find(control => control.id === controlId);
      if (!control) throw new Error("Канал не найден");
      try {
        if (!device.connected || !control.reachable) throw new Error("Устройство или канал недоступны");
        const endpoint = this.adapter.peers().find(peer => peer.id === id)?.endpoints.find(endpoint => endpoint.number === control.endpoint);
        const action = controlAction(control, value, endpoint);
        await this.adapter.command(id, control.endpoint, action);
        this.writeErrors.delete(control.stateTopic);
      } catch (error) {
        this.writeErrors.add(control.stateTopic);
        throw error;
      } finally { await this.sync(); }
      return this.snapshot();
    });
  }

  private requireDevice(id: string): ControllerDevice {
    const device = this.devices.find(device => device.id === id);
    if (!device) throw new Error("Стороннее Matter-устройство не найдено");
    return device;
  }

  private async exclusive<T>(action: () => Promise<T>): Promise<T> {
    if (!this.started || this.closing) throw new Error("Matter-контроллер не запущен");
    if (this.busy) throw new Error("Дождитесь завершения текущей операции Matter");
    this.busy = true;
    this.events.emitEvent("controller.changed");
    // Wait for any registry synchronization before mutating it.
    const operation = this.tail.then(action);
    this.operation = operation;
    try { return await operation; }
    finally { this.busy = false; this.operation = undefined; this.events.emitEvent("controller.changed"); }
  }

  private scheduleSync(): void {
    if (this.closing || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (!this.started) return;
      if (this.busy) { this.scheduleSync(); return; }
      void this.sync().catch(error => { this.error = message(error); this.events.emitEvent("controller.changed"); });
    }, 100);
  }

  private sync(): Promise<void> {
    const task = this.tail.then(() => this.synchronize());
    this.tail = task.catch(() => undefined);
    return task;
  }

  private async synchronize(): Promise<void> {
    if (this.closing) return;
    const peers = this.adapter.peers();
    const before = JSON.stringify(this.registry);
    const registry = structuredClone(this.registry);
    const next: ControllerDevice[] = [];
    const desired = new Map<string, string | undefined>();
    for (const peer of peers) {
      // Only our explicitly commissioned peers belong to this MQTT namespace.
      if (!/^matter_[a-f0-9]{32}$/.test(peer.id)) continue;
      let record = registry.devices.find(device => device.id === peer.id);
      if (!record) {
        record = { id: peer.id, name: `Matter ${peer.id.slice(-6)}`, topics: [] };
        registry.devices.push(record);
      }
      const previous = this.devices.find(device => device.id === peer.id);
      const controls = mapControls(peer.id, peer.endpoints);
      const base = `/devices/${peer.id}`;
      const values = new Map<string, string | undefined>();
      values.set(`${base}/meta`, JSON.stringify({ driver: "wb-matter-bridge", title: { ru: record.name, en: record.name } }));
      values.set(`${base}/meta/name`, record.name);
      values.set(`${base}/meta/error`, peer.connected ? "" : "r");
      for (const control of controls) {
        if (control.value === undefined) control.value = previous?.controls.find(item => item.id === control.id)?.value;
        control.error = `${!peer.connected || control.error ? "r" : ""}${this.writeErrors.has(control.stateTopic) ? "w" : ""}` || undefined;
        values.set(`${control.stateTopic}/meta`, JSON.stringify({
          type: control.type, readonly: control.readonly, title: { ru: control.name, en: control.name },
          min: control.min, max: control.max, units: control.units,
          enum: control.choices && Object.fromEntries(Object.entries(control.choices).map(([key, label]) => [key, { ru: label, en: label }])),
        }));
        values.set(`${control.stateTopic}/meta/error`, control.error ?? "");
        // An unreadable value is not a deleted control. Preserve any last good
        // retained state even after a restart where the local cache is empty.
        values.set(control.stateTopic, control.value);
      }
      // Persist the union BEFORE publishing. A crash can never orphan a retained topic.
      record.topics = [...new Set([...record.topics, ...values.keys()])];
      for (const [topic, value] of values) desired.set(topic, value);
      next.push({ id: peer.id, name: record.name, mqttId: peer.id, connected: peer.connected, controls });
    }
    if (before !== JSON.stringify(registry)) await this.store.save(registry);
    this.registry = registry;
    this.devices = next;
    this.events.emitEvent("controller.changed");
    if (!this.mqtt.status.connected) return;
    try {
      for (const record of this.registry.devices) {
        // Delete metadata last so catalog consumers can remove the whole control.
        for (const topic of [...record.topics].sort((a, b) => Number(a.endsWith("/meta")) - Number(b.endsWith("/meta")))) {
          if (!desired.has(topic)) {
            await this.mqtt.publishRetained(topic, "");
            this.published.delete(topic);
          }
        }
      }
      for (const [topic, value] of desired) {
        if (value === undefined) continue;
        if (this.published.get(topic) === value) continue;
        await this.mqtt.publishRetained(topic, value);
        this.published.set(topic, value);
      }
      const clean: ControllerRegistry = { version: 1, devices: this.registry.devices
        .filter(record => next.some(device => device.id === record.id))
        .map(record => ({ ...record, topics: record.topics.filter(topic => desired.has(topic)) })) };
      if (JSON.stringify(clean) !== JSON.stringify(this.registry)) {
        await this.store.save(clean);
        this.registry = clean;
      }
      this.error = undefined;
    } catch (error) {
      this.error = `Публикация в MQTT: ${message(error)}`;
      this.published.clear();
      this.scheduleSync();
    }
  }

  async stop(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    clearTimeout(this.timer);
    this.mqtt.off("connect", this.reconnected);
    this.mqtt.off("command", this.received);
    this.adapter.off("change", this.changed);
    // Closing the adapter cancels discovery and subscriptions, including pending pairing.
    await this.adapter.stop();
    await this.operation?.catch(() => undefined);
    await this.tail;
    if (this.mqtt.status.connected) {
      for (const device of this.devices) {
        await this.mqtt.publishRetained(`/devices/${device.mqttId}/meta/error`, "r");
        for (const control of device.controls) await this.mqtt.publishRetained(`${control.stateTopic}/meta/error`, "r");
      }
    }
    this.started = false;
  }
}

function validateName(name: unknown): string {
  if (typeof name !== "string" || !name.trim() || name.trim().length > 80) throw new Error("Название должно содержать от 1 до 80 символов");
  return name.trim();
}
function message(error: unknown): string { return error instanceof Error ? error.message : String(error); }
