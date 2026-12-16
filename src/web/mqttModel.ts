import type { MqttTopicInfo } from "../shared/types";
export type TopicFilter = "all" | "errors" | "readonly" | "writable" | "waiting";
export type TopicSort = "topic" | "description" | "value" | "status" | "updatedAt";
export function mqttTitle(topic: MqttTopicInfo, fallback?: string): string {
  const title = topic.metadata.title;
  if (title && typeof title === "object") {
    const localized = title as Record<string, unknown>;
    if (typeof localized.ru === "string") return localized.ru;
    if (typeof localized.en === "string") return localized.en;
  }
  return typeof title === "string" ? title : fallback ?? String(topic.metadata.type ?? "WB control");
}
export function isReadonly(topic: MqttTopicInfo) { return topic.metadata.readonly === true || topic.metadata.readonly === "1"; }
export function topicStatus(topic: MqttTopicInfo) { return topic.error ? `Ошибка ${topic.error}` : topic.value === undefined ? "Нет данных" : "OK"; }
export function topicDevice(topic: MqttTopicInfo) { return topic.topic.split("/")[2] || "Без устройства"; }
const collator = new Intl.Collator("ru", { numeric: true, sensitivity: "base" });
export function selectTopics(topics: MqttTopicInfo[], search: string, filter: TopicFilter, sort: TopicSort, descending: boolean) {
  const needle = search.trim().toLocaleLowerCase("ru");
  const filtered = topics.filter(topic => {
    if (filter === "errors" && !topic.error || filter === "readonly" && !isReadonly(topic) || filter === "writable" && isReadonly(topic) || filter === "waiting" && topic.value !== undefined) return false;
    return !needle || `${topic.topic} ${mqttTitle(topic)} ${topic.value ?? ""} ${topicStatus(topic)}`.toLocaleLowerCase("ru").includes(needle);
  });
  const key = (topic: MqttTopicInfo) => sort === "description" ? mqttTitle(topic) : sort === "status" ? topicStatus(topic) : topic[sort] ?? "";
  return filtered.sort((a, b) => {
    const left = key(a), right = key(b);
    const numeric = sort === "value" && left.trim() !== "" && right.trim() !== "" && Number.isFinite(Number(left)) && Number.isFinite(Number(right));
    const comparison = numeric ? Number(left) - Number(right) : collator.compare(left, right);
    return (comparison || collator.compare(a.topic, b.topic)) * (descending ? -1 : 1);
  });
}
