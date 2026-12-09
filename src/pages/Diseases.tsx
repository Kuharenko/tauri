import { useState } from "react";
import type { Kind, Rec } from "../api";
import { useData } from "../data";
import { DISEASE_STATUS, KIND_LABEL, MED_RESULT, recordDate } from "../schema";
import { DocChips, Empty, RecActions, Section } from "../components/ui";
import { usePoints } from "./Labs";
import { isOut, rangeText } from "../labs";
import { fmtDate } from "../util";

const statusName = (s: string) => DISEASE_STATUS.find(([k]) => k === s)?.[1] ?? s;

export function Diseases() {
  const d = useData();
  const [filter, setFilter] = useState("");
  const list = d
    .byKind("disease")
    .filter((r) => !filter || r.data.status === filter)
    .sort((a, b) => String(b.data.start_date ?? "").localeCompare(String(a.data.start_date ?? "")));
  const linked = (id: string) =>
    d.records.filter((r) => r.kind !== "disease" && Array.isArray(r.data.disease_ids) && r.data.disease_ids.includes(id)).length;
  return (
    <div>
      <div className="page-head">
        <h2>Хвороби</h2>
        <div className="row gap">
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">Усі статуси</option>
            {DISEASE_STATUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <button className="primary" onClick={() => d.edit({ kind: "disease", defaults: { status: "active" } })}>+ Хвороба</button>
        </div>
      </div>
      <div className="card">
        {!list.length && <Empty>Одна картка — один діагноз, назва так, як її записав лікар. До картки прив'язуються аналізи, висновки, ліки й записи щоденника.</Empty>}
        {list.map((r) => (
          <div key={r.id} className="item clickable" onClick={() => d.go("disease", r.id)}>
            <div className="item-head">
              <b>{r.data.name}</b>
              <span className={"badge s-" + r.data.status}>{statusName(r.data.status)}</span>
            </div>
            <span className="muted">
              {r.data.icd10 && `МКХ-10: ${r.data.icd10} · `}
              {r.data.start_date ? `з ${fmtDate(r.data.start_date)}` : "дата початку не вказана"}
              {r.data.end_date ? ` по ${fmtDate(r.data.end_date)}` : ""} · прив'язаних записів: {linked(r.id)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

interface TimelineItem {
  date: string;
  rec: Rec;
}

const KIND_ICON: Partial<Record<Kind, string>> = {
  lab_report: "🧪",
  conclusion: "🩺",
  medication: "💊",
  diary: "📝",
  event: "🏥",
};

export function DiseaseCard({ id }: { id: string }) {
  const d = useData();
  const points = usePoints();
  const disease = d.byId(id);
  if (!disease) return <Empty>Хворобу не знайдено (можливо, її переміщено в кошик).</Empty>;
  const items: TimelineItem[] = d.records
    .filter((r) => r.profile_id === d.profileId && Array.isArray(r.data.disease_ids) && r.data.disease_ids.includes(id))
    .map((rec) => ({ rec, date: recordDate(rec.kind, rec.data) ?? rec.created_at }))
    .sort((a, b) => b.date.localeCompare(a.date));
  const add = (kind: Kind) =>
    d.edit({ kind, defaults: { disease_ids: [id], ...(kind === "medication" ? { status: "current" } : {}) } });

  return (
    <div>
      <div className="page-head">
        <div>
          <button className="link" onClick={() => d.go("diseases")}>← Усі хвороби</button>
          <h2>{disease.data.name} <span className={"badge s-" + disease.data.status}>{statusName(disease.data.status)}</span></h2>
          <span className="muted">
            {disease.data.icd10 && `МКХ-10: ${disease.data.icd10} · `}
            {disease.data.start_date && `з ${fmtDate(disease.data.start_date)}`}
            {disease.data.end_date && ` по ${fmtDate(disease.data.end_date)}`}
          </span>
        </div>
        <RecActions rec={disease} />
      </div>
      <Section title="Опис лікування (своїми словами)">
        <p className="pre">{disease.data.treatment || <span className="muted">Ще не описано. Натисніть «Змінити».</span>}</p>
      </Section>
      <Section
        title="Хронологія"
        actions={
          <>
            <button onClick={() => add("conclusion")}>+ Висновок</button>
            <button onClick={() => add("lab_report")}>+ Аналіз</button>
            <button onClick={() => add("medication")}>+ Ліки</button>
            <button onClick={() => add("diary")}>+ Запис</button>
            <button onClick={() => add("event")}>+ Подія</button>
          </>
        }
      >
        {!items.length && <Empty>До цієї хвороби ще нічого не прив'язано.</Empty>}
        <div className="timeline">
          {items.map(({ rec, date }) => (
            <div key={rec.id} className="tl-item">
              <div className="tl-date">{fmtDate(date)}</div>
              <div className="tl-body">
                <div className="item-head">
                  <span>{KIND_ICON[rec.kind]} <b>{KIND_LABEL[rec.kind]}</b></span>
                  <RecActions rec={rec} />
                </div>
                <TimelineBody rec={rec} points={points} />
              </div>
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}

function TimelineBody({ rec, points }: { rec: Rec; points: ReturnType<typeof usePoints> }) {
  const x = rec.data;
  switch (rec.kind) {
    case "lab_report":
      return (
        <div>
          {x.lab && <span className="muted">{x.lab} </span>}
          <DocChips ids={x.document_ids} />
          <div className="small">
            {points.filter((p) => p.reportId === rec.id).map((p, i, arr) => (
              <span key={i} className={isOut(p.status) ? "bad" : ""}>
                {p.name}: {p.value} {p.unit}{rangeText(p) ? ` (${rangeText(p)})` : ""}{i < arr.length - 1 ? "; " : ""}
              </span>
            ))}
          </div>
        </div>
      );
    case "conclusion":
      return (
        <div>
          <span className="muted">{[x.doctor, x.specialty, x.clinic].filter(Boolean).join(" · ")}</span>
          <p className="pre">{x.text}</p>
          {x.prescriptions && <p className="pre"><b>Призначення:</b> {x.prescriptions}</p>}
          <DocChips ids={x.document_ids} />
        </div>
      );
    case "medication":
      return (
        <div>
          <b>{x.trade_name}</b> {x.substance && <span className="muted">({x.substance})</span>} {x.dosage}
          <div className="muted small">
            {x.date_from && `з ${fmtDate(x.date_from)}`} {x.date_to && `по ${fmtDate(x.date_to)}`} · {x.status === "current" ? "поточний" : "завершений"}
            {x.result && ` · результат: ${MED_RESULT.find(([k]) => k === x.result)?.[1]}`}
          </div>
        </div>
      );
    case "diary":
      return <p className="pre">{x.text}{x.intensity && <span className="muted"> · інтенсивність {x.intensity}/10</span>}</p>;
    case "event":
      return (
        <div>
          <b>{x.title}</b>
          {x.description && <p className="pre">{x.description}</p>}
          <DocChips ids={x.document_ids} />
        </div>
      );
    default:
      return null;
  }
}
