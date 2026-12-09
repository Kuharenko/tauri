import { useState } from "react";
import { useData } from "../data";
import { MED_RESULT } from "../schema";
import { DiseaseChips, DocChips, Empty, RecActions } from "../components/ui";
import { byDateDesc, fmtDate, inPeriod } from "../util";

export function Conclusions() {
  const d = useData();
  const [q, setQ] = useState("");
  const list = d
    .byKind("conclusion")
    .filter((r) => !q || JSON.stringify(r.data).toLowerCase().includes(q.toLowerCase()))
    .sort(byDateDesc((r) => r.data.date));
  return (
    <div>
      <div className="page-head">
        <h2>Висновки лікарів</h2>
        <div className="row gap">
          <input placeholder="Пошук…" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="primary" onClick={() => d.edit({ kind: "conclusion" })}>+ Висновок</button>
        </div>
      </div>
      <div className="card">
        {!list.length && <Empty>Дата, лікар, спеціальність, клініка, текст висновку дослівно, призначення і файл-оригінал.</Empty>}
        {list.map((r) => (
          <div key={r.id} className="item">
            <div className="item-head">
              <span><b>{fmtDate(r.data.date)}</b> · {[r.data.specialty, r.data.doctor, r.data.clinic].filter(Boolean).join(" · ")}</span>
              <RecActions rec={r} />
            </div>
            <p className="pre">{r.data.text}</p>
            {r.data.prescriptions && <p className="pre"><b>Призначення:</b> {r.data.prescriptions}</p>}
            <DiseaseChips ids={r.data.disease_ids} /> <DocChips ids={r.data.document_ids} />
          </div>
        ))}
      </div>
    </div>
  );
}

export function Diary() {
  const d = useData();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [disease, setDisease] = useState("");
  const list = d
    .byKind("diary")
    .filter((r) => (!from && !to) || inPeriod(r.data.date, from, to))
    .filter((r) => !disease || (r.data.disease_ids ?? []).includes(disease))
    .sort(byDateDesc((r) => r.data.date));
  return (
    <div>
      <div className="page-head">
        <h2>Щоденник здоров'я</h2>
        <button className="primary" onClick={() => d.edit({ kind: "diary" })}>+ Запис</button>
      </div>
      <div className="row gap filters">
        <label>з <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>по <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <select value={disease} onChange={(e) => setDisease(e.target.value)}>
          <option value="">Усі хвороби</option>
          {d.byKind("disease").map((r) => <option key={r.id} value={r.id}>{r.data.name}</option>)}
        </select>
        {(from || to || disease) && <button className="link" onClick={() => { setFrom(""); setTo(""); setDisease(""); }}>Скинути</button>}
      </div>
      <div className="card">
        {!list.length && <Empty>Короткий запис: дата + текст, наприклад «болів живіт». За бажанням — хвороба й інтенсивність 1–10.</Empty>}
        {list.map((r) => (
          <div key={r.id} className="item">
            <div className="item-head">
              <span>
                <b>{fmtDate(r.data.date)}</b>
                {r.data.intensity && <span className="badge">{r.data.intensity}/10</span>}
              </span>
              <RecActions rec={r} />
            </div>
            <p className="pre">{r.data.text}</p>
            <DiseaseChips ids={r.data.disease_ids} />
          </div>
        ))}
      </div>
    </div>
  );
}

export function Meds() {
  const d = useData();
  const [tab, setTab] = useState<"current" | "finished">("current");
  const all = d.byKind("medication");
  const list = all.filter((r) => (r.data.status ?? "current") === tab).sort(byDateDesc((r) => r.data.date_from));
  const sameSubstance = (r: (typeof all)[number]) =>
    r.data.substance
      ? all.filter((x) => x.id !== r.id && String(x.data.substance ?? "").trim().toLowerCase() === String(r.data.substance).trim().toLowerCase())
      : [];
  return (
    <div>
      <div className="page-head">
        <h2>Аптечка</h2>
        <div className="row gap">
          <div className="seg">
            <button className={tab === "current" ? "on" : ""} onClick={() => setTab("current")}>Поточні</button>
            <button className={tab === "finished" ? "on" : ""} onClick={() => setTab("finished")}>Завершені</button>
          </div>
          <button className="primary" onClick={() => d.edit({ kind: "medication", defaults: { status: "current" } })}>+ Препарат</button>
        </div>
      </div>
      <div className="card">
        {!list.length && <Empty>{tab === "current" ? "Поточних препаратів немає." : "Завершених курсів немає."}</Empty>}
        {list.map((r) => {
          const x = r.data;
          const same = sameSubstance(r);
          return (
            <div key={r.id} className="item">
              <div className="item-head">
                <span>
                  <b>{x.trade_name}</b> {x.substance && <span className="muted">({x.substance})</span>} {x.form && <span className="muted">· {x.form}</span>}
                </span>
                <RecActions rec={r} />
              </div>
              <div>{x.dosage}</div>
              <div className="muted small">
                {[x.date_from && `з ${fmtDate(x.date_from)}`, x.date_to && `по ${fmtDate(x.date_to)}`, x.prescribed_by && `призначив: ${x.prescribed_by}`]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
              <DiseaseChips ids={x.disease_ids} />
              {(x.result || x.side_effects || x.comment) && (
                <div className="small mt">
                  {x.result && <span>Результат (оцінка юзера): <b>{MED_RESULT.find(([k]) => k === x.result)?.[1]}</b>. </span>}
                  {x.side_effects && <span>Побічні реакції: {x.side_effects}. </span>}
                  {x.comment && <span className="pre">{x.comment}</span>}
                </div>
              )}
              {same.length > 0 && (
                <div className="muted small">Та сама діюча речовина у ваших записах: {same.map((s) => s.data.trade_name).join(", ")}. Це довідка, а не рекомендація до заміни.</div>
              )}
            </div>
          );
        })}
      </div>
      <p className="muted small">Аналоги з Державного реєстру лікарських засобів (імпорт файлом) з'являться у версії 2.</p>
    </div>
  );
}
