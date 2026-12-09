import { useMemo, useState } from "react";
import { api, errText, type Rec } from "../api";
import { useData } from "../data";
import { allPoints, hintText, isOut, latestFlags, rangeText, seriesByKey, statusLabel, type LabReport, type LabValue, type Point } from "../labs";
import { Chart, PeriodPicker, type ChartBand, type ChartMarker, type Period } from "../components/Chart";
import { DiseaseChips, DiseasePicker, DocChips, DocPicker, Empty, Modal, RecActions, Section } from "../components/ui";
import { byDateDesc, fmtDate, parseDate, todayISO } from "../util";

export function usePoints() {
  const d = useData();
  return useMemo(() => allPoints(d.byKind("lab_report"), d.byKind("indicator")), [d.records, d.profileId]);
}

export function Labs({ initial }: { initial?: string }) {
  const [tab, setTab] = useState<"reports" | "indicators" | "dict">(initial ? "indicators" : "reports");
  const [selected, setSelected] = useState<string | undefined>(initial);
  return (
    <div>
      <div className="page-head">
        <h2>Аналізи</h2>
        <div className="seg">
          <button className={tab === "reports" ? "on" : ""} onClick={() => setTab("reports")}>Бланки</button>
          <button className={tab === "indicators" ? "on" : ""} onClick={() => setTab("indicators")}>Показники і графіки</button>
          <button className={tab === "dict" ? "on" : ""} onClick={() => setTab("dict")}>Довідник назв</button>
        </div>
      </div>
      {tab === "reports" && <Reports onOpenIndicator={(k) => { setSelected(k); setTab("indicators"); }} />}
      {tab === "indicators" && <Indicators selected={selected} onSelect={setSelected} />}
      {tab === "dict" && <Dictionary />}
    </div>
  );
}

function Reports({ onOpenIndicator }: { onOpenIndicator: (k: string) => void }) {
  const d = useData();
  const points = usePoints();
  const reports = d.byKind("lab_report").sort(byDateDesc((r) => r.data.date));
  return (
    <Section title="Бланки аналізів" actions={<button className="primary" onClick={() => d.edit({ kind: "lab_report" })}>+ Внести бланк</button>}>
      {!reports.length && <Empty>Внесіть перший бланк: оригінал (PDF або фото) і показники з нього вручну.</Empty>}
      {reports.map((r) => {
        const rep = r.data as LabReport;
        const pts = points.filter((p) => p.reportId === r.id);
        return (
          <div key={r.id} className="item">
            <div className="item-head">
              <b>{fmtDate(rep.date)}</b> {rep.lab && <span>· {rep.lab}</span>}
              <RecActions rec={r} />
            </div>
            <DiseaseChips ids={rep.disease_ids} /> <DocChips ids={rep.document_ids} />
            {rep.note && <p className="muted">{rep.note}</p>}
            <table className="values">
              <thead>
                <tr><th>Показник</th><th>Значення</th><th>Норма з бланку</th><th></th></tr>
              </thead>
              <tbody>
                {pts.map((p, i) => (
                  <tr key={i} className={isOut(p.status) ? "out" : ""}>
                    <td><button className="link" onClick={() => onOpenIndicator(p.key)}>{p.name}</button>{p.key !== p.name && <small className="muted"> → {p.key}</small>}</td>
                    <td>{p.value} {p.unit}</td>
                    <td>{rangeText(p) || <span className="muted">норму не задано</span>}</td>
                    <td>{p.status === "below" ? "↓ нижче" : p.status === "above" ? "↑ вище" : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </Section>
  );
}

const emptyRow = (): LabValue => ({ name: "", value: "", unit: "", ref_low: "", ref_high: "" });

/** Редактор бланку: значення вносяться вручну, як на папері. Програма нічого не округлює. */
export function LabReportEditor({ rec, defaults, onClose }: { rec?: Rec; defaults?: Partial<LabReport>; onClose: () => void }) {
  const d = useData();
  const points = usePoints();
  const [data, setData] = useState<LabReport>(() =>
    rec ? structuredClone(rec.data as LabReport) : { date: todayISO(), lab: "", note: "", disease_ids: [], document_ids: [], values: [emptyRow()], ...defaults },
  );
  const [busy, setBusy] = useState(false);
  const labs = [...new Set(d.byKind("lab_report").map((r) => r.data.lab).filter(Boolean))];
  const names = [...new Set(points.map((p) => p.name))];
  const lastByName = new Map(points.map((p) => [p.name, p]));
  const setRow = (i: number, k: keyof LabValue, v: string) =>
    setData((p) => {
      const values = p.values.map((r, j) => (j === i ? { ...r, [k]: v } : r));
      // підказуємо одиницю з попереднього бланку, якщо поле ще порожнє
      if (k === "name" && !values[i].unit && lastByName.get(v)) values[i].unit = lastByName.get(v)!.unit;
      return { ...p, values };
    });
  const submit = async () => {
    setBusy(true);
    try {
      const clean = { ...data, values: data.values.filter((v) => v.name.trim() || v.value.trim()) };
      await api.save("lab_report", clean, rec?.id, d.profileId);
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
      title={rec ? "Змінити бланк аналізу" : "Новий бланк аналізу"}
      onClose={onClose}
      wide
      footer={
        <>
          <button onClick={onClose}>Скасувати</button>
          <button className="primary" disabled={busy || !data.date} onClick={submit}>Зберегти</button>
        </>
      }
    >
      <div className="form-grid">
        <label><span>Дата забору *</span><input type="date" value={data.date} onChange={(e) => setData({ ...data, date: e.target.value })} /></label>
        <label>
          <span>Лабораторія</span>
          <input list="labs-dl" value={data.lab} onChange={(e) => setData({ ...data, lab: e.target.value })} />
          <datalist id="labs-dl">{labs.map((l) => <option key={l} value={l} />)}</datalist>
        </label>
        <label className="wide"><span>Хвороби</span><DiseasePicker value={data.disease_ids ?? []} onChange={(v) => setData({ ...data, disease_ids: v })} /></label>
        <label className="wide"><span>Оригінал бланку</span><DocPicker value={data.document_ids ?? []} onChange={(v) => setData({ ...data, document_ids: v })} /></label>
        <label className="wide"><span>Примітка</span><input value={data.note ?? ""} onChange={(e) => setData({ ...data, note: e.target.value })} /></label>
      </div>
      <h4>Показники (як на бланку)</h4>
      <datalist id="ind-names">{names.map((n) => <option key={n} value={n} />)}</datalist>
      <table className="edit-values">
        <thead>
          <tr><th>Назва</th><th>Значення</th><th>Одиниця</th><th>Норма від</th><th>Норма до</th><th></th></tr>
        </thead>
        <tbody>
          {data.values.map((v, i) => (
            <tr key={i}>
              <td><input list="ind-names" value={v.name} onChange={(e) => setRow(i, "name", e.target.value)} placeholder="напр. Гемоглобін" /></td>
              <td><input value={v.value} onChange={(e) => setRow(i, "value", e.target.value)} /></td>
              <td><input value={v.unit} onChange={(e) => setRow(i, "unit", e.target.value)} /></td>
              <td><input value={v.ref_low} onChange={(e) => setRow(i, "ref_low", e.target.value)} /></td>
              <td><input value={v.ref_high} onChange={(e) => setRow(i, "ref_high", e.target.value)} /></td>
              <td><button className="icon" title="Прибрати рядок" onClick={() => setData({ ...data, values: data.values.filter((_, j) => j !== i) })}>✕</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="mt" onClick={() => setData({ ...data, values: [...data.values, emptyRow()] })}>+ Рядок</button>
      <p className="muted small">
        Норма береться лише з бланку. Якщо на бланку її немає — залиште порожнім: програма напише «норму не задано» і нічого не підказуватиме.
      </p>
    </Modal>
  );
}

function Indicators({ selected, onSelect }: { selected?: string; onSelect: (k: string) => void }) {
  const points = usePoints();
  const flags = latestFlags(points).sort((a, b) => a.point.key.localeCompare(b.point.key, "uk"));
  if (!flags.length) return <Empty>Показників ще немає. Внесіть бланк аналізу.</Empty>;
  const key = selected ?? flags[0].point.key;
  return (
    <div className="split">
      <div className="card list-col">
        {flags.map((f) => (
          <button key={f.point.key} className={"list-row" + (f.point.key === key ? " on" : "")} onClick={() => onSelect(f.point.key)}>
            <span>{f.point.key}</span>
            <span className={f.out ? "bad" : "muted"}>{f.point.value} {f.point.unit}</span>
          </button>
        ))}
      </div>
      <div className="card grow">
        <IndicatorChart keyName={key} withContext showHints />
      </div>
    </div>
  );
}

/** Графік одного показника + (необов'язково) смуги ліків і події поруч. */
export function IndicatorChart({ keyName, withContext, showHints, period: fixedPeriod }: { keyName: string; withContext?: boolean; showHints?: boolean; period?: Period }) {
  const d = useData();
  const points = usePoints();
  const [period, setPeriod] = useState<Period>(fixedPeriod ?? "all");
  const series = seriesByKey(points).get(keyName) ?? [];
  if (!series.length) return <Empty>Немає даних для «{keyName}».</Empty>;
  const unit = series[series.length - 1].unit;
  const same = series.filter((p) => p.unit === unit && p.num != null);
  const other = series.filter((p) => p.unit !== unit || p.num == null);
  const ctx = withContext ? chartContext(d) : { bands: [], markers: [] };
  return (
    <div>
      <div className="row between">
        <h3>{keyName}</h3>
        {!fixedPeriod && <PeriodPicker value={period} onChange={setPeriod} />}
      </div>
      <Chart
        period={period}
        unit={unit}
        series={[{
          name: "",
          color: "#2563eb",
          points: same.map((p) => ({ t: parseDate(p.date) ?? 0, y: p.num!, label: `${p.value} ${p.unit}${rangeText(p) ? ` (норма ${rangeText(p)})` : ""}${p.lab ? `, ${p.lab}` : ""}`, out: isOut(p.status), low: p.low, high: p.high })),
        }]}
        bands={ctx.bands}
        markers={ctx.markers}
      />
      {withContext && (ctx.bands.length > 0 || ctx.markers.length > 0) && (
        <p className="muted small">Під графіком: смуги — прийом ліків, ромби — події з хронології. Програма лише показує їх поруч і нічого не стверджує про зв'язок.</p>
      )}
      {other.length > 0 && (
        <p className="muted small">
          Не на графіку (інша одиниця або нечислове значення): {other.map((p) => `${p.value} ${p.unit} (${fmtDate(p.date)})`).join("; ")}. Конвертація одиниць — у наступній версії.
        </p>
      )}
      {showHints && <HintList series={series} />}
    </div>
  );
}

function HintList({ series }: { series: Point[] }) {
  const rows = series.map((p, i) => ({ p, prev: i > 0 ? series[i - 1] : undefined })).reverse();
  return (
    <div className="hints">
      {rows.map(({ p, prev }, i) => (
        <div key={i} className={"hint" + (isOut(p.status) ? " out" : "")}>{hintText(p, prev)}</div>
      ))}
    </div>
  );
}

export function chartContext(d: ReturnType<typeof useData>): { bands: ChartBand[]; markers: ChartMarker[] } {
  const bands: ChartBand[] = d
    .byKind("medication")
    .filter((m) => m.data.date_from)
    .map((m) => ({
      label: m.data.trade_name,
      from: parseDate(m.data.date_from)!,
      to: parseDate(m.data.date_to) ?? Date.now(),
    }));
  const markers: ChartMarker[] = [
    ...d.byKind("event").map((e) => ({ t: parseDate(e.data.date) ?? 0, label: e.data.title })),
    ...d.byKind("conclusion").map((c) => ({ t: parseDate(c.data.date) ?? 0, label: `Висновок: ${c.data.specialty || c.data.doctor || ""}` })),
    ...d.byKind("diary").map((c) => ({ t: parseDate(c.data.date) ?? 0, label: String(c.data.text).slice(0, 60) })),
  ].filter((m) => m.t);
  return { bands, markers };
}

function Dictionary() {
  const d = useData();
  const points = usePoints();
  const inds = d.byKind("indicator").sort((a, b) => String(a.data.name).localeCompare(String(b.data.name), "uk"));
  const unmapped = [...new Set(points.filter((p) => p.key === p.name.trim()).map((p) => p.name.trim()))].filter(
    (n) => !inds.some((i) => i.data.name === n),
  );
  return (
    <div className="grid2">
      <Section title="Зведені назви" actions={<button className="primary" onClick={() => d.edit({ kind: "indicator" })}>+ Показник</button>}>
        <p className="muted small">Різні написи одного показника («Вітамін D» і «25-OH D») зводяться до однієї назви — тоді графік за 10 років не розпадеться. Довідник спільний для всієї сім'ї.</p>
        {!inds.length && <Empty>Довідник порожній.</Empty>}
        {inds.map((r) => (
          <div key={r.id} className="item">
            <div className="item-head"><b>{r.data.name}</b><RecActions rec={r} /></div>
            <span className="muted small">{String(r.data.aliases ?? "").split("\n").filter(Boolean).join(" · ") || "без інших написів"}</span>
          </div>
        ))}
      </Section>
      <Section title="Назви з бланків без зведення">
        {!unmapped.length && <Empty>Усі назви зведено.</Empty>}
        {unmapped.map((n) => (
          <div key={n} className="item row between">
            <span>{n}</span>
            <span className="row gap">
              <button className="link" onClick={() => d.edit({ kind: "indicator", defaults: { name: n, aliases: "" } })}>Зробити основною назвою</button>
              {inds.length > 0 && (
                <select
                  value=""
                  onChange={(e) => {
                    const target = inds.find((i) => i.id === e.target.value);
                    if (target)
                      api.save("indicator", { ...target.data, aliases: [String(target.data.aliases ?? "").trim(), n].filter(Boolean).join("\n") }, target.id)
                        .then(d.reload)
                        .catch((er) => d.toast(errText(er), true));
                  }}
                >
                  <option value="">Додати як напис до…</option>
                  {inds.map((i) => <option key={i.id} value={i.id}>{i.data.name}</option>)}
                </select>
              )}
            </span>
          </div>
        ))}
      </Section>
    </div>
  );
}

export { statusLabel };
