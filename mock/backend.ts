// Імітація Rust-ядра для розробки інтерфейсу в браузері на ВИГАДАНИХ даних:
//   npm run mock   → http://127.0.0.1:1420
// Реальні медичні дані сюди не потрапляють; шифрування тут немає.
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";

type Rec = { id: string; kind: string; profile_id: string | null; data: any; version: number; created_at: string; updated_at: string; deleted_at: string | null };

const now = () => new Date().toISOString().slice(0, 19);
let seq = 0;
const uid = () => `id-${++seq}`;
const records: Rec[] = [];
const versions: Record<string, any[]> = {};
const settings: Record<string, string> = {};
const docs: any[] = [];
let unlocked = new URLSearchParams(location.search).has("unlocked");

function add(kind: string, profile_id: string | null, data: any): Rec {
  const r = { id: uid(), kind, profile_id, data, version: 1, created_at: now(), updated_at: now(), deleted_at: null };
  records.push(r);
  return r;
}

// ---- Вигадані дані ----
const p1 = add("profile", null, { name: "Олена", birth_date: "1986-04-12", sex: "f", blood_group: "A(II) Rh+", family_history: "Мама — гіпертонія.", lifestyle: "Біг 2 рази на тиждень." });
add("profile", null, { name: "Андрій", birth_date: "1984-09-30", sex: "m", blood_group: "O(I) Rh+" });
add("profile", null, { name: "Марійка", birth_date: "2016-02-03", sex: "f" });
const g = add("disease", p1.id, { name: "Хронічний гастрит", icd10: "K29.5", status: "chronic", start_date: "2019-03-10", treatment: "Дієта, курс ІПП двічі на рік." });
const hypo = add("disease", p1.id, { name: "Дефіцит вітаміну D", status: "active", start_date: "2025-01-15", treatment: "" });
add("indicator", null, { name: "Вітамін D (25-OH)", aliases: "25-OH D\nВітамін D" });
const vd = [["2023-02-10", "35", "Сінево"], ["2024-08-14", "28", "Діла"], ["2025-01-12", "18", "Сінево"], ["2025-07-20", "32", "Сінево"], ["2026-08-14", "35", "Діла"], ["2026-11-28", "24", "Сінево"]];
for (const [date, v, lab] of vd)
  add("lab_report", p1.id, {
    date, lab, disease_ids: [hypo.id], document_ids: [],
    values: [
      { name: date < "2025" ? "25-OH D" : "Вітамін D", value: v, unit: "нг/мл", ref_low: "30", ref_high: "100" },
      { name: "Гемоглобін", value: String(118 + Math.round(Math.random() * 20)), unit: "г/л", ref_low: "120", ref_high: "150" },
      { name: "Феритин", value: "<5", unit: "нг/мл", ref_low: "", ref_high: "" },
    ],
  });
add("medication", p1.id, { trade_name: "Аквадетрим", substance: "холекальциферол", form: "краплі", dosage: "4 краплі на день", status: "finished", date_from: "2025-01-20", date_to: "2025-06-30", disease_ids: [hypo.id], result: "helped" });
add("medication", p1.id, { trade_name: "Вігантол", substance: "холекальциферол", form: "краплі", dosage: "2 краплі на день", status: "current", date_from: "2026-12-01", disease_ids: [hypo.id] });
add("conclusion", p1.id, { date: "2025-01-15", doctor: "Петренко І. В.", specialty: "Ендокринолог", clinic: "Клініка «Здоров'я»", text: "Дефіцит вітаміну D. Рекомендовано прийом холекальциферолу.", prescriptions: "Аквадетрим 4 кр/добу, 5 міс.", disease_ids: [hypo.id] });
add("diary", p1.id, { date: "2026-03-10", text: "Болів живіт після їжі", intensity: "4", disease_ids: [g.id] });
add("event", p1.id, { date: "2021-06-02", type: "surgery", title: "Апендектомія", description: "Лапароскопічно." });
add("allergy", p1.id, { substance: "Пеніцилін", reaction: "Кропив'янка", date: "2010-05-01", confirmed_by: "алерголог" });
for (const [date, v] of [["2026-01-05", "121/79"], ["2026-04-11", "128/84"], ["2026-09-20", "119/76"], ["2026-11-30", "132/86"]]) add("measurement", p1.id, { date, type: "Тиск", value: v, unit: "мм рт. ст." });
add("visit", p1.id, { datetime: "2026-12-20T10:30", doctor: "Петренко І. В.", purpose: "Контроль вітаміну D", bring: "Результати аналізів", tests_before: "Вітамін D (25-OH)", status: "planned" });
add("reminder", p1.id, { title: "УЗД щитоподібної залози", interval_months: "6", next_date: "2026-12-01", active: true });
add("doctor", null, { name: "Петренко І. В.", specialty: "Ендокринолог", clinic: "Клініка «Здоров'я»", phone: "+380 44 000 00 00" });
versions[g.id] = [{ version: 1, data: { ...g.data, status: "active" }, action: "update", saved_at: "2024-01-01T10:00:00" }];
g.version = 2;

const visible = (pid: string | null) => records.filter((r) => !r.deleted_at && (r.profile_id === null || r.profile_id === pid));

mockWindows("main");
mockIPC((cmd, a: any) => {
  switch (cmd) {
    case "status": return { initialized: true, unlocked, touch_id_available: true, touch_id_enabled: true, wait_secs: 0, autolock_secs: 300 };
    case "unlock": case "unlock_touch_id": case "recover": unlocked = true; return null;
    case "setup": unlocked = true; return "ABCD-EFGH-JKLM-NPQR-STUV-WXYZ-2345-6789";
    case "lock": unlocked = false; return null;
    case "touch_activity": return null;
    case "records_all": return visible(a.profileId);
    case "record_save": {
      const ex = records.find((r) => r.id === a.id);
      if (ex) { (versions[ex.id] ??= []).unshift({ version: ex.version, data: ex.data, action: "update", saved_at: now() }); ex.data = a.data; ex.version++; ex.updated_at = now(); return ex; }
      return add(a.kind, a.profileId, a.data);
    }
    case "record_trash": { const r = records.find((x) => x.id === a.id)!; r.deleted_at = now(); return null; }
    case "record_restore": { const r = records.find((x) => x.id === a.id)!; r.deleted_at = null; return null; }
    case "record_purge": records.splice(records.findIndex((x) => x.id === a.id), 1); return null;
    case "record_versions": return versions[a.id] ?? [];
    case "trash_list": return { records: records.filter((r) => r.deleted_at), documents: docs.filter((d) => d.deleted_at) };
    case "doc_list": return docs.filter((d) => !d.deleted_at);
    case "setting_get": return settings[a.key] ?? null;
    case "setting_set": settings[a.key] = a.value; return null;
    case "backup_list": return [];
    case "app_info": return { version: "0.1.0-mock", data_dir: "~/Library/Application Support/ua.family.medarchive" };
    case "print_page": window.print(); return null;
    default:
      if (cmd.startsWith("plugin:notification")) return false;
      if (cmd.startsWith("plugin:dialog")) return null;
      console.warn("mock: unknown command", cmd, a);
      return null;
  }
});
