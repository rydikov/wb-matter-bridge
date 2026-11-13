import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ControllerService } from "./controllerService.js";
import { ControllerStore } from "./controllerStore.js";
import type { ControllerAdapter, PeerSnapshot } from "./controllerAdapter.js";
import { MqttService } from "./mqttService.js";
import { BridgeEventBus } from "./eventBus.js";

class FakeAdapter extends EventEmitter implements ControllerAdapter {
  devices: PeerSnapshot[] = [];
  start = vi.fn(async () => {});
  stop = vi.fn(async () => {});
  peers() { return structuredClone(this.devices); }
  commission = vi.fn(async (id: string, _code: string) => {
    this.devices.push({ id, connected: true, endpoints: [{ number: 1, state: { onOff: { onOff: false } }, commands: { onOff: ["on", "off"] } }] });
  });
  remove = vi.fn(async (id: string) => { this.devices = this.devices.filter(device => device.id !== id); });
  command = vi.fn(async () => {});
}

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { for (const task of cleanup.splice(0).reverse()) await task(); });

async function setup() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "wb-controller-test-"));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const events = new BridgeEventBus();
  const mqtt = new MqttService({ url: "mqtt://localhost" }, events);
  let connected = true;
  vi.spyOn(mqtt, "status", "get").mockImplementation(() => ({ connected, url: "mqtt://localhost", topics: 0 }));
  const publish = vi.spyOn(mqtt, "publishRetained").mockResolvedValue();
  const adapter = new FakeAdapter();
  const store = new ControllerStore(directory);
  const service = new ControllerService(adapter, mqtt, store, events);
  await service.start();
  cleanup.push(() => service.stop());
  return { directory, adapter, service, mqtt, publish, store, events, offline: () => { connected = false; }, online: () => { connected = true; mqtt.emit("connect"); } };
}

describe("Matter controller lifecycle", () => {
  it("creates a WB virtual device, publishes metadata and never confirms a command optimistically", async () => {
    const { service, publish, adapter, directory } = await setup();
    await service.commission("Лампа", "34970112332");
    const device = service.snapshot().devices[0];
    expect(device.id).toMatch(/^matter_[a-f0-9]{32}$/);
    expect(publish).toHaveBeenCalledWith(`/devices/${device.id}/meta`, expect.stringContaining('"driver":"wb-matter-bridge"'));
    expect(publish).toHaveBeenCalledWith(device.controls[0].stateTopic, "0");
    await service.command(device.id, device.controls[0].id, "1");
    expect(adapter.command).toHaveBeenCalledWith(device.id, 1, { cluster: "onOff", command: "on", args: {} });
    expect(service.snapshot().devices[0].controls[0].value).toBe("0");
    expect(publish).not.toHaveBeenCalledWith(device.controls[0].stateTopic, "1");
    const saved = await readFile(path.join(directory, "runtime/controller-devices.json"), "utf8");
    expect(saved).not.toContain("34970112332");
  });

  it("keeps QR punctuation intact and rejects malformed input before commissioning", async () => {
    const { service, adapter } = await setup();
    await expect(service.commission("", "123")).rejects.toThrow();
    await expect(service.commission("Test", "not a code")).rejects.toThrow();
    expect(adapter.commission).not.toHaveBeenCalled();
    await service.commission("Test", "MT:ABC-12.345");
    expect(adapter.commission).toHaveBeenCalledWith(expect.any(String), "MT:ABC-12.345");
  });

  it("publishes confirmed changes, communication errors and repopulates MQTT after reconnect", async () => {
    const { service, adapter, publish, mqtt } = await setup();
    await service.commission("Test", "34970112332");
    const device = service.snapshot().devices[0];
    adapter.devices[0].endpoints[0].state.onOff.onOff = true;
    adapter.emit("change");
    await vi.waitFor(() => expect(service.snapshot().devices[0].controls[0].value).toBe("1"));
    adapter.devices[0].connected = false;
    adapter.emit("change");
    await vi.waitFor(() => expect(service.snapshot().devices[0].controls[0].error).toBe("r"));
    await expect(service.command(device.id, device.controls[0].id, "0")).rejects.toThrow("недоступны");
    expect(adapter.command).not.toHaveBeenCalled();
    expect(service.snapshot().devices[0].controls[0].value).toBe("1");
    publish.mockClear();
    mqtt.emit("connect");
    await vi.waitFor(() => expect(publish).toHaveBeenCalledWith(device.controls[0].stateTopic, "1"));
  });

  it("restores stable identities and cleans retained topics after removal while MQTT was offline", async () => {
    const { service, adapter, mqtt, store, events, offline, online, publish } = await setup();
    await service.commission("Test", "34970112332");
    const original = service.snapshot().devices[0];
    await service.stop();
    const restored = new ControllerService(adapter, mqtt, store, events);
    await restored.start();
    cleanup.push(() => restored.stop());
    expect(restored.snapshot().devices[0]).toEqual(original);
    offline();
    await restored.remove(original.id);
    expect(restored.snapshot().devices).toEqual([]);
    expect((await store.load()).devices).toHaveLength(1);
    publish.mockClear();
    online();
    await vi.waitFor(() => expect(publish).toHaveBeenCalledWith(original.controls[0].stateTopic, ""));
    await vi.waitFor(async () => expect((await store.load()).devices).toEqual([]));
  });

  it("preserves a peer on failed decommission and reports write failures without losing state", async () => {
    const { service, adapter, publish } = await setup();
    await service.commission("Test", "34970112332");
    const device = service.snapshot().devices[0];
    adapter.remove.mockRejectedValueOnce(new Error("Offline"));
    await expect(service.remove(device.id)).rejects.toThrow("Offline");
    expect(service.snapshot().devices).toHaveLength(1);
    adapter.command.mockRejectedValueOnce(new Error("Rejected"));
    await expect(service.command(device.id, device.controls[0].id, "1")).rejects.toThrow("Rejected");
    expect(publish).toHaveBeenCalledWith(`${device.controls[0].stateTopic}/meta/error`, "w");
    expect(service.snapshot().devices[0].controls[0].value).toBe("0");
    await service.command(device.id, device.controls[0].id, "1");
    expect(service.snapshot().devices[0].controls[0].error).toBeUndefined();
  });

  it("rejects concurrent mutations and keeps partially commissioned peers recoverable", async () => {
    const { service, adapter, store } = await setup();
    let resolve!: () => void;
    const original = adapter.commission.getMockImplementation()!;
    adapter.commission.mockImplementationOnce(async (...args) => {
      await new Promise<void>(done => { resolve = done; });
      await original(...args);
      throw new Error("Secret pairing material");
    });
    const operation = service.commission("Test", "34970112332");
    const rejected = expect(operation).rejects.toThrow("Не удалось подключить");
    await vi.waitFor(() => expect(resolve).toBeTypeOf("function"));
    await expect(service.commission("Other", "34970112332")).rejects.toThrow("Дождитесь");
    resolve();
    await rejected;
    expect(service.snapshot().devices).toHaveLength(1);
    expect((await store.load()).devices[0].name).toBe("Test");
  });

  it("keeps retained last-good state across a restart with unreadable attributes", async () => {
    const { service, adapter, mqtt, store, events, publish } = await setup();
    await service.commission("Test", "34970112332");
    const topic = service.snapshot().devices[0].controls[0].stateTopic;
    await service.stop();
    adapter.devices[0].endpoints[0].state.onOff.onOff = null;
    publish.mockClear();
    const restored = new ControllerService(adapter, mqtt, store, events);
    await restored.start();
    cleanup.push(() => restored.stop());
    expect(publish).not.toHaveBeenCalledWith(topic, "");
    expect(publish).toHaveBeenCalledWith(`${topic}/meta/error`, "r");
    expect((await store.load()).devices[0].topics).toContain(topic);
  });

  it("does not publish new topics when the durable journal write fails, including retries", async () => {
    const { service, adapter, store, publish } = await setup();
    await service.commission("Test", "34970112332");
    const peer = adapter.devices[0];
    const topic = `/devices/${peer.id}/controls/ep2_temperature`;
    peer.endpoints.push({ number: 2, state: { temperatureMeasurement: { measuredValue: 2100 } }, commands: {} });
    const save = vi.spyOn(store, "save").mockRejectedValue(new Error("Disk full"));
    publish.mockClear();
    adapter.emit("change");
    await vi.waitFor(() => expect(service.snapshot().error).toBe("Disk full"));
    adapter.emit("change");
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(publish).not.toHaveBeenCalledWith(topic, "21");
    save.mockRestore();
    adapter.emit("change");
    await vi.waitFor(() => expect(publish).toHaveBeenCalledWith(topic, "21"));
    expect((await store.load()).devices[0].topics).toContain(topic);
  });
});
