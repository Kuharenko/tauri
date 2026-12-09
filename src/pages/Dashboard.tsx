import { useEffect, useState } from "react";
import { api } from "../api";
import { useData } from "../data";
import { hintText, latestFlags, seriesByKey } from "../labs";
import { DISEASE_STATUS } from "../schema";
import { PeriodPicker, type Period } from "../components/Chart";
import { Empty, Section } from "../components/ui";
import { IndicatorChart, usePoints } from "./Labs";
import { age, fmtDate, parseDate, todayISO } from "../util";

export function Dashboard() {
  const d = useData();
  const points = usePoints();
  const flags = latestFlags(points);
  const outs = flags.filter((f) => f.out);
  const backToNorm = flags.filter((f) => f.transition && !f.out);
  const [pinned, setPinned] = useState<string[]>([]);
  const [period, setPeriod] = useState<Period>("1y");
  const [lastBackup, setLastBackup] = useState<string | null | undefined>(undefined);
  const pinKey = `pinned:${d.profileId}`;

  useEffect(() => {
    api.settingGet(pinKey).then((v) => setPinned(v ? JSON.parse(v) : [])).catch(() => {});
    api.settingGet("last_backup_at").then(setLastBackup).catch(() => {});
  }, [pinKey]);
  const savePinned = (v: string[]) => {
    setPinned(v);
    api.settingSet(pinKey, JSON.stringify(v)).catch(() => {});
  };

  const p = d.profile!;
  const active = d.byKind("disease").filter((r) => r.data.status === "active" || r.data.status === "chronic");
  const meds = d.byKind("medication").filter((r) => r.data.status === "current");
  const now = Date.now();
  const visits = d
    .byKind("visit")
    .filter((v) => v.data.status === "planned" && (parseDate(v.data.datetime) ?? 0) >= now - 3600000)
    .sort((a, b) => String(a.data.datetime).localeCompare(String(b.data.datetime)))
    .slice(0, 5);
  const due = d.byKind("reminder").filter((r) => r.data.active && r.data.next_date && r.data.next_date <= addDays(30));
  const allKeys = [...seriesByKey(points).keys()].sort((a, b) => a.localeCompare(b, "uk"));
  const backupDays = lastBackup ? Math.floor((now - (parseDate(lastBackup) ?? 0)) / 86400000) : null;
  const statusName = (s: string) => DISEASE_STATUS.find(([k]) => k === s)?.[1] ?? s;

  return (
    <div>
      <div className="page-head">
        <h2>
          {p.data.name} <small className="muted">{age(p.data.birth_date)}{p.data.blood_group ? ` · ${p.data.blood_group}` : ""}</small>
        </h2>
      </div>
      {lastBackup !== undefined && (backupDays == null || backupDays >= 7) && (
        <div className="banner warn">
          {backupDays == null ? "Бекапу ще не було." : `Останній бекап був ${backupDays} дн. тому.`}{" "}
          <button className="link" onClick={() => d.go("settings")}>Зробити бекап</button>
        </div>
      )}

      <div className="grid2">
        <Section title="Поза нормою">
          {!outs.length && <Empty>Останні значення всіх показників із нормою з бланку — у межах діапазону.</Empty>}
          {outs.map((f) => (
            <div key={f.point.key} className="hint out clickable" onClick={() => d.go("labs", f.point.key)}>
              {f.transition && <b>Перехід із норми в «не норму». </b>}
              {hintText(f.point, f.prev)}
            </div>
          ))}
          {backToNorm.length > 0 && (
            <>
              <h4>Повернулися в межі норми</h4>
              {backToNorm.map((f) => (
                <div key={f.point.key} className="hint clickable" onClick={() => d.go("labs", f.point.key)}>
                  {hintText(f.point, f.prev)}
                </div>
              ))}
            </>
          )}
        </Section>

        <div className="stack">
          <Section title="Активні хвороби">
            {!active.length && <Empty>Немає.</Empty>}
            {active.map((r) => (
              <div key={r.id} className="item clickable" onClick={() => d.go("disease", r.id)}>
                <b>{r.data.name}</b> <span className="muted">· {statusName(r.data.status)}{r.data.start_date ? ` · з ${fmtDate(r.data.start_date)}` : ""}</span>
              </div>
            ))}
          </Section>
          <Section title="Поточні ліки">
            {!meds.length && <Empty>Немає.</Empty>}
            {meds.map((r) => (
              <div key={r.id} className="item">
                <b>{r.data.trade_name}</b> <span className="muted">{r.data.dosage}{r.data.date_from ? ` · з ${fmtDate(r.data.date_from)}` : ""}</span>
              </div>
            ))}
          </Section>
          <Section title="Найближчі візити і нагадування">
            {!visits.length && !due.length && <Empty>Немає запланованого.</Empty>}
            {visits.map((v) => (
              <div key={v.id} className="item">
                <b>{fmtDate(v.data.datetime)}</b> {v.data.doctor} <span className="muted">{v.data.purpose}</span>
              </div>
            ))}
            {due.map((r) => (
              <div key={r.id} className={"item" + (r.data.next_date <= todayISO() ? " bad" : "")}>
                🔔 {r.data.title} — {fmtDate(r.data.next_date)}
              </div>
            ))}
          </Section>
        </div>
      </div>

      <Section
        title="Вибрані графіки"
        actions={
          <>
            <PeriodPicker value={period} onChange={setPeriod} />
            <select value="" onChange={(e) => e.target.value && savePinned([...pinned, e.target.value])}>
              <option value="">+ Додати графік</option>
              {allKeys.filter((k) => !pinned.includes(k)).map((k) => <option key={k}>{k}</option>)}
            </select>
          </>
        }
      >
        {!pinned.length && <Empty>Виберіть показники, які хочете бачити тут. Поруч з'являться смуги прийому ліків і події.</Empty>}
        {pinned.map((k) => (
          <div key={k + period} className="pinned">
            <button className="link danger small right" onClick={() => savePinned(pinned.filter((x) => x !== k))}>Прибрати</button>
            <IndicatorChart keyName={k} withContext period={period} />
          </div>
        ))}
      </Section>
    </div>
  );
}

function addDays(n: number) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}
