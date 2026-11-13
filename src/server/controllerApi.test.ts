import { afterEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { createApi } from "./api.js";
import { BridgeEventBus } from "./eventBus.js";

let app: FastifyInstance | undefined;
afterEach(async () => { await app?.close(); vi.unstubAllEnvs(); });

async function setup() {
  vi.stubEnv("LOG_LEVEL", "silent");
  vi.stubEnv("WB_ALLOWED_ORIGINS", "");
  const snapshot = { started: true, busy: false, devices: [] };
  const controller = {
    snapshot: vi.fn(() => snapshot), commission: vi.fn(async () => snapshot), rename: vi.fn(async () => snapshot),
    command: vi.fn(async () => snapshot), remove: vi.fn(async () => snapshot),
  };
  app = await createApi({ controller, events: new BridgeEventBus() } as unknown as Parameters<typeof createApi>[0]);
  return { app, controller };
}

describe("physical Matter API", () => {
  it("validates pairing requests and preserves Origin protection", async () => {
    const { app, controller } = await setup();
    const url = "/api/v1/controller/devices";
    const rejected = await app.inject({ method: "POST", url, headers: { origin: "https://evil.example" }, payload: { name: "Lamp", pairingCode: "34970112332" } });
    expect(rejected.statusCode).toBe(403);
    expect(controller.commission).not.toHaveBeenCalled();
    expect((await app.inject({ method: "POST", url, payload: { name: "Lamp" } })).statusCode).toBe(400);
    expect(controller.commission).not.toHaveBeenCalled();
    const accepted = await app.inject({ method: "POST", url, headers: { host: "bridge.local:8787", origin: "http://bridge.local:8787" }, payload: { name: "Lamp", pairingCode: "34970112332" } });
    expect(accepted.statusCode).toBe(201);
    expect(controller.commission).toHaveBeenCalledWith("Lamp", "34970112332");
    expect(accepted.headers["content-security-policy"]).toContain("default-src 'self'");
  });

  it("routes commands by device/control ID and validates values before dispatch", async () => {
    const { app, controller } = await setup();
    const url = "/api/v1/controller/devices/matter_test/controls/ep1_on_off";
    expect((await app.inject({ method: "POST", url, payload: { value: {} } })).statusCode).toBe(400);
    expect(controller.command).not.toHaveBeenCalled();
    expect((await app.inject({ method: "POST", url, payload: { value: "1" } })).statusCode).toBe(200);
    expect(controller.command).toHaveBeenCalledWith("matter_test", "ep1_on_off", "1");
    expect((await app.inject({ method: "DELETE", url: "/api/v1/controller/devices/matter_test", headers: { origin: "https://evil.example" } })).statusCode).toBe(403);
    expect(controller.remove).not.toHaveBeenCalled();
  });
});
