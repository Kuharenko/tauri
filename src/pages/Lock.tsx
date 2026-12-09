import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { api, errText, type Status } from "../api";

type Mode = "unlock" | "recover" | "restore";

export function LockScreen({ status, onDone }: { status: Status; onDone: () => void }) {
  if (!status.initialized) return <Setup onDone={onDone} />;
  return <Unlock status={status} onDone={onDone} />;
}

function Setup({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [rk, setRk] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [restore, setRestore] = useState(false);

  if (restore) return <RestoreForm onBack={() => setRestore(false)} onDone={onDone} />;

  if (rk)
    return (
      <div className="lock">
        <div className="lock-box wide">
          <h2>Ключ відновлення</h2>
          <p>
            Це єдиний спосіб відкрити архів, якщо пароль забуто. Запишіть або роздрукуйте його <b>у двох копіях</b>.
            Одну можна віддати довіреній особі. Не зберігайте ключ на цьому Mac.
          </p>
          <div className="recovery-key">{rk}</div>
          <p className="warn">
            Якщо втрачено і пароль, і ключ відновлення, дані не відновить ніхто — навіть розробник. Це ціна справжнього шифрування.
          </p>
          <div className="row gap">
            <button onClick={() => api.print().catch(() => window.print())}>Надрукувати</button>
          </div>
          <label className="check">
            <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} /> Я записав(-ла) ключ у двох копіях
          </label>
          <button className="primary" disabled={!saved} onClick={() => { setRk(null); onDone(); }}>Продовжити</button>
        </div>
      </div>
    );

  const submit = async () => {
    setErr("");
    if (pw.length < 10) return setErr("Пароль має містити щонайменше 10 символів.");
    if (pw !== pw2) return setErr("Паролі не збігаються.");
    setBusy(true);
    try {
      setRk(await api.setup(pw));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="lock">
      <div className="lock-box">
        <h2>Сімейний медичний архів</h2>
        <p className="muted">
          Усі дані зберігаються лише на цьому Mac у зашифрованому вигляді (AES-256). Програма не підключається до інтернету.
        </p>
        <h3>Пароль адміністратора</h3>
        <input type="password" placeholder="Щонайменше 10 символів" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
        <input type="password" placeholder="Повторіть пароль" value={pw2} onChange={(e) => setPw2(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submit()} />
        {err && <p className="error">{err}</p>}
        <button className="primary" disabled={busy} onClick={submit}>{busy ? "Створення ключів…" : "Створити архів"}</button>
        <button className="link" onClick={() => setRestore(true)}>Відновити архів із бекапу</button>
      </div>
    </div>
  );
}

function Unlock({ status, onDone }: { status: Status; onDone: () => void }) {
  const [mode, setMode] = useState<Mode>("unlock");
  const [pw, setPw] = useState("");
  const [rk, setRk] = useState("");
  const [npw, setNpw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(status.wait_secs);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const run = async (f: () => Promise<void>) => {
    setErr("");
    setBusy(true);
    try {
      await f();
      onDone();
    } catch (e) {
      const s = String(e);
      if (s.startsWith("WAIT:")) setWait(Number(s.slice(5)));
      setErr(errText(e));
      const st = await api.status().catch(() => null);
      if (st?.wait_secs) setWait(st.wait_secs);
    } finally {
      setBusy(false);
    }
  };

  if (mode === "restore") return <RestoreForm onBack={() => setMode("unlock")} onDone={onDone} />;

  return (
    <div className="lock">
      <div className="lock-box">
        <div className="lock-icon">🔒</div>
        <h2>Архів заблоковано</h2>
        {mode === "unlock" ? (
          <>
            <input
              type="password"
              placeholder="Пароль адміністратора"
              value={pw}
              autoFocus
              onChange={(e) => setPw(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && wait <= 0 && run(() => api.unlock(pw))}
            />
            <button className="primary" disabled={busy || wait > 0 || !pw} onClick={() => run(() => api.unlock(pw))}>
              {busy ? "Перевірка…" : "Увійти"}
            </button>
            {status.touch_id_enabled && status.touch_id_available && (
              <button disabled={busy || wait > 0} onClick={() => run(() => api.unlockTouchId())}>Увійти з Touch ID</button>
            )}
            <button className="link" onClick={() => setMode("recover")}>Забули пароль?</button>
          </>
        ) : (
          <>
            <p className="muted">Введіть паперовий ключ відновлення і задайте новий пароль.</p>
            <input placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" value={rk} onChange={(e) => setRk(e.target.value)} autoFocus />
            <input type="password" placeholder="Новий пароль (щонайменше 10 символів)" value={npw} onChange={(e) => setNpw(e.target.value)} />
            <button className="primary" disabled={busy || wait > 0 || !rk || npw.length < 10} onClick={() => run(() => api.recover(rk, npw))}>
              Відновити доступ
            </button>
            <button className="link" onClick={() => setMode("unlock")}>Назад</button>
            <button className="link" onClick={() => setMode("restore")}>Відновити з бекапу</button>
          </>
        )}
        {wait > 0 && <p className="warn">Забагато невдалих спроб. Наступна спроба через {wait} с.</p>}
        {err && <p className="error">{err}</p>}
      </div>
    </div>
  );
}

/** Відновлення з бекапу (наприклад, на новому Mac або після збою). */
export function RestoreForm({ onBack, onDone }: { onBack: () => void; onDone: () => void }) {
  const [path, setPath] = useState("");
  const [pw, setPw] = useState("");
  const [useRk, setUseRk] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const pick = async () => {
    const p = await openDialog({ directory: true, title: "Виберіть папку бекапу MedArchive-…" });
    if (typeof p === "string") setPath(p);
  };
  const go = async () => {
    setErr("");
    setBusy(true);
    try {
      await api.backupRestore(path, useRk ? undefined : pw, useRk ? pw : undefined);
      onDone();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="lock">
      <div className="lock-box">
        <h2>Відновлення з бекапу</h2>
        <p className="muted">Виберіть папку «MedArchive-дата». Поточні дані (якщо є) спершу буде автоматично збережено.</p>
        <button onClick={pick}>{path ? path.split("/").pop() : "Вибрати папку бекапу…"}</button>
        <label className="check">
          <input type="checkbox" checked={useRk} onChange={(e) => setUseRk(e.target.checked)} /> У мене лише ключ відновлення
        </label>
        <input
          type="password"
          placeholder={useRk ? "Ключ відновлення" : "Пароль, чинний на момент бекапу"}
          value={pw}
          onChange={(e) => setPw(e.target.value)}
        />
        {err && <p className="error">{err}</p>}
        <button className="primary" disabled={!path || !pw || busy} onClick={go}>{busy ? "Перевірка і відновлення…" : "Перевірити і відновити"}</button>
        <button className="link" onClick={onBack}>Назад</button>
      </div>
    </div>
  );
}
