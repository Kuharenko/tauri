import { useEffect, useMemo, useState, type ReactNode } from "react";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { api, errText, type Json, type Kind, type Rec, type Version } from "../api";
import { useData } from "../data";
import { KIND_LABEL, MEASUREMENT_TYPES, SCHEMAS, recordTitle, type Field } from "../schema";
import { fmtDate, fmtSize, todayISO } from "../util";

export function Modal(props: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && props.onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [props.onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className={"modal" + (props.wide ? " wide" : "")}>
        <div className="modal-head">
          <h3>{props.title}</h3>
          <button className="icon" onClick={props.onClose} title="Закрити">✕</button>
        </div>
        <div className="modal-body">{props.children}</div>
        {props.footer && <div className="modal-foot">{props.footer}</div>}
      </div>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Section(props: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      <div className="card-head">
        <h3>{props.title}</h3>
        <div className="row gap">{props.actions}</div>
      </div>
      {props.children}
    </section>
  );
}

/** Кнопки «Змінити / Історія / У кошик» для будь-якого запису. */
export function RecActions({ rec, onEdit }: { rec: Rec; onEdit?: () => void }) {
  const d = useData();
  return (
    <span className="rec-actions">
      <button className="link" onClick={onEdit ?? (() => d.edit({ kind: rec.kind, rec }))}>Змінити</button>
      {rec.version > 1 && <button className="link" onClick={() => d.history(rec)}>Історія ({rec.version - 1})</button>}
      <button className="link danger" onClick={() => d.trash(rec)}>У кошик</button>
    </span>
  );
}

export function DiseaseChips({ ids }: { ids?: string[] }) {
  const d = useData();
  if (!ids?.length) return null;
  return (
    <span className="chips">
      {ids.map((id) => {
        const r = d.byId(id);
        return (
          <button key={id} className="chip" onClick={() => r && d.go("disease", id)} disabled={!r}>
            {r ? r.data.name : "видалена хвороба"}
          </button>
        );
      })}
    </span>
  );
}

export function DocChips({ ids }: { ids?: string[] }) {
  const d = useData();
  if (!ids?.length) return null;
  return (
    <span className="chips">
      {ids.map((id) => {
        const m = d.docs.find((x) => x.id === id);
        return (
          <button key={id} className="chip doc" onClick={() => m && d.openDoc(id)} disabled={!m}>
            📄 {m ? m.file_name : "документ у кошику"}
          </button>
        );
      })}
    </span>
  );
}

// ---------------- Поля форми ----------------

export function DiseasePicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const d = useData();
  const diseases = d.byKind("disease");
  if (!diseases.length) return <span className="muted">Хвороб ще немає</span>;
  return (
    <div className="chips">
      {diseases.map((r) => {
        const on = value.includes(r.id);
        return (
          <button
            type="button"
            key={r.id}
            className={"chip" + (on ? " on" : "")}
            onClick={() => onChange(on ? value.filter((x) => x !== r.id) : [...value, r.id])}
          >
            {on ? "✓ " : ""}
            {r.data.name}
          </button>
        );
      })}
    </div>
  );
}

export function DocPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const d = useData();
  const [busy, setBusy] = useState(false);
  const add = async () => {
    const sel = await openDialog({
      multiple: true,
      filters: [{ name: "PDF і фото", extensions: ["pdf", "jpg", "jpeg", "png", "heic", "tif", "tiff", "webp"] }],
    });
    if (!sel) return;
    const paths = Array.isArray(sel) ? sel : [sel];
    setBusy(true);
    try {
      const ids: string[] = [];
      for (const p of paths) ids.push((await api.docImport(d.profileId, p)).id);
      await d.reload();
      onChange([...value, ...ids]);
    } catch (e) {
      d.toast(errText(e), true);
    } finally {
      setBusy(false);
    }
  };
  const [pick, setPick] = useState("");
  const others = d.docs.filter((x) => !value.includes(x.id));
  return (
    <div>
      <div className="chips">
        {value.map((id) => {
          const m = d.docs.find((x) => x.id === id);
          return (
            <span key={id} className="chip doc">
              <button type="button" className="link" onClick={() => d.openDoc(id)}>📄 {m?.file_name ?? "документ"}</button>
              <button type="button" className="link" title="Відв'язати (файл лишається в архіві)" onClick={() => onChange(value.filter((x) => x !== id))}>✕</button>
            </span>
          );
        })}
      </div>
      <div className="row gap mt">
        <button type="button" onClick={add} disabled={busy}>{busy ? "Шифрування…" : "+ Додати файл (PDF / фото)"}</button>
        {others.length > 0 && (
          <select value={pick} onChange={(e) => { if (e.target.value) onChange([...value, e.target.value]); setPick(""); }}>
            <option value="">…або вибрати з архіву</option>
            {others.map((x) => <option key={x.id} value={x.id}>{x.file_name} ({fmtDate(x.added_at)})</option>)}
          </select>
        )}
      </div>
    </div>
  );
}

export function FieldInput({ f, value, onChange }: { f: Field; value: any; onChange: (v: any) => void }) {
  const d = useData();
  const suggestions = useMemo(() => {
    if (f.suggest === "doctors") return d.byKind("doctor").map((r) => String(r.data.name));
    if (f.suggest === "clinics") return [...new Set(d.byKind("doctor").map((r) => String(r.data.clinic ?? "")).filter(Boolean))];
    if (f.suggest === "measurementTypes")
      return [...new Set([...Object.keys(MEASUREMENT_TYPES), ...d.byKind("measurement").map((r) => String(r.data.type))])];
    return [];
  }, [f.suggest, d]);
  switch (f.type) {
    case "textarea":
      return <textarea value={value ?? ""} placeholder={f.placeholder} onChange={(e) => onChange(e.target.value)} rows={4} />;
    case "date":
      return <input type="date" value={value ?? ""} onChange={(e) => onChange(e.target.value)} />;
    case "datetime":
      return <input type="datetime-local" value={value ?? ""} onChange={(e) => onChange(e.target.value)} />;
    case "number":
      return <input type="number" value={value ?? ""} onChange={(e) => onChange(e.target.value)} />;
    case "select":
      return (
        <select value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
          {f.options!.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      );
    case "bool":
      return <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />;
    case "diseases":
      return <DiseasePicker value={value ?? []} onChange={onChange} />;
    case "docs":
      return <DocPicker value={value ?? []} onChange={onChange} />;
    case "suggest": {
      const listId = `dl-${f.key}`;
      return (
        <>
          <input list={listId} value={value ?? ""} placeholder={f.placeholder} onChange={(e) => onChange(e.target.value)} />
          <datalist id={listId}>{suggestions.map((s) => <option key={s} value={s} />)}</datalist>
        </>
      );
    }
    default:
      return <input value={value ?? ""} placeholder={f.placeholder} onChange={(e) => onChange(e.target.value)} />;
  }
}

export function FormGrid({ fields, data, set }: { fields: Field[]; data: Json; set: (k: string, v: any) => void }) {
  return (
    <div className="form-grid">
      {fields.map((f) => (
        <label key={f.key} className={f.wide ? "wide" : ""}>
          <span>{f.label}{f.required ? " *" : ""}</span>
          <FieldInput f={f} value={data[f.key]} onChange={(v) => set(f.key, v)} />
          {f.hint && <small className="muted">{f.hint}</small>}
        </label>
      ))}
    </div>
  );
}

/** Універсальний редактор запису за схемою. */
export function RecordEditor({ kind, rec, defaults, onClose }: { kind: Kind; rec?: Rec; defaults?: Json; onClose: () => void }) {
  const d = useData();
  const fields = SCHEMAS[kind] ?? [];
  const [data, setData] = useState<Json>(() => {
    if (rec) return structuredClone(rec.data);
    const init: Json = {};
    for (const f of fields) {
      if (f.type === "date" && f.required) init[f.key] = todayISO();
      if (f.type === "select" && f.options) init[f.key] = f.options[0][0];
      if (f.type === "bool") init[f.key] = true;
    }
    return { ...init, ...defaults };
  });
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: any) =>
    setData((p) => {
      const n = { ...p, [k]: v };
      // підставляємо одиницю для стандартних вимірювань, якщо юзер її ще не вписав
      if (kind === "measurement" && k === "type" && !p.unit && MEASUREMENT_TYPES[v]) n.unit = MEASUREMENT_TYPES[v];
      return n;
    });
  const missing = fields.filter((f) => f.required && !String(data[f.key] ?? "").trim());
  const submit = async () => {
    setBusy(true);
    try {
      await api.save(kind, data, rec?.id, d.profileId);
      await d.reload();
      onClose();
    } catch (e) {
      d.toast(errText(e), true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={(rec ? "Змінити: " : "Новий запис: ") + KIND_LABEL[kind]}
      onClose={onClose}
      wide
      footer={
        <>
          {missing.length > 0 && <span className="muted">Заповніть: {missing.map((f) => f.label).join(", ")}</span>}
          <button onClick={onClose}>Скасувати</button>
          <button className="primary" disabled={busy || missing.length > 0} onClick={submit}>Зберегти</button>
        </>
      }
    >
      <FormGrid fields={fields} data={data} set={set} />
    </Modal>
  );
}

const ACTION_LABEL: Record<string, string> = { update: "до зміни", trash: "перед видаленням у кошик" };

export function HistoryModal({ rec, onClose }: { rec: Rec; onClose: () => void }) {
  const [versions, setVersions] = useState<Version[] | null>(null);
  useEffect(() => {
    api.versions(rec.id).then(setVersions).catch(() => setVersions([]));
  }, [rec.id]);
  const fields = SCHEMAS[rec.kind] ?? [];
  const label = (k: string) => fields.find((f) => f.key === k)?.label ?? k;
  const show = (v: any) => (Array.isArray(v) ? (v.length ? `${v.length} шт.` : "—") : typeof v === "boolean" ? (v ? "так" : "ні") : String(v ?? "—") || "—");
  return (
    <Modal title={`Історія змін: ${recordTitle(rec.kind, rec.data)}`} onClose={onClose} wide>
      <p className="muted">Поточна версія: {rec.version}, змінено {fmtDate(rec.updated_at)}. Нижче — попередні стани запису.</p>
      {versions === null && <p>Завантаження…</p>}
      {versions?.map((v, i) => {
        const keys = Object.keys(v.data).filter((k) => k !== "values");
        return (
          <div key={i} className="version">
            <b>Версія {v.version}</b> <span className="muted">збережено {fmtDate(v.saved_at)} ({ACTION_LABEL[v.action] ?? v.action})</span>
            <table className="kv">
              <tbody>
                {keys.map((k) => (
                  <tr key={k} className={JSON.stringify(v.data[k]) !== JSON.stringify(rec.data[k]) ? "changed" : ""}>
                    <td>{label(k)}</td>
                    <td>{show(v.data[k])}</td>
                  </tr>
                ))}
                {Array.isArray(v.data.values) && (
                  <tr className={JSON.stringify(v.data.values) !== JSON.stringify(rec.data.values) ? "changed" : ""}>
                    <td>Показники</td>
                    <td>{v.data.values.map((x: any) => `${x.name}: ${x.value} ${x.unit ?? ""}`).join("; ")}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        );
      })}
      {versions?.length === 0 && <Empty>Попередніх версій немає.</Empty>}
    </Modal>
  );
}

/** Перегляд документа всередині програми: розшифровано в пам'ять, без тимчасових файлів. */
export function DocViewer({ id, onClose }: { id: string; onClose: () => void }) {
  const d = useData();
  const meta = d.docs.find((x) => x.id === id);
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let u: string | null = null;
    api
      .docRead(id)
      .then((buf) => {
        u = URL.createObjectURL(new Blob([buf], { type: meta?.mime ?? "application/octet-stream" }));
        setUrl(u);
      })
      .catch((e) => setErr(errText(e)));
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [id]);
  const exportCopy = async () => {
    const dest = await saveDialog({ defaultPath: meta?.file_name });
    if (!dest) return;
    try {
      await api.docExport(id, dest);
      d.toast("Копію оригіналу збережено.");
    } catch (e) {
      d.toast(errText(e), true);
    }
  };
  const isImage = meta?.mime.startsWith("image/");
  return (
    <Modal
      title={meta?.file_name ?? "Документ"}
      onClose={onClose}
      wide
      footer={
        <>
          <span className="muted">{meta && `${fmtSize(meta.size)} · додано ${fmtDate(meta.added_at)} · SHA-256 ${meta.sha256.slice(0, 12)}…`}</span>
          <button onClick={exportCopy}>Зберегти копію…</button>
          <button className="primary" onClick={onClose}>Закрити</button>
        </>
      }
    >
      {err && <p className="error">{err}</p>}
      {url && (isImage ? <img className="doc-view" src={url} alt="" /> : <iframe className="doc-view" src={url} title="document" />)}
      {meta?.mime === "image/heic" && <p className="muted">Якщо HEIC-фото не відображається, збережіть копію й відкрийте у «Перегляді».</p>}
    </Modal>
  );
}

export function ConfirmModal(props: { text: string; danger?: boolean; onAnswer: (ok: boolean) => void }) {
  return (
    <Modal
      title="Підтвердження"
      onClose={() => props.onAnswer(false)}
      footer={
        <>
          <button onClick={() => props.onAnswer(false)}>Скасувати</button>
          <button className={props.danger ? "danger-btn" : "primary"} onClick={() => props.onAnswer(true)}>Так</button>
        </>
      }
    >
      <p style={{ whiteSpace: "pre-wrap" }}>{props.text}</p>
    </Modal>
  );
}
