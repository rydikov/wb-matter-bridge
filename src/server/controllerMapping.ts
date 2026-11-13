import type { ControllerControl } from "../shared/controllerTypes.js";
import { hsvToRgb, rgbToHsv, rgbToXy, xyToRgb } from "./converters.js";

export const controllerClusters = [
  "onOff", "levelControl", "colorControl", "temperatureMeasurement", "relativeHumidityMeasurement",
  "occupancySensing", "booleanState", "thermostat", "windowCovering", "bridgedDeviceBasicInformation",
] as const;

export interface PeerEndpoint {
  number: number;
  state: Record<string, Record<string, unknown>>;
  commands: Record<string, string[]>;
}

export type ControlAction =
  | { cluster: string; command: string; args: Record<string, number | Record<string, boolean>> }
  | { cluster: string; attribute: string; value: number };

interface Mapping {
  key: string;
  name: string;
  cluster: string;
  attribute: string;
  type: ControllerControl["type"];
  min?: number;
  max?: number;
  units?: string;
  choices?: Record<string, string>;
  decode?: (value: unknown) => string | undefined;
  commands?: string[];
  action?: (value: number) => ControlAction;
}

const number = (value: unknown, scale = 1): string | undefined =>
  typeof value === "number" && Number.isFinite(value) ? String(Math.round(value * scale * 100) / 100) : undefined;
const boolean = (value: unknown) => typeof value === "boolean" ? (value ? "1" : "0") : undefined;
const mappings: Mapping[] = [
  { key: "on_off", name: "Включено", cluster: "onOff", attribute: "onOff", type: "switch", min: 0, max: 1,
    decode: boolean, commands: ["on", "off"], action: value => ({ cluster: "onOff", command: value ? "on" : "off", args: {} }) },
  { key: "level", name: "Яркость", cluster: "levelControl", attribute: "currentLevel", type: "range", min: 0, max: 100, units: "%",
    decode: value => number(value, 100 / 254), commands: ["moveToLevel"],
    action: value => ({ cluster: "levelControl", command: "moveToLevel", args: { level: Math.round(value * 254 / 100), transitionTime: 0, optionsMask: { executeIfOff: true }, optionsOverride: { executeIfOff: true } } }) },
  { key: "color_temperature", name: "Цветовая температура", cluster: "colorControl", attribute: "colorTemperatureMireds", type: "value", min: 1, max: 65279, units: "mired",
    commands: ["moveToColorTemperature"], action: value => ({ cluster: "colorControl", command: "moveToColorTemperature", args: { colorTemperatureMireds: value, transitionTime: 0, optionsMask: { executeIfOff: true }, optionsOverride: { executeIfOff: true } } }) },
  { key: "temperature", name: "Температура", cluster: "temperatureMeasurement", attribute: "measuredValue", type: "value", units: "deg C", decode: value => number(value, .01) },
  { key: "humidity", name: "Влажность", cluster: "relativeHumidityMeasurement", attribute: "measuredValue", type: "value", units: "%", decode: value => number(value, .01) },
  { key: "occupancy", name: "Присутствие", cluster: "occupancySensing", attribute: "occupancy", type: "switch",
    decode: value => value && typeof value === "object" && "occupied" in value ? boolean(value.occupied) : undefined },
  { key: "contact", name: "Контакт", cluster: "booleanState", attribute: "stateValue", type: "switch", decode: boolean },
  { key: "local_temperature", name: "Температура термостата", cluster: "thermostat", attribute: "localTemperature", type: "value", units: "deg C", decode: value => number(value, .01) },
  { key: "heating_setpoint", name: "Уставка отопления", cluster: "thermostat", attribute: "occupiedHeatingSetpoint", type: "value", min: 7, max: 30, units: "deg C", decode: value => number(value, .01),
    action: value => ({ cluster: "thermostat", attribute: "occupiedHeatingSetpoint", value: Math.round(value * 100) }) },
  { key: "system_mode", name: "Режим термостата", cluster: "thermostat", attribute: "systemMode", type: "value",
    choices: { "0": "Выключен", "4": "Отопление" }, action: value => ({ cluster: "thermostat", attribute: "systemMode", value }) },
  { key: "current_position", name: "Положение (0 — открыто)", cluster: "windowCovering", attribute: "currentPositionLiftPercent100ths", type: "value", units: "%", decode: value => number(value, .01) },
  { key: "target_position", name: "Заданное положение (0 — открыто)", cluster: "windowCovering", attribute: "targetPositionLiftPercent100ths", type: "range", min: 0, max: 100, units: "%", decode: value => number(value, .01),
    commands: ["goToLiftPercentage"], action: value => ({ cluster: "windowCovering", command: "goToLiftPercentage", args: { liftPercent100thsValue: Math.round(value * 100) } }) },
];

export function mapControls(mqttId: string, endpoints: PeerEndpoint[]): ControllerControl[] {
  const controls: ControllerControl[] = [];
  for (const endpoint of endpoints) {
    for (const mapping of mappings) {
      const state = endpoint.state[mapping.cluster];
      if (!state || !(mapping.attribute in state)) continue;
      const id = `ep${endpoint.number}_${mapping.key}`;
      const stateTopic = `/devices/${mqttId}/controls/${id}`;
      const writable = Boolean(mapping.action) && (!mapping.commands || mapping.commands.every(command => endpoint.commands[mapping.cluster]?.includes(command)));
      const control: ControllerControl = {
        id, endpoint: endpoint.number, name: `${mapping.name} · ${endpoint.number}`, type: mapping.type,
        readonly: !writable, reachable: endpoint.state.bridgedDeviceBasicInformation?.reachable !== false,
        stateTopic, commandTopic: writable ? `${stateTopic}/on` : undefined,
        value: (mapping.decode ?? number)(state[mapping.attribute]), min: mapping.min, max: mapping.max, units: mapping.units, choices: mapping.choices,
      };
      if (mapping.key === "heating_setpoint") {
        control.min = numeric(state.minHeatSetpointLimit, state.absMinHeatSetpointLimit, 700) / 100;
        control.max = numeric(state.maxHeatSetpointLimit, state.absMaxHeatSetpointLimit, 3000) / 100;
      }
      if (mapping.key === "system_mode") {
        // Only offer Heat when the peer advertises heating support.
        const supportsHeat = [2, 3, 4, 5].includes(Number(state.controlSequenceOfOperation));
        if (!supportsHeat) { control.readonly = true; control.commandTopic = undefined; control.choices = undefined; }
      }
      if (mapping.key === "color_temperature") {
        control.min = numeric(state.colorTempPhysicalMinMireds, 1);
        control.max = numeric(state.colorTempPhysicalMaxMireds, 65279);
      }
      if (endpoint.state.bridgedDeviceBasicInformation?.reachable === false || control.value === undefined) control.error = "r";
      controls.push(control);
    }
    const color = endpoint.state.colorControl;
    if (color && (("currentX" in color && "currentY" in color) || ("currentHue" in color && "currentSaturation" in color))) {
      const id = `ep${endpoint.number}_rgb`;
      const stateTopic = `/devices/${mqttId}/controls/${id}`;
      const commands = endpoint.commands.colorControl ?? [];
      const writable = commands.includes("moveToColor") || commands.includes("moveToHueAndSaturation");
      let rgb;
      if (color.colorMode === 0 && typeof color.currentHue === "number" && typeof color.currentSaturation === "number") {
        rgb = hsvToRgb(color.currentHue * 360 / 254, color.currentSaturation * 100 / 254, 100);
      } else if (typeof color.currentX === "number" && typeof color.currentY === "number") {
        rgb = xyToRgb(color.currentX / 65536, color.currentY / 65536);
      }
      const reachable = endpoint.state.bridgedDeviceBasicInformation?.reachable !== false;
      controls.push({ id, endpoint: endpoint.number, name: `Цвет RGB · ${endpoint.number}`, type: "rgb", readonly: !writable, reachable,
        stateTopic, commandTopic: writable ? `${stateTopic}/on` : undefined,
        value: rgb ? `${rgb.r};${rgb.g};${rgb.b}` : undefined, error: !reachable || !rgb ? "r" : undefined });
    }
  }
  return controls;
}

function numeric(...values: unknown[]): number {
  return values.find(value => typeof value === "number" && Number.isFinite(value)) as number;
}

export function controlAction(control: ControllerControl, payload: unknown, endpoint?: PeerEndpoint): ControlAction {
  if (control.readonly) throw new Error("Канал доступен только для чтения");
  if (control.type === "rgb") {
    if (typeof payload !== "string" || !/^\d{1,3};\d{1,3};\d{1,3}$/.test(payload)) throw new Error("RGB: ожидается R;G;B, компоненты от 0 до 255");
    const [r, g, b] = payload.split(";").map(Number);
    if ([r, g, b].some(value => value > 255)) throw new Error("RGB: компоненты должны быть от 0 до 255");
    if (endpoint?.commands.colorControl?.includes("moveToColor")) {
      const { x, y } = rgbToXy({ r, g, b });
      return { cluster: "colorControl", command: "moveToColor", args: { colorX: Math.round(x * 65536), colorY: Math.round(y * 65536), transitionTime: 0, optionsMask: { executeIfOff: true }, optionsOverride: { executeIfOff: true } } };
    }
    if (endpoint?.commands.colorControl?.includes("moveToHueAndSaturation")) {
      const { hue, saturation } = rgbToHsv({ r, g, b });
      return { cluster: "colorControl", command: "moveToHueAndSaturation", args: { hue: Math.round(hue * 254 / 360), saturation: Math.round(saturation * 254 / 100), transitionTime: 0, optionsMask: { executeIfOff: true }, optionsOverride: { executeIfOff: true } } };
    }
    throw new Error("Управление цветом не поддерживается");
  }
  if (typeof payload !== "string" || !/^-?(?:\d+\.?\d*|\.\d+)$/.test(payload.trim())) throw new Error("Ожидается числовое значение");
  const value = Number(payload);
  if (!Number.isFinite(value) || (control.min !== undefined && value < control.min) || (control.max !== undefined && value > control.max)
    || (control.type === "switch" && value !== 0 && value !== 1) || (control.choices && !Object.hasOwn(control.choices, String(value)))) {
    throw new Error("Значение вне допустимого диапазона");
  }
  const mapping = mappings.find(item => control.id === `ep${control.endpoint}_${item.key}`);
  if (!mapping?.action) throw new Error("Управление каналом не поддерживается");
  if (mapping.key === "color_temperature" && !Number.isInteger(value)) throw new Error("Ожидается целое число mired");
  return mapping.action(value);
}
