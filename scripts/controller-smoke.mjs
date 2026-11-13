// Real Matter commissioning, subscriptions, commands, restart and decommissioning.
// Uses isolated temporary identities and a simulated WB MQTT sink; no physical devices.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const directory = await mkdtemp(path.join(os.tmpdir(), "wb-controller-protocol-"));
process.env.WB_MATTER_STORAGE_PATH = path.join(directory, "matter");
process.env.LOG_LEVEL = "error";
await import("../dist/server/matterBootstrap.js");
const { ServerNode, Endpoint, Environment } = await import("@matter/main");
const { OnOffLightDevice } = await import("@matter/main/devices/on-off-light");
const { TemperatureSensorDevice } = await import("@matter/main/devices/temperature-sensor");
const { DimmableLightDevice } = await import("@matter/main/devices/dimmable-light");
const { ExtendedColorLightDevice } = await import("@matter/main/devices/extended-color-light");
const { ThermostatDevice } = await import("@matter/main/devices/thermostat");
const { ThermostatServer } = await import("@matter/main/behaviors/thermostat");
const { WindowCoveringDevice } = await import("@matter/main/devices/window-covering");
const { WindowCoveringServer } = await import("@matter/main/behaviors/window-covering");
const { MatterControllerAdapter } = await import("../dist/server/controllerAdapter.js");
const { ControllerService } = await import("../dist/server/controllerService.js");
const { ControllerStore } = await import("../dist/server/controllerStore.js");
const { BridgeEventBus } = await import("../dist/server/eventBus.js");
const { MqttService } = await import("../dist/server/mqttService.js");
const events = new BridgeEventBus();
const mqtt = new MqttService({ url: "mqtt://127.0.0.1:1" }, events);
Object.defineProperty(mqtt, "status", { get: () => ({ connected: true }) });
const retained = new Map();
mqtt.publishRetained = async (topic, value) => { if (value === "") retained.delete(topic); else retained.set(topic, value); };
const makeService = () => new ControllerService(new MatterControllerAdapter(), mqtt, new ControllerStore(directory), events);
let service = makeService();
let device;
const deadline = setTimeout(() => { console.error("Controller smoke timed out"); process.exit(1); }, 120_000);
async function until(check) {
  for (let attempt = 0; attempt < 200; attempt++) { if (check()) return; await delay(100); }
  throw new Error("Timed out waiting for Matter report");
}
try {
  device = await ServerNode.create({ id: "smoke-physical-peer", network: { port: 0, ble: false } });
  const light = new Endpoint(OnOffLightDevice, { id: "light", number: 1 });
  const temperature = new Endpoint(TemperatureSensorDevice, { id: "temperature", number: 2, temperatureMeasurement: { measuredValue: 2150 } });
  const dimmer = new Endpoint(DimmableLightDevice, { id: "dimmer", number: 3, levelControl: { currentLevel: 254 } });
  const thermostat = new Endpoint(ThermostatDevice.with(ThermostatServer.with("Heating")), {
    id: "thermostat", number: 4, thermostat: { controlSequenceOfOperation: 2, systemMode: 0, occupiedHeatingSetpoint: 2000 },
  });
  const color = new Endpoint(ExtendedColorLightDevice, { id: "color", number: 5, colorControl: {
    currentX: 20000, currentY: 20000, colorMode: 1, enhancedColorMode: 1, colorTemperatureMireds: 250,
    colorTempPhysicalMinMireds: 100, colorTempPhysicalMaxMireds: 1000, coupleColorTempToLevelMinMireds: 100,
  } });
  const covering = new Endpoint(WindowCoveringDevice.with(WindowCoveringServer.with("Lift", "PositionAwareLift")), {
    id: "covering", number: 6, windowCovering: { currentPositionLiftPercent100ths: 0, targetPositionLiftPercent100ths: 0 },
  });
  await device.add(light);
  await device.add(temperature);
  await device.add(dimmer);
  await device.add(thermostat);
  await device.add(color);
  await device.add(covering);
  await device.start();
  await service.start();
  assert.equal(service.snapshot().started, true, service.snapshot().error);
  console.log("Controller and simulated physical device started");
  const pairingMethod = process.argv.includes("--manual") ? "manualPairingCode" : "qrPairingCode";
  await service.commission("Protocol smoke", device.state.commissioning.pairingCodes[pairingMethod]);
  await until(() => service.snapshot().devices[0]?.connected);
  const peer = service.snapshot().devices[0];
  const control = peer.controls.find(control => control.id === "ep1_on_off");
  assert.ok(control && !control.readonly, JSON.stringify(peer));
  console.log(`Commissioned peer via ${pairingMethod} with ${peer.controls.length} WB controls`);
  await service.command(peer.id, control.id, "1");
  await until(() => retained.get(control.stateTopic) === "1");
  assert.equal(light.state.onOff.onOff, true);
  await light.set({ onOff: { onOff: false } });
  await until(() => retained.get(control.stateTopic) === "0");
  await temperature.set({ temperatureMeasurement: { measuredValue: 2375 } });
  await until(() => retained.get(`/devices/${peer.id}/controls/ep2_temperature`) === "23.75");
  await service.command(peer.id, "ep3_level", "50");
  await until(() => retained.get(`/devices/${peer.id}/controls/ep3_level`) === "50");
  assert.equal(dimmer.state.levelControl.currentLevel, 127);
  await service.command(peer.id, "ep4_heating_setpoint", "22.5");
  assert.equal(thermostat.state.thermostat.occupiedHeatingSetpoint, 2250);
  await service.command(peer.id, "ep4_system_mode", "4");
  assert.equal(thermostat.state.thermostat.systemMode, 4);
  await service.command(peer.id, "ep5_color_temperature", "400");
  await until(() => retained.get(`/devices/${peer.id}/controls/ep5_color_temperature`) === "400");
  await service.command(peer.id, "ep5_rgb", "255;0;0");
  assert.ok(color.state.colorControl.currentX > 40000);
  await service.command(peer.id, "ep6_target_position", "50");
  await until(() => retained.get(`/devices/${peer.id}/controls/ep6_target_position`) === "50");
  console.log("Commands, readback and subscription reports verified");
  await service.stop();
  service = makeService();
  await service.start();
  assert.equal(service.snapshot().started, true, service.snapshot().error);
  await until(() => service.snapshot().devices[0]?.connected);
  assert.equal(service.snapshot().devices[0].id, peer.id);
  assert.equal(service.snapshot().devices[0].name, "Protocol smoke");
  await service.command(peer.id, control.id, "1");
  assert.equal(light.state.onOff.onOff, true);
  console.log("Persisted fabric and MQTT identity restored after restart");
  await service.remove(peer.id);
  assert.equal(service.snapshot().devices.length, 0);
  assert.equal([...retained.keys()].filter(topic => topic.startsWith(`/devices/${peer.id}/`)).length, 0);
  console.log("Decommissioning and retained topic cleanup verified");
} finally {
  await service.stop();
  await device?.close();
  await Environment.default.runtime.close();
  clearTimeout(deadline);
  await rm(directory, { recursive: true, force: true });
}
