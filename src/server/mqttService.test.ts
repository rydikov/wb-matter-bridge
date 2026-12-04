import { describe, expect, it } from "vitest";
import { BridgeEventBus } from "./eventBus.js";
import { MqttService } from "./mqttService.js";

function receive(service: MqttService, topic: string, value: string, retained = false): void {
  (service as unknown as { handleMessage(topic: string, value: string, retained: boolean): void })
    .handleMessage(topic, value, retained);
}

describe("WB MQTT catalog", () => {
  it("combines state with modern JSON meta", () => {
    const service = new MqttService({ url: "mqtt://localhost" }, new BridgeEventBus());
    const base = "/devices/wb-msw-v4_1/controls/Temperature";

    receive(service, base, "23.75", true);
    receive(service, `${base}/meta`, JSON.stringify({ type: "temperature", readonly: true, error: "r" }), true);

    expect(service.listTopics()).toEqual([expect.objectContaining({
      topic: base,
      value: "23.75",
      retained: true,
      error: "r",
      metadata: expect.objectContaining({ type: "temperature", readonly: true }),
    })]);
  });

  it("combines legacy meta fields and clears an error", () => {
    const service = new MqttService({ url: "mqtt://localhost" }, new BridgeEventBus());
    const base = "/devices/wb-mr6c_1/controls/K1";

    receive(service, `${base}/meta/readonly`, "0");
    receive(service, `${base}/meta/error`, "w");
    expect(service.listTopics()[0]).toMatchObject({ error: "w", metadata: { readonly: false, error: "w" } });

    receive(service, `${base}/meta/error`, "");
    expect(service.listTopics()[0].error).toBeUndefined();
  });

  it("does not add command topics to the discovery catalog", () => {
    const service = new MqttService({ url: "mqtt://localhost" }, new BridgeEventBus());
    receive(service, "/devices/wb-mr6c_1/controls/K1/on", "1");
    expect(service.listTopics()).toEqual([]);
  });

  it("forwards live commands but ignores retained command replay", () => {
    const service = new MqttService({ url: "mqtt://localhost" }, new BridgeEventBus());
    const commands: unknown[] = [];
    service.on("command", command => commands.push(command));
    const topic = "/devices/matter_test/controls/ep1_on_off/on";
    receive(service, topic, "1", true);
    expect(commands).toEqual([]);
    receive(service, topic, "0");
    expect(commands).toEqual([{ topic, value: "0" }]);
    expect(service.listTopics()).toEqual([]);
  });

  it("removes a virtual control when its retained metadata is deleted", () => {
    const service = new MqttService({ url: "mqtt://localhost" }, new BridgeEventBus());
    const topic = "/devices/matter_test/controls/ep1_on_off";
    receive(service, topic, "1", true);
    receive(service, `${topic}/meta`, '{"type":"switch"}', true);
    receive(service, topic, "");
    receive(service, `${topic}/meta/error`, "");
    receive(service, `${topic}/meta`, "");
    expect(service.listTopics()).toEqual([]);
  });
});
