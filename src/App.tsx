import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, errText, type DocMeta, type Rec, type Status } from "./api";
import { Ctx, type DataCtx, type EditorRequest } from "./data";
import { ConfirmModal, DocViewer, HistoryModal, RecordEditor } from "./components/ui";
import { LockScreen } from "./pages/Lock";
import { Dashboard } from "./pages/Dashboard";
import { ProfilePage } from "./pages/Profile";
import { DiseaseCard, Diseases } from "./pages/Diseases";
import { LabReportEditor, Labs } from "./pages/Labs";
import { Conclusions, Diary, Meds } from "./pages/Lists";
import { Calendar, useNotifications } from "./pages/Calendar";
import { Documents } from "./pages/Documents";
import { ExportPage } from "./pages/Export";
import { TrashPage } from "./pages/Trash";
import { Settings, useAutoBackup } from "./pages/Settings";
import { age } from "./util";
import { recordTitle } from "./schema";

const NAV: [string, string][] = [
  ["dashboard", "Дашборд"],
  ["profile", "Профіль"],
  ["diseases", "Хвороби"],
  ["labs", "Аналізи"],
  ["conclusions", "Висновки лікарів"],
  ["diary", "Щоденник"],
  ["meds", "Аптечка"],
  ["calendar", "Календар"],
  ["documents", "Документи"],
  ["export", "Експорт і друк"],
];

export default function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const refreshStatus = useCallback(() => api.status().then(setStatus).catch(() => {}), []);
  useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  if (!status) return <div className="center muted">Завантаження…</div>;
  if (!status.unlocked) return <LockScreen status={status} onDone={refreshStatus} />;
  return <Main status={status} onLocked={refreshStatus} />;
}

function Main({ status, onLocked }: { status: Status; onLocked: () => void }) {
  const [profiles, setProfiles] = useState<Rec[]>([]);
  const [profileId, setProfileIdState] = useState<string | null>(null);
  const [records, setRecords] = useState<Rec[]>([]);
  const [docs, setDocs] = useState<DocMeta[]>([]);
  const [page, setPage] = useState<{ name: string; arg?: string }>({ name: "dashboard" });
  const [editor, setEditor] = useState<EditorRequest | null>(null);
  const [historyRec, setHistoryRec] = useState<Rec | null>(null);
  const [docId, setDocId] = useState<string | null>(null);
  const [confirmReq, setConfirmReq] = useState<{ text: string; danger?: boolean; resolve: (b: boolean) => void } | null>(null);
  const [toastMsg, setToastMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const toastTimer = useRef<number>(0);

  const lockNow = useCallback(async () => {
    await api.lock().catch(() => {});
    onLocked();
  }, [onLocked]);

  const handleErr = useCallback(
    (e: unknown) => {
      if (String(e) === "LOCKED") onLocked();
      else throw e;
    },
    [onLocked],
  );

  const reload = useCallback(async () => {
    try {
      const all = await api.recordsAll(profileId);
      const profs = all.filter((r) => r.kind === "profile");
      setProfiles(profs);
      setRecords(all);
      setDocs(await api.docList(profileId));
      if ((!profileId || !profs.some((p) => p.id === profileId)) && profs.length) {
        const saved = await api.settingGet("last_profile");
        setProfileIdState(profs.find((p) => p.id === saved)?.id ?? profs[0].id);
      }
    } catch (e) {
      handleErr(e);
    }
  }, [profileId, handleErr]);

  useEffect(() => {
    reload();
  }, [reload]);

  // Автоблокування після 5 хвилин бездіяльності (ядро теж перевіряє це саме).
  useEffect(() => {
    let last = Date.now();
    let lastPing = 0;
    const activity = () => {
      last = Date.now();
      if (last - lastPing > 60000) {
        lastPing = last;
        api.touch().catch((e) => String(e) === "LOCKED" && onLocked());
      }
    };
    const evs = ["mousemove", "keydown", "mousedown", "wheel"];
    evs.forEach((e) => window.addEventListener(e, activity, { passive: true }));
    const t = window.setInterval(() => {
      if (Date.now() - last > status.autolock_secs * 1000) lockNow();
    }, 10000);
    return () => {
      evs.forEach((e) => window.removeEventListener(e, activity));
      clearInterval(t);
    };
  }, [status.autolock_secs, lockNow, onLocked]);

  const toast = useCallback((text: string, error?: boolean) => {
    setToastMsg({ text, error });
    clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg(null), error ? 7000 : 3500);
  }, []);

  const confirm = useCallback(
    (text: string, danger?: boolean) => new Promise<boolean>((resolve) => setConfirmReq({ text, danger, resolve })),
    [],
  );

  const ctx: DataCtx = useMemo(() => {
    const byIdMap = new Map(records.map((r) => [r.id, r]));
    const profile = profiles.find((p) => p.id === profileId) ?? null;
    return {
      profiles,
      profileId,
      profile,
      setProfileId: (id) => {
        setProfileIdState(id);
        api.settingSet("last_profile", id).catch(() => {});
      },
      records,
      docs,
      byKind: (k) => records.filter((r) => r.kind === k && (r.kind === "profile" || r.kind === "indicator" || r.kind === "doctor" || r.profile_id === profileId)),
      byId: (id) => byIdMap.get(id),
      reload,
      edit: setEditor,
      history: setHistoryRec,
      openDoc: setDocId,
      confirm,
      toast,
      go: (name, arg) => setPage({ name, arg }),
      trash: async (rec) => {
        const ok = await confirm(
          `Перемістити в кошик: «${recordTitle(rec.kind, rec.data)}»?\nЗапис можна буде відновити з кошика.` +
            (rec.kind === "profile" ? "\nУсі записи цієї людини буде приховано разом із профілем." : ""),
        );
        if (!ok) return;
        try {
          await api.trash(rec.id);
          await reload();
          toast("Переміщено в кошик.");
        } catch (e) {
          toast(errText(e), true);
        }
      },
    };
  }, [profiles, profileId, records, docs, reload, confirm, toast]);

  useNotifications(ctx);
  useAutoBackup((msg) => toast(msg));

  const noProfile = !ctx.profile;
  let content;
  if (page.name === "trash") content = <TrashPage />;
  else if (page.name === "settings") content = <Settings status={status} onLocked={onLocked} />;
  else if (noProfile)
    content = (
      <div className="center-box">
        <h2>Ласкаво просимо!</h2>
        <p>Створіть профіль для кожного члена сім'ї (3–5 людей). Профіль — одна людина: дорослий або дитина.</p>
        <button className="primary" onClick={() => setEditor({ kind: "profile" })}>+ Створити профіль</button>
      </div>
    );
  else
    switch (page.name) {
      case "profile": content = <ProfilePage />; break;
      case "diseases": content = <Diseases />; break;
      case "disease": content = <DiseaseCard id={page.arg!} />; break;
      case "labs": content = <Labs initial={page.arg} />; break;
      case "conclusions": content = <Conclusions />; break;
      case "diary": content = <Diary />; break;
      case "meds": content = <Meds />; break;
      case "calendar": content = <Calendar />; break;
      case "documents": content = <Documents />; break;
      case "export": content = <ExportPage />; break;
      default: content = <Dashboard />;
    }

  return (
    <Ctx.Provider value={ctx}>
      <div className="layout">
        <aside className="sidebar no-print">
          <div className="profiles">
            {profiles.map((p) => (
              <button
                key={p.id}
                className={"profile-btn" + (p.id === profileId ? " on" : "")}
                onClick={() => ctx.setProfileId(p.id)}
              >
                <span className="avatar">{String(p.data.name ?? "?").slice(0, 1)}</span>
                <span>
                  {p.data.name}
                  <small>{age(p.data.birth_date)}</small>
                </span>
              </button>
            ))}
            <button className="link small" onClick={() => setEditor({ kind: "profile" })}>+ Профіль</button>
          </div>
          <nav>
            {NAV.map(([k, l]) => (
              <button key={k} className={page.name === k || (k === "diseases" && page.name === "disease") ? "on" : ""} onClick={() => setPage({ name: k })} disabled={noProfile}>
                {l}
              </button>
            ))}
          </nav>
          <div className="nav-bottom">
            <button className={page.name === "trash" ? "on" : ""} onClick={() => setPage({ name: "trash" })}>Кошик</button>
            <button className={page.name === "settings" ? "on" : ""} onClick={() => setPage({ name: "settings" })}>Безпека і бекапи</button>
            <button onClick={lockNow}>🔒 Заблокувати</button>
          </div>
        </aside>
        <main className="content">{content}</main>
      </div>
      {editor && editor.kind === "lab_report" && <LabReportEditor rec={editor.rec} defaults={editor.defaults} onClose={() => setEditor(null)} />}
      {editor && editor.kind !== "lab_report" && <RecordEditor kind={editor.kind} rec={editor.rec} defaults={editor.defaults} onClose={() => setEditor(null)} />}
      {historyRec && <HistoryModal rec={historyRec} onClose={() => setHistoryRec(null)} />}
      {docId && <DocViewer id={docId} onClose={() => setDocId(null)} />}
      {confirmReq && (
        <ConfirmModal
          text={confirmReq.text}
          danger={confirmReq.danger}
          onAnswer={(ok) => {
            confirmReq.resolve(ok);
            setConfirmReq(null);
          }}
        />
      )}
      {toastMsg && <div className={"toast no-print" + (toastMsg.error ? " error" : "")}>{toastMsg.text}</div>}
    </Ctx.Provider>
  );
}
