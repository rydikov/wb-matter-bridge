import { memo, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronRight, List, ListTree, Radio, Search, SlidersHorizontal, X } from "lucide-react";
import type { AppConfig, BridgeStatus, MqttTopicInfo } from "../shared/types";
import { CopyButton, EmptyState, Modal, PageHeader, Stat, StatusDot } from "./ui";
import { isReadonly, mqttTitle, selectTopics, topicDevice, topicStatus, type TopicFilter, type TopicSort } from "./mqttModel";

type Row = { kind: "topic"; topic: MqttTopicInfo } | { kind: "group"; device: string; count: number };
const columns: { key: TopicSort; title: string }[] = [{ key: "topic", title: "MQTT-топик" }, { key: "description", title: "Описание" }, { key: "value", title: "Значение" }, { key: "status", title: "Состояние" }, { key: "updatedAt", title: "Обновление" }];
export function MqttPage({ topics, status, config, live }: { topics: MqttTopicInfo[]; status?: BridgeStatus; config?: AppConfig; live: boolean }) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<TopicFilter>("all");
  const [sort, setSort] = useState<TopicSort>("topic");
  const [descending, setDescending] = useState(false);
  const [grouped, setGrouped] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string>();
  const scroll = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ top: 0, height: 600 });
  const visible = useMemo(() => selectTopics(topics, search, filter, sort, descending), [topics, search, filter, sort, descending]);
  const rows = useMemo<Row[]>(() => {
    if (!grouped) return visible.map(topic => ({ kind: "topic", topic }));
    const groups = new Map<string, MqttTopicInfo[]>();
    for (const topic of visible) { const key = topicDevice(topic); const group = groups.get(key) ?? []; group.push(topic); groups.set(key, group); }
    return [...groups].flatMap(([device, members]): Row[] => [{ kind: "group", device, count: members.length }, ...(collapsed.has(device) ? [] : members.map(topic => ({ kind: "topic" as const, topic }))) ]);
  }, [visible, grouped, collapsed]);
  useEffect(() => { scroll.current?.scrollTo({ top: 0 }); setViewport(old => ({ ...old, top: 0 })); }, [search, filter, grouped, sort, descending]);
  useEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setViewport(old => ({ ...old, height: element.clientHeight })));
    observer.observe(element); return () => observer.disconnect();
  }, []);
  const virtual = rows.length > 150;
  const start = virtual ? Math.max(0, Math.min(rows.length - 1, Math.floor(Math.max(0, viewport.top - 40) / 40)) - 8) : 0;
  const end = virtual ? Math.min(rows.length, start + Math.ceil(viewport.height / 40) + 17) : rows.length;
  const detail = topics.find(topic => topic.topic === selected);
  const errors = useMemo(() => topics.filter(topic => topic.error).length, [topics]);
  return <>
    <PageHeader eyebrow="Мониторинг / MQTT" title="MQTT-топики" description="Каталог каналов Wiren Board. Данные обновляются в реальном времени."><span className="live-label"><StatusDot ok={live && status?.mqtt.connected} label={live && status?.mqtt.connected ? "Прямой эфир" : "Нет соединения"} /></span></PageHeader>
    <div className="stats mqtt-stats"><Stat label="MQTT-брокер" value={<span className="mono broker">{status?.mqtt.url ?? config?.mqtt.url ?? "—"}</span>} detail="Настройки подключения — в config.json" /><Stat label="Соединение" value={<StatusDot ok={status?.mqtt.connected} label={status?.mqtt.connected ? "Подключён" : "Недоступен"} />} /><Stat label="Каналы" value={topics.length} /><Stat label="С ошибками" value={errors} good={!errors} /></div>
    <section className="panel mqtt-panel" aria-label="Каталог MQTT">
      <div className="panel-toolbar"><div className="search-field"><Search size={16} /><input aria-label="Поиск MQTT-топиков" placeholder="Поиск по топику, описанию или значению…" value={search} onChange={event => setSearch(event.target.value)} />{search && <button className="icon-button" aria-label="Очистить поиск" onClick={() => setSearch("")}><X size={14} /></button>}</div>
        <div className="table-filters"><SlidersHorizontal size={15} /><select aria-label="Фильтр MQTT-топиков" value={filter} onChange={event => setFilter(event.target.value as TopicFilter)}><option value="all">Все каналы</option><option value="errors">С ошибками</option><option value="readonly">Только чтение</option><option value="writable">Управляемые</option><option value="waiting">Без данных</option></select></div>
        <div className="segmented" aria-label="Вид списка"><button className={!grouped ? "active" : ""} aria-pressed={!grouped} title="Плоский список" aria-label="Плоский список" onClick={() => setGrouped(false)}><List size={16} /></button><button className={grouped ? "active" : ""} aria-pressed={grouped} title="По устройствам" aria-label="По устройствам" onClick={() => setGrouped(true)}><ListTree size={16} /></button></div>
      </div>
      <div className="topic-scroll" ref={scroll} onScroll={event => { const top = event.currentTarget.scrollTop; setViewport(old => ({ ...old, top })); }}>
        <table className="topic-table" aria-label="MQTT-топики" aria-rowcount={rows.length + 1}><colgroup><col className="col-topic" /><col className="col-description" /><col className="col-value" /><col className="col-status" /><col className="col-time" /></colgroup>
          <thead><tr>{columns.map(column => <th key={column.key} aria-sort={sort === column.key ? descending ? "descending" : "ascending" : "none"}><button onClick={() => { if (sort === column.key) setDescending(!descending); else { setSort(column.key); setDescending(false); } }}>{column.title}{sort === column.key ? descending ? <ArrowDown size={12} /> : <ArrowUp size={12} /> : <ArrowUpDown size={12} />}</button></th>)}</tr></thead>
          <tbody>{start > 0 && <tr aria-hidden="true"><td colSpan={5} className="virtual-spacer" style={{ height: start * 40 }} /></tr>}
            {rows.slice(start, end).map((row, index) => row.kind === "group" ? <tr className="topic-group" key={`group:${row.device}`} aria-rowindex={start + index + 2}><td colSpan={5}><button aria-expanded={!collapsed.has(row.device)} onClick={() => setCollapsed(old => { const next = new Set(old); if (next.has(row.device)) next.delete(row.device); else next.add(row.device); return next; })}>{collapsed.has(row.device) ? <ChevronRight size={14} /> : <ChevronDown size={14} />}<span className="mono">{row.device}</span><span className="count">{row.count}</span></button></td></tr> : <TopicRow key={row.topic.topic} topic={row.topic} search={search.trim()} rowIndex={start + index + 2} onSelect={setSelected} />)}
            {end < rows.length && <tr aria-hidden="true"><td colSpan={5} className="virtual-spacer" style={{ height: (rows.length - end) * 40 }} /></tr>}
          </tbody>
        </table>
        {!rows.length && <EmptyState icon={Radio} title={topics.length ? "Ничего не найдено" : "Ожидание MQTT-данных"}><p>{topics.length ? "Измените поисковый запрос или фильтр." : "Каналы появятся после получения сообщений от брокера."}</p>{(search || filter !== "all") && <button className="button ghost" onClick={() => { setSearch(""); setFilter("all"); }}>Сбросить фильтры</button>}</EmptyState>}
      </div>
      <footer className="table-footer"><span>Показано <b>{visible.length}</b> из {topics.length} каналов</span><span><span className="mono">/devices/#</span><span className="footer-hint"> · Выберите топик для просмотра metadata</span></span></footer>
    </section>
    {detail && <Modal title="Информация о канале" eyebrow="MQTT / Metadata" onClose={() => setSelected(undefined)} className="topic-detail"><div className="detail-topic"><code>{detail.topic}</code><CopyButton value={detail.topic} /></div><dl className="detail-grid"><dt>Описание</dt><dd>{mqttTitle(detail)}</dd><dt>Значение</dt><dd className="mono">{detail.value ?? "Нет данных"}</dd><dt>Доступ</dt><dd>{isReadonly(detail) ? "Только чтение" : "Чтение и управление"}</dd><dt>Состояние</dt><dd>{topicStatus(detail)}</dd><dt>Обновление</dt><dd className="mono">{detail.updatedAt ? new Date(detail.updatedAt).toLocaleString("ru") : "—"}</dd><dt>Retained</dt><dd>{detail.retained ? "Да" : "Нет"}</dd></dl><h3>Исходные metadata</h3><pre className="metadata-json">{JSON.stringify(detail.metadata, null, 2)}</pre></Modal>}
  </>;
}
function Highlight({ text, search, segmented = false }: { text: string; search: string; segmented?: boolean }) {
  const parts = [];
  const needle = search.toLocaleLowerCase("ru");
  const lower = text.toLocaleLowerCase("ru");
  let cursor = 0;
  const plain = (value: string) => segmented ? value.split("/").map((part, index) => <span key={index}>{index > 0 && <span className="topic-separator">/</span>}{part}</span>) : value;
  if (!needle) return <>{plain(text)}</>;
  let index = lower.indexOf(needle);
  while (index !== -1) { parts.push(<span key={`p${cursor}`}>{plain(text.slice(cursor, index))}</span>, <mark key={`m${index}`}>{text.slice(index, index + needle.length)}</mark>); cursor = index + needle.length; index = lower.indexOf(needle, cursor); }
  parts.push(<span key="end">{plain(text.slice(cursor))}</span>);
  return <>{parts}</>;
}
const TopicRow = memo(function TopicRow({ topic, search, onSelect, rowIndex }: { topic: MqttTopicInfo; search: string; onSelect(topic: string): void; rowIndex: number }) {
  const previous = useRef(topic.value);
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    if (previous.current === topic.value) return;
    previous.current = topic.value; setFlash(true);
    const timer = window.setTimeout(() => setFlash(false), 200);
    return () => clearTimeout(timer);
  }, [topic.value]);
  return <tr className={flash ? "value-updated" : ""} aria-rowindex={rowIndex}>
    <td><div className="topic-cell"><button className="topic-link mono" title={topic.topic} onClick={() => onSelect(topic.topic)}><Highlight text={topic.topic} search={search} segmented /></button><CopyButton value={topic.topic} /></div></td>
    <td title={mqttTitle(topic)}><span className="truncate"><Highlight text={mqttTitle(topic)} search={search} /></span></td>
    <td className="value-cell mono" title={topic.value}><span className="truncate"><Highlight text={topic.value ?? "—"} search={search} /></span></td>
    <td><span className={`topic-status ${topic.error ? "bad" : topic.value === undefined ? "muted-text" : "good"}`}>{topicStatus(topic)}</span>{isReadonly(topic) && <span title="Только чтение" className="access-tag">RO</span>}</td>
    <td><time className="mono" title={topic.updatedAt ? new Date(topic.updatedAt).toLocaleString("ru") : undefined}>{topic.updatedAt ? new Date(topic.updatedAt).toLocaleTimeString("ru") : "—"}</time></td>
  </tr>;
});
