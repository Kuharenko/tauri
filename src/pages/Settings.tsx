import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { api, errText, type Status, type VerifyReport } from "../api";
import { useData } from "../data";
import { Modal, Section } from "../components/ui";
import { fmtDate } from "../util";

const DIRS_KEY = "backup_dirs";

async function loadDirs(): Promise<string[]> {
  return JSON.parse((await api.settingGet(DIRS_KEY)) ?? "[]");
}

/** Дата останнього бекапу в папці з назви «MedArchive-YYYY-MM-DD_HH-MM-SS». */
function stampOf(path: string): number | null {
  const m = /MedArchive-(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/.exec(path);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : null;
}

/**
 * Автоматичний бекап, коли підключено флешку / NAS із вибраною папкою:
 * раз на 2 хвилини перевіряємо, чи папка доступна і чи був там бекап за останню добу.
 * Це налаштований адміністратором розклад (принцип 7).
 */
export function useAutoBackup(onDone: (msg: string) => void) {
  useEffect(() => {
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        if ((await api.settingGet("auto_backup")) !== "1") return;
        for (const dir of await loadDirs()) {
          let list: string[];
          try {
            list = await api.backupList(dir);
          } catch {
            continue;
          }
          const last = list.length ? stampOf(list[0]) : null;
          if (last == null || Date.now() - last > 24 * 3600 * 1000) {
            await api.backupCreate(dir).then(() => onDone(`Автоматичний бекап створено: ${dir}`)).catch(() => {});
          }
        }
      } finally {
        busy = false;
      }
    };
    const t = window.setInterval(tick, 120000);
    tick();
    return () => clearInterval(t);
  }, []);
}

export function Settings({ status, onLocked }: { status: Status; onLocked: () => void }) {
  const d = useData();
  const [dirs, setDirs] = useState<string[]>([]);
  const [backups, setBackups] = useState<Record<string, string[]>>({});
  const [auto, setAuto] = useState(false);
  const [lastBackup, setLastBackup] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [verify, setVerify] = useState<{ path: string; restore: boolean } | null>(null);
  const [info, setInfo] = useState<{ version: string; data_dir: string } | null>(null);

  const refresh = async () => {
    const ds = await loadDirs();
    setDirs(ds);
    const b: Record<string, string[]> = {};
    for (const dir of ds) b[dir] = await api.backupList(dir).catch(() => []);
    setBackups(b);
    setAuto((await api.settingGet("auto_backup")) === "1");
    setLastBackup(await api.settingGet("last_backup_at"));
  };
  useEffect(() => {
    refresh().catch(() => {});
    api.appInfo().then(setInfo).catch(() => {});
  }, []);

  const addDir = async () => {
    const p = await openDialog({ directory: true, title: "Папка для бекапів (флешка або NAS)" });
    if (typeof p !== "string" || dirs.includes(p)) return;
    await api.settingSet(DIRS_KEY, JSON.stringify([...dirs, p]));
    refresh();
  };
  const removeDir = async (p: string) => {
    if (!(await d.confirm(`Прибрати папку зі списку?\n${p}\nСамі бекапи в ній не видаляються.`))) return;
    await api.settingSet(DIRS_KEY, JSON.stringify(dirs.filter((x) => x !== p)));
    refresh();
  };
  const backupNow = async (targets: string[]) => {
    setBusy(true);
    try {
      for (const t of targets) {
        const r = await api.backupCreate(t);
        d.toast(`Бекап створено: ${r.path.split("/").pop()} (${r.files} файлів)${r.removed_old.length ? `, старих копій прибрано: ${r.removed_old.length}` : ""}`);
      }
    } catch (e) {
      d.toast(errText(e) + " Якщо папка на флешці — перевірте, що її підключено, або виберіть папку знову.", true);
    } finally {
      setBusy(false);
      refresh();
    }
  };

  return (
    <div>
      <div className="page-head"><h2>Безпека і бекапи</h2></div>

      <Section
        title="Бекапи"
        actions={
          <>
            <button onClick={addDir}>+ Папка (флешка / NAS)</button>
            <button className="primary" disabled={!dirs.length || busy} onClick={() => backupNow(dirs)}>{busy ? "Копіювання…" : "Зробити бекап зараз"}</button>
          </>
        }
      >
        <p className="muted small">
          Регламент: три копії — на Mac, на NAS і на флешці (флешка — поза домом або в сейфі). Зберігаються останні 10 копій у кожній папці.
          Бекап зашифрований тим самим ключем; для відновлення потрібен пароль, чинний на момент бекапу, або ключ відновлення.
          Раз на квартал перевіряйте, що бекап відновлюється.
        </p>
        <p>Останній бекап: <b>{lastBackup ? fmtDate(lastBackup) : "ще не було"}</b></p>
        <label className="check">
          <input
            type="checkbox"
            checked={auto}
            onChange={async (e) => {
              await api.settingSet("auto_backup", e.target.checked ? "1" : "0");
              setAuto(e.target.checked);
            }}
          />
          Автоматично робити бекап, коли папка доступна (раз на добу, поки програма відкрита)
        </label>
        {dirs.map((dir) => (
          <div key={dir} className="item">
            <div className="item-head">
              <b className="path">{dir}</b>
              <span className="row gap">
                <button className="link" onClick={() => backupNow([dir])} disabled={busy}>Бекап сюди</button>
                <button className="link danger" onClick={() => removeDir(dir)}>Прибрати</button>
              </span>
            </div>
            {!(backups[dir] ?? []).length && <span className="muted small">Бекапів немає або папка зараз недоступна.</span>}
            {(backups[dir] ?? []).map((b) => (
              <div key={b} className="row between small">
                <span>{b.split("/").pop()}</span>
                <span className="row gap">
                  <button className="link" onClick={() => setVerify({ path: b, restore: false })}>Перевірити бекап</button>
                  <button className="link danger" onClick={() => setVerify({ path: b, restore: true })}>Відновити…</button>
                </span>
              </div>
            ))}
          </div>
        ))}
        <button className="link" onClick={async () => {
          const p = await openDialog({ directory: true, title: "Виберіть папку бекапу MedArchive-…" });
          if (typeof p === "string") setVerify({ path: p, restore: false });
        }}>Перевірити бекап з іншого місця…</button>
      </Section>

      <div className="grid2">
        <ChangePassword />
        <Section title="Вхід і блокування">
          <p>Автоблокування після {Math.round(status.autolock_secs / 60)} хв бездіяльності. Після 5 невдалих спроб входу — затримка.</p>
          <TouchIdToggle status={status} />
          <p className="muted small mt">
            Також увімкніть FileVault (Системні параметри → Конфіденційність і безпека), щоб весь диск був зашифрований на випадок крадіжки Mac.
          </p>
        </Section>
      </div>

      <Section title="Про програму">
        <p className="small">
          Версія {info?.version}. Мережевого модуля немає; у підписаній збірці програма працює в пісочниці macOS без дозволу на мережу.
          Підказки — лише порівняння значення з діапазоном з бланку, без діагнозів і порад.
        </p>
        <p className="small muted path">Дані: {info?.data_dir}</p>
      </Section>

      {verify && <VerifyModal path={verify.path} restore={verify.restore} onClose={() => setVerify(null)} onRestored={onLocked} />}
    </div>
  );
}

function ChangePassword() {
  const d = useData();
  const [old, setOld] = useState("");
  const [n1, setN1] = useState("");
  const [n2, setN2] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (n1 !== n2) return d.toast("Нові паролі не збігаються.", true);
    setBusy(true);
    try {
      await api.changePassword(old, n1);
      setOld(""); setN1(""); setN2("");
      d.toast("Пароль змінено. Старі бекапи відкриваються старим паролем або ключем відновлення.");
    } catch (e) {
      d.toast(errText(e), true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Зміна пароля">
      <div className="stack">
        <input type="password" placeholder="Поточний пароль" value={old} onChange={(e) => setOld(e.target.value)} />
        <input type="password" placeholder="Новий пароль (щонайменше 10 символів)" value={n1} onChange={(e) => setN1(e.target.value)} />
        <input type="password" placeholder="Повторіть новий пароль" value={n2} onChange={(e) => setN2(e.target.value)} />
        <button className="primary" disabled={busy || !old || n1.length < 10} onClick={submit}>Змінити пароль</button>
      </div>
      <p className="muted small">Ключ відновлення лишається тим самим. Дані не перешифровуються.</p>
    </Section>
  );
}

function TouchIdToggle({ status }: { status: Status }) {
  const d = useData();
  const [enabled, setEnabled] = useState(status.touch_id_enabled);
  const [pw, setPw] = useState("");
  const [asking, setAsking] = useState(false);
  if (!status.touch_id_available) return <p className="muted">Touch ID недоступний на цьому комп'ютері.</p>;
  const apply = async () => {
    try {
      await api.setTouchId(!enabled, pw);
      setEnabled(!enabled);
      setAsking(false);
      setPw("");
      d.toast(!enabled ? "Вхід через Touch ID увімкнено." : "Touch ID вимкнено, ключ видалено з Keychain.");
    } catch (e) {
      d.toast(errText(e), true);
    }
  };
  return (
    <div>
      <p>Touch ID: <b>{enabled ? "увімкнено" : "вимкнено"}</b> <button className="link" onClick={() => setAsking(true)}>{enabled ? "Вимкнути" : "Увімкнути"}</button></p>
      {asking && (
        <div className="row gap">
          <input type="password" placeholder="Пароль адміністратора" value={pw} onChange={(e) => setPw(e.target.value)} />
          <button className="primary" disabled={!pw} onClick={apply}>Підтвердити</button>
        </div>
      )}
    </div>
  );
}

function VerifyModal({ path, restore, onClose, onRestored }: { path: string; restore: boolean; onClose: () => void; onRestored: () => void }) {
  const d = useData();
  const [secret, setSecret] = useState("");
  const [useRk, setUseRk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rep, setRep] = useState<VerifyReport | null>(null);
  const [err, setErr] = useState("");
  const run = async () => {
    setErr("");
    setBusy(true);
    try {
      if (restore) {
        const ok = await d.confirm(
          "Відновити архів із цього бекапу?\nПоточні дані спершу буде автоматично збережено в службову папку auto-backups, після чого програма заблокується.",
          true,
        );
        if (!ok) return;
        await api.backupRestore(path, useRk ? undefined : secret, useRk ? secret : undefined);
        onRestored();
        return;
      }
      setRep(await api.backupVerify(path, useRk ? undefined : secret, useRk ? secret : undefined));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={restore ? "Відновлення з бекапу" : "Перевірка бекапу"} onClose={onClose}>
      <p className="path small">{path}</p>
      <label className="check"><input type="checkbox" checked={useRk} onChange={(e) => setUseRk(e.target.checked)} /> Використати ключ відновлення</label>
      <div className="row gap">
        <input type="password" placeholder={useRk ? "Ключ відновлення" : "Пароль, чинний на момент бекапу"} value={secret} onChange={(e) => setSecret(e.target.value)} />
        <button className={restore ? "danger-btn" : "primary"} disabled={!secret || busy} onClick={run}>{busy ? "Перевірка…" : restore ? "Перевірити і відновити" : "Перевірити"}</button>
      </div>
      {err && <p className="error">{err}</p>}
      {rep && (
        <div className={"banner " + (rep.ok ? "ok" : "warn")}>
          {rep.ok ? "✓ Бекап цілий і відкривається." : "✗ Знайдено проблеми."} Створено {fmtDate(rep.created_at)}; записів: {rep.records}; документів: {rep.documents}.
          {rep.problems.map((p, i) => <div key={i}>• {p}</div>)}
        </div>
      )}
    </Modal>
  );
}
