import { useState } from "react";
import { api, errText } from "../api";
import { useData } from "../data";
import { hintText, latestFlags, seriesByKey, rangeText } from "../labs";
import { DISEASE_STATUS, KIND_LABEL, MED_RESULT, recordDate } from "../schema";
import { PeriodPicker, type Period } from "../components/Chart";
import { IndicatorChart, usePoints } from "./Labs";
import { age, byDateDesc, fmtDate, inPeriod, todayISO } from "../util";

/** Зведення для лікаря / друку. Юзер сам вибирає, що включити. Програма нічого не додає від себе. */
export function ExportPage() {
  const d = useData();
  const points = usePoints();
  const p = d.profile!;
  const [opt, setOpt] = useState({ summary: true, flags: true, meds: true, confidential: true });
  const [diseases, setDiseases] = useState<string[]>([]);
  const [indicators, setIndicators] = useState<string[]>([]);
  const [period, setPeriod] = useState<Period>("5y");
  const [diary, setDiary] = useState({ on: false, from: "", to: todayISO() });
  const toggle = (k: keyof typeof opt) => setOpt({ ...opt, [k]: !opt[k] });
  const tog = (arr: string[], set: (v: string[]) => void, v: string) => set(arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

  const allergies = d.byKind("allergy");
  const active = d.byKind("disease").filter((r) => r.data.status === "active" || r.data.status === "chronic");
  const currentMeds = d.byKind("medication").filter((r) => r.data.status === "current");
  const allMeds = d.byKind("medication").sort(byDateDesc((r) => r.data.date_from));
  const outs = latestFlags(points).filter((f) => f.out || f.transition);
  const keys = [...seriesByKey(points).keys()].sort((a, b) => a.localeCompare(b, "uk"));
  const diaryRows = d.byKind("diary").filter((r) => inPeriod(r.data.date, diary.from, diary.to)).sort(byDateDesc((r) => r.data.date));
  const statusName = (s: string) => DISEASE_STATUS.find(([k]) => k === s)?.[1] ?? s;

  const print = async () => {
    try {
      await api.print();
    } catch (e) {
      d.toast(errText(e), true);
    }
  };

  return (
    <div className="export">
      <div className="page-head no-print">
        <h2>Експорт і друк</h2>
        <button className="primary" onClick={print}>Друк / Зберегти PDF…</button>
      </div>
      <div className="card no-print export-opts">
        <p className="muted small">У діалозі друку macOS виберіть «PDF → Зберегти як PDF», щоб записати файл у вибрану папку або на флешку.</p>
        <div className="grid2">
          <div className="stack">
            <label className="check"><input type="checkbox" checked={opt.summary} onChange={() => toggle("summary")} /> Зведення (алергії, активні хвороби, поточні ліки)</label>
            <label className="check"><input type="checkbox" checked={opt.flags} onChange={() => toggle("flags")} /> Показники поза нормою і переходи</label>
            <label className="check"><input type="checkbox" checked={opt.meds} onChange={() => toggle("meds")} /> Повний список ліків</label>
            <label className="check"><input type="checkbox" checked={opt.confidential} onChange={() => toggle("confidential")} /> Позначка «Конфіденційно»</label>
            <label className="check"><input type="checkbox" checked={diary.on} onChange={() => setDiary({ ...diary, on: !diary.on })} /> Щоденник за період</label>
            {diary.on && (
              <div className="row gap">
                з <input type="date" value={diary.from} onChange={(e) => setDiary({ ...diary, from: e.target.value })} />
                по <input type="date" value={diary.to} onChange={(e) => setDiary({ ...diary, to: e.target.value })} />
              </div>
            )}
          </div>
          <div className="stack">
            <b>Історія хвороби:</b>
            <div className="chips">
              {d.byKind("disease").map((r) => (
                <button key={r.id} className={"chip" + (diseases.includes(r.id) ? " on" : "")} onClick={() => tog(diseases, setDiseases, r.id)}>{r.data.name}</button>
              ))}
            </div>
            <b>Графіки показників:</b>
            <div className="chips">
              {keys.map((k) => (
                <button key={k} className={"chip" + (indicators.includes(k) ? " on" : "")} onClick={() => tog(indicators, setIndicators, k)}>{k}</button>
              ))}
            </div>
            {indicators.length > 0 && <PeriodPicker value={period} onChange={setPeriod} />}
          </div>
        </div>
      </div>

      <div className="print-area">
        {opt.confidential && <div className="confidential">КОНФІДЕНЦІЙНО · медичні дані</div>}
        <h1>{p.data.name}</h1>
        <p>
          {p.data.birth_date && <>Дата народження: {fmtDate(p.data.birth_date)} ({age(p.data.birth_date)}). </>}
          {p.data.blood_group && <>Група крові: {p.data.blood_group}. </>}
          Сформовано: {fmtDate(todayISO())}. Дані внесено власником архіву; програма не ставить діагнозів.
        </p>

        {opt.summary && (
          <>
            <h2>Алергії</h2>
            {allergies.length ? (
              <ul>{allergies.map((r) => <li key={r.id}><b>{r.data.substance}</b>{r.data.reaction && ` — ${r.data.reaction}`}{r.data.confirmed_by && ` (підтвердив: ${r.data.confirmed_by})`}</li>)}</ul>
            ) : <p>Не внесено.</p>}
            <h2>Активні та хронічні хвороби</h2>
            {active.length ? (
              <ul>{active.map((r) => <li key={r.id}><b>{r.data.name}</b>{r.data.icd10 && ` (${r.data.icd10})`} — {statusName(r.data.status)}{r.data.start_date && `, з ${fmtDate(r.data.start_date)}`}</li>)}</ul>
            ) : <p>Немає.</p>}
            <h2>Поточні ліки</h2>
            {currentMeds.length ? (
              <ul>{currentMeds.map((r) => <li key={r.id}><b>{r.data.trade_name}</b>{r.data.substance && ` (${r.data.substance})`} — {r.data.dosage}{r.data.date_from && `, з ${fmtDate(r.data.date_from)}`}</li>)}</ul>
            ) : <p>Немає.</p>}
          </>
        )}

        {opt.flags && (
          <>
            <h2>Показники поза нормою (останні значення)</h2>
            {outs.length ? outs.map((f) => <p key={f.point.key} className="hint-print">{hintText(f.point, f.prev)}</p>) : <p>Немає.</p>}
          </>
        )}

        {indicators.map((k) => {
          const s = seriesByKey(points).get(k) ?? [];
          return (
            <div key={k + period} className="avoid-break">
              <IndicatorChart keyName={k} period={period} withContext />
              <table className="values">
                <thead><tr><th>Дата</th><th>Значення</th><th>Норма з бланку</th><th>Лабораторія</th></tr></thead>
                <tbody>
                  {[...s].reverse().map((pt, i) => (
                    <tr key={i}><td>{fmtDate(pt.date)}</td><td>{pt.value} {pt.unit}</td><td>{rangeText(pt) || "норму не задано"}</td><td>{pt.lab}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })}

        {diseases.map((id) => {
          const dis = d.byId(id);
          if (!dis) return null;
          const items = d.records
            .filter((r) => r.profile_id === d.profileId && Array.isArray(r.data.disease_ids) && r.data.disease_ids.includes(id))
            .sort((a, b) => String(recordDate(a.kind, a.data) ?? "").localeCompare(String(recordDate(b.kind, b.data) ?? "")));
          return (
            <div key={id}>
              <h2>Історія хвороби: {dis.data.name}</h2>
              <p>{dis.data.icd10 && `МКХ-10: ${dis.data.icd10}. `}Статус: {statusName(dis.data.status)}.{dis.data.start_date && ` З ${fmtDate(dis.data.start_date)}.`}</p>
              {dis.data.treatment && <p className="pre"><b>Опис лікування (зі слів власника):</b> {dis.data.treatment}</p>}
              <table className="values">
                <tbody>
                  {items.map((r) => (
                    <tr key={r.id}>
                      <td>{fmtDate(recordDate(r.kind, r.data))}</td>
                      <td>{KIND_LABEL[r.kind]}</td>
                      <td className="pre">
                        {r.kind === "conclusion" && `${[r.data.doctor, r.data.specialty, r.data.clinic].filter(Boolean).join(", ")}: ${r.data.text}${r.data.prescriptions ? `\nПризначення: ${r.data.prescriptions}` : ""}`}
                        {r.kind === "medication" && `${r.data.trade_name} ${r.data.dosage ?? ""}${r.data.date_to ? ` (по ${fmtDate(r.data.date_to)})` : ""}`}
                        {r.kind === "diary" && r.data.text}
                        {r.kind === "event" && `${r.data.title}${r.data.description ? ": " + r.data.description : ""}`}
                        {r.kind === "lab_report" && points.filter((x) => x.reportId === r.id).map((x) => `${x.name}: ${x.value} ${x.unit}${rangeText(x) ? ` (${rangeText(x)})` : ""}`).join("; ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })}

        {opt.meds && (
          <>
            <h2>Список ліків</h2>
            <table className="values">
              <thead><tr><th>Препарат</th><th>Дозування</th><th>Період</th><th>Результат (оцінка власника)</th></tr></thead>
              <tbody>
                {allMeds.map((r) => (
                  <tr key={r.id}>
                    <td>{r.data.trade_name}{r.data.substance && ` (${r.data.substance})`}</td>
                    <td>{r.data.dosage}</td>
                    <td>{fmtDate(r.data.date_from)} — {r.data.status === "current" ? "досі" : fmtDate(r.data.date_to)}</td>
                    <td>{MED_RESULT.find(([k]) => k === r.data.result)?.[1]}{r.data.side_effects && `; побічні: ${r.data.side_effects}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        {diary.on && (
          <>
            <h2>Щоденник {diary.from && `з ${fmtDate(diary.from)}`} {diary.to && `по ${fmtDate(diary.to)}`}</h2>
            <table className="values">
              <tbody>
                {diaryRows.map((r) => (
                  <tr key={r.id}><td>{fmtDate(r.data.date)}</td><td className="pre">{r.data.text}{r.data.intensity && ` (${r.data.intensity}/10)`}</td></tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </div>
  );
}
