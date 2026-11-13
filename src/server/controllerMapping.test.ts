import { describe, expect, it } from "vitest";
import { controlAction, mapControls, type PeerEndpoint } from "./controllerMapping.js";

const endpoint = (state: PeerEndpoint["state"], commands: PeerEndpoint["commands"] = {}, number = 1): PeerEndpoint => ({ number, state, commands });

describe("Matter → WB controls", () => {
  it("uses stable endpoint-specific channels and only offers advertised commands", () => {
    const controls = mapControls("matter_test", [
      endpoint({ onOff: { onOff: true } }, { onOff: ["on", "off"] }),
      endpoint({ onOff: { onOff: false } }, {}, 2),
    ]);
    expect(controls[0]).toMatchObject({ id: "ep1_on_off", value: "1", readonly: false, commandTopic: "/devices/matter_test/controls/ep1_on_off/on" });
    expect(controls[1]).toMatchObject({ id: "ep2_on_off", value: "0", readonly: true });
    expect(controls[1].commandTopic).toBeUndefined();
    expect(controlAction(controls[0], "0")).toEqual({ cluster: "onOff", command: "off", args: {} });
    expect(() => controlAction(controls[1], "1")).toThrow("только для чтения");
  });

  it("converts Matter units and preserves unavailable values", () => {
    const controls = mapControls("test", [endpoint({
      levelControl: { currentLevel: 127 }, temperatureMeasurement: { measuredValue: -125 },
      relativeHumidityMeasurement: { measuredValue: null }, occupancySensing: { occupancy: { occupied: true } },
      windowCovering: { currentPositionLiftPercent100ths: 3250 },
    }, { levelControl: ["moveToLevel"] })]);
    expect(controls.map(control => control.value)).toEqual(["50", "-1.25", undefined, "1", "32.5"]);
    expect(controls[2].error).toBe("r");
    expect(controlAction(controls[0], "100")).toMatchObject({ command: "moveToLevel", args: { level: 254 } });
  });

  it("validates payloads and thermostat limits from the device", () => {
    const controls = mapControls("test", [endpoint({ thermostat: {
      occupiedHeatingSetpoint: 2050, minHeatSetpointLimit: 1000, maxHeatSetpointLimit: 2800,
      systemMode: 4, controlSequenceOfOperation: 2,
    } })]);
    expect(controls[0]).toMatchObject({ value: "20.5", min: 10, max: 28 });
    expect(controlAction(controls[0], "22.5")).toEqual({ cluster: "thermostat", attribute: "occupiedHeatingSetpoint", value: 2250 });
    for (const invalid of ["", "NaN", "Infinity", "29", "9", "0x14", "22x"]) expect(() => controlAction(controls[0], invalid)).toThrow();
    expect(() => controlAction(controls[1], "3")).toThrow();
    expect(controlAction(controls[1], "0")).toMatchObject({ value: 0 });
  });

  it("marks unreachable bridged endpoints and does not export unknown clusters", () => {
    expect(mapControls("test", [endpoint({ vendorCluster: { someValue: 123 } })])).toEqual([]);
    const [control] = mapControls("test", [endpoint({ onOff: { onOff: true }, bridgedDeviceBasicInformation: { reachable: false } })]);
    expect(control.error).toBe("r");
  });

  it("maps RGB to the peer's color command and encodes Matter option bitmaps", () => {
    const peer = endpoint({ colorControl: { currentX: 20000, currentY: 20000, colorMode: 1 } }, { colorControl: ["moveToColor"] });
    const [rgb] = mapControls("test", [peer]);
    expect(rgb.type).toBe("rgb");
    const action = controlAction(rgb, "255;0;0", peer);
    expect(action).toMatchObject({ command: "moveToColor", args: { optionsMask: { executeIfOff: true }, optionsOverride: { executeIfOff: true } } });
    for (const invalid of ["256;0;0", "1;2", "-1;2;3", "red"]) expect(() => controlAction(rgb, invalid, peer)).toThrow();
    const hs = endpoint({ colorControl: { currentHue: 0, currentSaturation: 254, colorMode: 0 } }, { colorControl: ["moveToHueAndSaturation"] });
    const [control] = mapControls("test", [hs]);
    expect(control.value).toBe("255;0;0");
    expect(controlAction(control, "0;255;0", hs)).toMatchObject({ command: "moveToHueAndSaturation", args: { hue: 85, saturation: 254 } });
  });
});
