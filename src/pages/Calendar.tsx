import { useEffect, useState } from "react";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { api, errText, type Rec } from "../api";
import { useData, type DataCtx } from "../data";
import { REMINDER_TEMPLATES } from "../schema";
import { Empty, RecActions, Section } from "../components/ui";
import { addMonths, fmtDate, parseDate, todayISO } from "../util";

export function Calendar() {
  const d = useData();
  const [showPast, setShowPast] = useState(false);
  const now = Date.now();
  const visits = d
    .byKind("visit")
    .filter((v) => (showPast ? true : (parseDate(v.data.datetime) ?? 0) >= now - 86400000 && v.data.status === "planned"))
    .sort((a, b) => (showPast ? -1 : 1) * String(a.data.datetime).localeCompare(String(b.data.datetime)));
  const reminders = d.byKind("reminder").sort((a, b) => String(a.data.next_date).localeCompare(String(b.data.next_date)));
  const doctors = d.byKind("doctor").sort((a, b) => String(a.data.name).localeCompare(String(b.data.name), "uk"));

  const done = async (r: Rec) => {
    const months = Number(r.data.interval_months) || 0;
    const ok = await d.confirm(
      months > 0
        ? `Позначити «${r.data.title}» виконаним? Наступна дата: ${fmtDate(addMonths(todayISO(), months))}.`
        : `Позначити «${r.data.title}» виконаним? Нагадування вимкнеться (без повторення).`,
    );
    if (!ok) return;
    const data = months > 0 ? { ...r.data, next_date: addMonths(todayISO(), months), last_done: todayISO() } : { ...r.data, active: false, last_done: todayISO() };
    try {
      await api.save("reminder", data, r.id, d.profileId);
      await d.reload();
    } catch (e) {
      d.toast(errText(e), true);
    }
  };

  return (
    <div>
      <div className="page-head"><h2>Календар</h2></div>
      <Section
        title="Візити"
        actions={
          <>
            <label className="check small"><input type="checkbox" checked={showPast} onChange={(e) => setShowPast(e.target.checked)} /> усі, включно з минулими</label>
            <button className="primary" onClick={() => d.edit({ kind: "visit", defaults: { status: "planned" } })}>+ Візит</button>
          </>
        }
      >
        {!visits.length && <Empty>Запланованих візитів немає.</Empty>}
        {visits.map((v) => (
          <div key={v.id} className={"item" + (v.data.status === "cancelled" ? " muted" : "")}>
            <div className="item-head">
              <span><b>{fmtDate(v.data.datetime)}</b> · {v.data.doctor || "лікар не вказаний"} {v.data.status !== "planned" && <span className="badge">{v.data.status === "done" ? "відбувся" : "скасовано"}</span>}</span>
              <RecActions rec={v} />
            </div>
            {v.data.purpose && <div>{v.data.purpose}</div>}
            <div className="grid2 small">
              {v.data.bring && <div><b>Взяти з собою:</b><p className="pre">{v.data.bring}</p></div>}
              {v.data.tests_before && <div><b>Здати перед візитом:</b><p className="pre">{v.data.tests_before}</p></div>}
            </div>
          </div>
        ))}
      </Section>

      <Section
        title="Повторювані нагадування"
        actions={
          <>
            <select
              value=""
              onChange={(e) => {
                const t = REMINDER_TEMPLATES[Number(e.target.value)];
                if (t) d.edit({ kind: "reminder", defaults: { title: t.title, interval_months: String(t.interval_months), next_date: addMonths(todayISO(), t.interval_months), active: true } });
              }}
            >
              <option value="">З шаблону…</option>
              {REMINDER_TEMPLATES.map((t, i) => <option key={i} value={i}>{t.title} — кожні {t.interval_months} міс.</option>)}
            </select>
            <button onClick={() => d.edit({ kind: "reminder", defaults: { active: true } })}>+ Нагадування</button>
          </>
        }
      >
        {!reminders.length && <Empty>Наприклад: «УЗД кожні 6 місяців», «огляд у стоматолога раз на рік».</Empty>}
        {reminders.map((r) => (
          <div key={r.id} className={"item" + (!r.data.active ? " muted" : r.data.next_date <= todayISO() ? " bad" : "")}>
            <div className="item-head">
              <span>
                🔔 <b>{r.data.title}</b> — {fmtDate(r.data.next_date)}
                {Number(r.data.interval_months) > 0 && <span className="muted"> · кожні {r.data.interval_months} міс.</span>}
                {!r.data.active && <span className="badge">вимкнено</span>}
              </span>
              <span className="row gap">
                {r.data.active && <button className="link" onClick={() => done(r)}>Виконано</button>}
                <RecActions rec={r} />
              </span>
            </div>
            {r.data.note && <p className="pre small">{r.data.note}</p>}
          </div>
        ))}
      </Section>

      <Section title="Контакти лікарів і клінік (спільні для сім'ї)" actions={<button onClick={() => d.edit({ kind: "doctor" })}>+ Контакт</button>}>
        {!doctors.length && <Empty>Контактів ще немає.</Empty>}
        {doctors.map((r) => (
          <div key={r.id} className="item">
            <div className="item-head">
              <span><b>{r.data.name}</b> {r.data.specialty && <span className="muted">· {r.data.specialty}</span>} {r.data.clinic && <span className="muted">· {r.data.clinic}</span>}</span>
              <RecActions rec={r} />
            </div>
            <div className="small">{[r.data.phone, r.data.email, r.data.address].filter(Boolean).join(" · ")}</div>
            {r.data.note && <p className="pre small muted">{r.data.note}</p>}
          </div>
        ))}
      </Section>
    </div>
  );
}

/**
 * Сповіщення macOS про візити (за добу) і нагадування (у день події та прострочені).
 * Працює, поки програма відкрита й розблокована: дані зашифровані й без пароля недоступні.
 * Текст сповіщення мінімальний — без діагнозів, бо його видно на екрані блокування.
 */
export function useNotifications(ctx: DataCtx) {
  const profilesKey = ctx.profiles.map((p) => p.id).join(",");
  useEffect(() => {
    let stopped = false;
    const check = async () => {
      try {
        let ok = await isPermissionGranted();
        if (!ok) ok = (await requestPermission()) === "granted";
        if (!ok || stopped) return;
        const sent: Record<string, string> = JSON.parse((await api.settingGet("notified")) ?? "{}");
        const today = todayISO();
        const now = Date.now();
        let changed = false;
        for (const p of ctx.profiles) {
          const recs = await api.recordsAll(p.id);
          for (const r of recs) {
            if (r.profile_id !== p.id || sent[r.id] === today) continue;
            let body: string | null = null;
            if (r.kind === "visit" && r.data.status === "planned") {
              const t = parseDate(r.data.datetime);
              if (t && t > now && t - now < 86400000) body = `${p.data.name}: візит ${fmtDate(r.data.datetime)}${r.data.doctor ? " — " + r.data.doctor : ""}`;
            }
            if (r.kind === "reminder" && r.data.active && r.data.next_date && r.data.next_date <= today)
              body = `${p.data.name}: ${r.data.title} (${fmtDate(r.data.next_date)})`;
            if (body) {
              sendNotification({ title: "Медичний архів", body });
              sent[r.id] = today;
              changed = true;
            }
          }
        }
        if (changed) await api.settingSet("notified", JSON.stringify(sent));
      } catch {
        /* заблоковано або немає дозволу — пропускаємо */
      }
    };
    check();
    const t = window.setInterval(check, 10 * 60 * 1000);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, [profilesKey]);
}
