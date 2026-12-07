import { useCallback, useEffect, useState } from "react";
import type { AppConfig, BridgeStatus, DeviceDraftResponse, MatterCommissioningInfo, MqttTopicInfo } from "../shared/types";
import { api } from "./api";

// Keep unchanged rows referentially stable so memoized MQTT rows do not render again.
export function reconcileTopics(previous: MqttTopicInfo[], incoming: MqttTopicInfo[]) {
  const byTopic = new Map(previous.map(topic => [topic.topic, topic]));
  const next = incoming.map(topic => {
    const old = byTopic.get(topic.topic);
    return old && old.value === topic.value && old.updatedAt === topic.updatedAt && old.error === topic.error && old.retained === topic.retained && JSON.stringify(old.metadata) === JSON.stringify(topic.metadata) ? old : topic;
  });
  return next.length === previous.length && next.every((topic, index) => topic === previous[index]) ? previous : next;
}
export function useBridgeData() {
  const [draft, setDraft] = useState<DeviceDraftResponse>();
  const [topics, setTopics] = useState<MqttTopicInfo[]>([]);
  const [status, setStatus] = useState<BridgeStatus>();
  const [config, setConfig] = useState<AppConfig>();
  const [commissioning, setCommissioning] = useState<MatterCommissioningInfo>();
  const [loadError, setLoadError] = useState("");
  const [live, setLive] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const [d, t, s, c, m] = await Promise.all([api.getDevices(), api.getTopics(), api.getStatus(), api.getConfig(), api.getCommissioning()]);
      setDraft(d); setTopics(old => reconcileTopics(old, t)); setStatus(s); setConfig(c); setCommissioning(m); setLoadError("");
    } catch (error) { setLoadError(error instanceof Error ? error.message : String(error)); }
  }, []);
  useEffect(() => {
    void refresh();
    const source = new EventSource("/api/v1/events");
    let timer: number | undefined;
    let full = false;
    let pending = false;
    let running = false;
    let disposed = false;
    // Throttle rather than debounce: continuous traffic must not starve updates.
    const schedule = (all: boolean) => {
      full ||= all; pending = true;
      if (timer !== undefined || running) return;
      timer = window.setTimeout(async () => {
        timer = undefined; running = true; pending = false;
        const refreshAll = full; full = false;
        try {
          if (refreshAll) await refresh();
          else { const next = await api.getTopics(); if (!disposed) { setTopics(old => reconcileTopics(old, next)); setLoadError(""); } }
        } catch (error) { if (!disposed) setLoadError(error instanceof Error ? error.message : String(error)); }
        finally { running = false; if (pending && !disposed) schedule(full); }
      }, 250);
    };
    source.onopen = () => { setLive(true); schedule(true); };
    source.onerror = () => setLive(false);
    source.onmessage = () => schedule(true);
    source.addEventListener("mqtt.topic", () => schedule(false));
    ["mqtt.connected", "mqtt.disconnected", "mqtt.error", "config.applied", "matter.commissioning.changed", "matter.factory-reset", "draft.created", "draft.updated", "draft.deleted", "draft.discarded"].forEach(name => source.addEventListener(name, () => schedule(true)));
    return () => { disposed = true; clearTimeout(timer); source.close(); };
  }, [refresh]);
  return { draft, setDraft, topics, status, config, commissioning, setCommissioning, loadError, live, refresh };
}
