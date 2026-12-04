import { describe, expect, it } from "vitest";
import type { MqttTopicInfo } from "../shared/types";
import { isReadonly, selectTopics } from "./mqttModel";
import { reconcileTopics } from "./useBridgeData";
const topics: MqttTopicInfo[] = [
  { topic: "/devices/wb/controls/Temperature", value: "22", metadata: { title: { ru: "Температура", en: "Temperature" }, readonly: true }, updatedAt: "2026-01-01T12:00:00Z" },
  { topic: "/devices/wb/controls/Relay", value: "1", metadata: { readonly: "0" }, error: "w", updatedAt: "2026-01-01T12:00:01Z" },
  { topic: "/devices/wb/controls/Humidity", metadata: { readonly: "1" } },
];
describe("MQTT catalog view", () => {
  it("searches localized descriptions and values without mutating the source order", () => {
    expect(selectTopics(topics, "  ТЕМПЕРАТУРА ", "all", "topic", false)).toEqual([topics[0]]);
    expect(selectTopics(topics, "22", "all", "topic", false)).toEqual([topics[0]]);
    expect(topics[0].value).toBe("22");
  });
  it("distinguishes missing state, control errors and WB readonly metadata", () => {
    expect(selectTopics(topics, "", "errors", "topic", false)).toEqual([topics[1]]);
    expect(selectTopics(topics, "", "waiting", "topic", false)).toEqual([topics[2]]);
    expect(selectTopics(topics, "", "writable", "topic", false)).toEqual([topics[1]]);
    expect(isReadonly(topics[0])).toBe(true);
    expect(isReadonly(topics[2])).toBe(true);
  });
  it("sorts numeric values naturally and timestamps chronologically in both directions", () => {
    expect(selectTopics(topics, "", "all", "value", true).map(t => t.value)).toEqual(["22", "1", undefined]);
    expect(selectTopics(topics, "", "all", "updatedAt", true)[0]).toBe(topics[1]);
    expect(selectTopics(topics, "", "all", "updatedAt", false)[0]).toBe(topics[2]);
    const decimals = ["23.6", "23.12", "-10", "-1"].map((value, i) => ({ ...topics[0], topic: String(i), value }));
    expect(selectTopics(decimals, "", "all", "value", false).map(t => t.value)).toEqual(["-10", "-1", "23.12", "23.6"]);
  });
  it("preserves unchanged row identity while accepting values, metadata, deletion and ordering", () => {
    expect(reconcileTopics(topics, structuredClone(topics))).toBe(topics);
    const incoming = structuredClone(topics); incoming[0].value = "23";
    const next = reconcileTopics(topics, incoming);
    expect(next[0]).not.toBe(topics[0]); expect(next[1]).toBe(topics[1]);
    incoming[1].metadata.readonly = true;
    expect(reconcileTopics(topics, incoming)[1]).not.toBe(topics[1]);
    expect(reconcileTopics(topics, [topics[2], topics[0]])).toEqual([topics[2], topics[0]]);
  });
});
