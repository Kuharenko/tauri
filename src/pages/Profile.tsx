import { useState } from "react";
import { useData } from "../data";
import { SCHEMAS } from "../schema";
import { Chart, PeriodPicker, type ChartSeries, type Period } from "../components/Chart";
import { Empty, RecActions, Section } from "../components/ui";
import { parseNum } from "../labs";
import { age, byDateDesc, fmtDate, parseDate } from "../util";

export function ProfilePage() {
  const d = useData();
  const p = d.profile!;
  const text = (SCHEMAS.profile ?? []).filter((f) => f.type === "textarea");
  const sexName = p.data.sex === "f" ? "жіноча" : p.data.sex === "m" ? "чоловіча" : "—";
  return (
    <div>
      <div className="page-head">
        <h2>Профіль: {p.data.name}</h2>
        <RecActions rec={p} />
      </div>
      <div className="grid2">
        <Section title="Постійні дані">
          <table className="kv">
            <tbody>
              <tr><td>Дата народження</td><td>{fmtDate(p.data.birth_date)} {p.data.birth_date && <span className="muted">({age(p.data.birth_date)})</span>}</td></tr>
              <tr><td>Стать</td><td>{sexName}</td></tr>
              <tr><td>Група крові</td><td>{p.data.blood_group || "—"}</td></tr>
            </tbody>
          </table>
          {text.map((f) => (
            <div key={f.key} className="mt">
              <b>{f.label}</b>
              <p className="pre">{p.data[f.key] || <span className="muted">—</span>}</p>
            </div>
          ))}
        </Section>
        <Allergies />
      </div>
      <Measurements />
    </div>
  );
}

function Allergies() {
  const d = useData();
  const list = d.byKind("allergy").sort(byDateDesc((r) => r.data.date));
  return (
    <Section title="Алергії" actions={<button onClick={() => d.edit({ kind: "allergy" })}>+ Алергія</button>}>
      {!list.length && <Empty>Алергій не внесено.</Empty>}
      {list.map((r) => (
        <div key={r.id} className="item">
          <div className="item-head"><b>{r.data.substance}</b><RecActions rec={r} /></div>
          <span className="muted">
            {[r.data.reaction, r.data.date && fmtDate(r.data.date), r.data.confirmed_by && `підтвердив: ${r.data.confirmed_by}`].filter(Boolean).join(" · ")}
          </span>
        </div>
      ))}
    </Section>
  );
}

function Measurements() {
  const d = useData();
  const all = d.byKind("measurement");
  const types = [...new Set(all.map((r) => String(r.data.type)))].sort((a, b) => a.localeCompare(b, "uk"));
  const [type, setType] = useState<string>("");
  const [period, setPeriod] = useState<Period>("all");
  const cur = type && types.includes(type) ? type : types[0];
  const rows = all.filter((r) => r.data.type === cur).sort(byDateDesc((r) => r.data.date));
  const unit = rows[0]?.data.unit ?? "";

  // Тиск «120/80» показується двома лініями. Оригінальний рядок не змінюється.
  const series: ChartSeries[] = [];
  const asc = [...rows].reverse();
  const isPair = asc.some((r) => String(r.data.value).includes("/"));
  if (isPair) {
    const sys = [], dia = [];
    for (const r of asc) {
      const [a, b] = String(r.data.value).split("/").map((x) => parseNum(x));
      const t = parseDate(r.data.date) ?? 0;
      if (a != null) sys.push({ t, y: a, label: `${r.data.value} ${r.data.unit ?? ""}` });
      if (b != null) dia.push({ t, y: b, label: `${r.data.value} ${r.data.unit ?? ""}` });
    }
    series.push({ name: "Систолічний", color: "#dc2626", points: sys }, { name: "Діастолічний", color: "#2563eb", points: dia });
  } else {
    series.push({
      name: "",
      color: "#2563eb",
      points: asc
        .map((r) => ({ t: parseDate(r.data.date) ?? 0, y: parseNum(r.data.value) as number, label: `${r.data.value} ${r.data.unit ?? ""}` }))
        .filter((p) => p.y != null),
    });
  }

  return (
    <Section
      title="Вимірювання"
      actions={
        <>
          {types.length > 0 && (
            <select value={cur} onChange={(e) => setType(e.target.value)}>
              {types.map((t) => <option key={t}>{t}</option>)}
            </select>
          )}
          <PeriodPicker value={period} onChange={setPeriod} />
          <button onClick={() => d.edit({ kind: "measurement", defaults: cur ? { type: cur, unit } : {} })}>+ Вимірювання</button>
        </>
      }
    >
      {!types.length ? (
        <Empty>Вага, зріст, тиск, пульс або власний тип (наприклад, глюкоза з глюкометра).</Empty>
      ) : (
        <>
          <Chart series={series} period={period} unit={unit} />
          <table className="values">
            <thead><tr><th>Дата</th><th>Значення</th><th>Примітка</th><th></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{fmtDate(r.data.date)}</td>
                  <td>{r.data.value} {r.data.unit}</td>
                  <td className="muted">{r.data.note}</td>
                  <td><RecActions rec={r} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Section>
  );
}
