import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Check, Copy, LoaderCircle, X, type LucideIcon } from "lucide-react";

export function PageHeader({ eyebrow, title, description, children }: { eyebrow: string; title: string; description?: string; children?: ReactNode }) {
  return <header className="page-header"><div><small>{eyebrow}</small><h1>{title}</h1>{description && <p>{description}</p>}</div>{children}</header>;
}
export function StatusDot({ ok, label }: { ok?: boolean; label: string }) {
  return <span className="status-dot"><i className={ok ? "ok" : "warn"} />{label}</span>;
}
export function Stat({ label, value, good, detail }: { label: string; value: ReactNode; good?: boolean; detail?: string }) {
  return <div className="stat"><small>{label}</small><strong className={good ? "good" : ""}>{value}</strong>{detail && <small>{detail}</small>}</div>;
}
export function EmptyState({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return <div className="empty"><div className="empty-icon"><Icon size={24} /></div><h2>{title}</h2>{children}</div>;
}
export function Loading({ label = "Загрузка данных…" }: { label?: string }) {
  return <div className="loading" role="status"><LoaderCircle className="spin" size={18} />{label}</div>;
}
export async function copyText(value: string) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(value);
  // Clipboard API is unavailable on the bridge's ordinary LAN HTTP address.
  const input = document.createElement("textarea");
  input.value = value; input.className = "clipboard-fallback";
  document.body.append(input);
  const focused = document.activeElement as HTMLElement | null;
  input.select();
  try { if (!document.execCommand("copy")) throw new Error("Копирование недоступно"); }
  finally { input.remove(); focused?.focus(); }
}
export function CopyButton({ value, label = "Копировать MQTT-топик" }: { value: string; label?: string }) {
  const [state, setState] = useState<"idle" | "done" | "error">("idle");
  useEffect(() => { if (state === "idle") return; const timer = window.setTimeout(() => setState("idle"), 1800); return () => clearTimeout(timer); }, [state]);
  const title = state === "done" ? "Скопировано" : state === "error" ? "Не удалось скопировать. Выделите текст вручную." : label;
  return <button type="button" className="icon-button copy-button" aria-label={title} title={title} onClick={() => void copyText(value).then(() => setState("done")).catch(() => setState("error"))}>{state === "done" ? <Check size={14} /> : state === "error" ? <X size={14} /> : <Copy size={14} />}<span className="sr-only" role="status">{state !== "idle" ? title : ""}</span></button>;
}
export function Modal({ title, eyebrow, children, footer, onClose, className = "", busy = false }: { title: string; eyebrow?: string; children: ReactNode; footer?: ReactNode; onClose(): void; className?: string; busy?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { const dialog = ref.current!; const previous = document.activeElement as HTMLElement | null; dialog.showModal(); return () => { dialog.close(); previous?.focus(); }; }, []);
  return <dialog ref={ref} className={`modal ${className}`} aria-labelledby={id} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }} onClick={event => { if (event.target === event.currentTarget && !busy) { const bounds = event.currentTarget.getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose(); } }}>
    <header><div>{eyebrow && <small>{eyebrow}</small>}<h2 id={id}>{title}</h2></div><button className="icon-button" aria-label="Закрыть диалог" disabled={busy} onClick={onClose}><X size={18} /></button></header>
    <div className="modal-body">{children}</div>{footer && <footer>{footer}</footer>}
  </dialog>;
}
type DialogOptions = { title: string; body: string; confirm?: string; danger?: boolean; initialValue?: string };
type DialogRequest = DialogOptions & { resolve(value: string | null): void };
const DialogContext = createContext<(options: DialogOptions) => Promise<string | null>>(async () => null);
export function DialogProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<DialogRequest>();
  const [value, setValue] = useState("");
  const finish = (result: string | null) => { request?.resolve(result); setRequest(undefined); };
  return <DialogContext.Provider value={options => new Promise(resolve => { setValue(options.initialValue ?? ""); setRequest({ ...options, resolve }); })}>{children}{request && <Modal title={request.title} onClose={() => finish(null)} className="confirm-modal" footer={<><button className="button ghost" onClick={() => finish(null)}>Отмена</button><button className={`button ${request.danger ? "danger-button" : "primary"}`} disabled={request.initialValue !== undefined && !value.trim()} onClick={() => finish(request.initialValue !== undefined ? value.trim() : "confirmed")}>{request.confirm ?? "Подтвердить"}</button></>}><p className="confirm-body">{request.body}</p>{request.initialValue !== undefined && <label>Название устройства<input autoFocus maxLength={80} value={value} onChange={event => setValue(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && value.trim()) finish(value.trim()); }} /></label>}</Modal>}</DialogContext.Provider>;
}
export const useDialog = () => useContext(DialogContext);
export function readPreference(key: string, fallback: string) { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } }
export function savePreference(key: string, value: string) { try { localStorage.setItem(key, value); } catch { /* Storage is optional, including private browsing. */ } }
