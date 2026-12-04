import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { Ajv } from "ajv";

export interface ControllerRecord { id: string; name: string; topics: string[] }
export interface ControllerRegistry { version: 1; devices: ControllerRecord[] }

const validate = new Ajv().compile({
  type: "object", additionalProperties: false, required: ["version", "devices"],
  properties: {
    version: { const: 1 },
    devices: { type: "array", items: {
      type: "object", additionalProperties: false, required: ["id", "name", "topics"],
      properties: {
        id: { type: "string", pattern: "^matter_[a-f0-9]{32}$" },
        name: { type: "string", minLength: 1, maxLength: 80 },
        topics: { type: "array", uniqueItems: true, items: { type: "string" } },
      },
    } },
  },
});

/** Records also act as a retained-topic cleanup journal after removal/crash. */
export class ControllerStore {
  private readonly filename: string;
  constructor(directory: string) { this.filename = path.join(directory, "runtime", "controller-devices.json"); }

  async load(): Promise<ControllerRegistry> {
    try {
      const data: unknown = JSON.parse(await readFile(this.filename, "utf8"));
      if (!validate(data)) throw new Error("Некорректный controller-devices.json");
      const registry = data as ControllerRegistry;
      if (new Set(registry.devices.map(device => device.id)).size !== registry.devices.length
        || registry.devices.some(device => device.topics.some(topic => !topic.startsWith(`/devices/${device.id}/`)))) {
        throw new Error("Некорректные идентификаторы или MQTT-топики controller-devices.json");
      }
      return registry;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, devices: [] };
      throw error;
    }
  }

  async save(registry: ControllerRegistry): Promise<void> {
    if (!validate(registry)) throw new Error("Некорректный реестр Matter-контроллера");
    await mkdir(path.dirname(this.filename), { recursive: true });
    const temp = `${this.filename}.${randomUUID()}.tmp`;
    await writeFile(temp, `${JSON.stringify(registry, null, 2)}\n`, { mode: 0o600 });
    await rename(temp, this.filename);
  }
}
