import { useEffect, useState } from "react";
import { api, errText, type DocMeta, type Rec } from "../api";
import { useData } from "../data";
import { KIND_LABEL, recordTitle } from "../schema";
import { Empty, Section } from "../components/ui";
import { fmtDate } from "../util";

/** Кошик: нічого не зникає непомітно. Остаточне видалення — з подвійним підтвердженням. */
export function TrashPage() {
  const d = useData();
  const [recs, setRecs] = useState<Rec[]>([]);
  const [docs, setDocs] = useState<DocMeta[]>([]);
  const load = () => api.trashList().then((t) => { setRecs(t.records); setDocs(t.documents); }).catch((e) => d.toast(errText(e), true));
  useEffect(() => { load(); }, []);
  const profileName = (id: string | null) => (id ? d.profiles.find((p) => p.id === id)?.data.name ?? "профіль у кошику" : "спільне");

  const restore = async (f: () => Promise<void>) => {
    try { await f(); await d.reload(); await load(); d.toast("Відновлено."); } catch (e) { d.toast(errText(e), true); }
  };
  const purge = async (title: string, f: () => Promise<void>, extra = "") => {
    if (!(await d.confirm(`Видалити НАЗАВЖДИ «${title}»?${extra}\nЦю дію неможливо скасувати.`, true))) return;
    if (!(await d.confirm(`Точно? «${title}» буде знищено разом з історією змін.`, true))) return;
    try { await f(); await d.reload(); await load(); d.toast("Видалено назавжди."); } catch (e) { d.toast(errText(e), true); }
  };

  return (
    <div>
      <div className="page-head"><h2>Кошик</h2></div>
      <Section title="Записи">
        {!recs.length && <Empty>Кошик порожній.</Empty>}
        <table className="values">
          <tbody>
            {recs.map((r) => (
              <tr key={r.id}>
                <td><b>{KIND_LABEL[r.kind]}</b>: {recordTitle(r.kind, r.data)}</td>
                <td className="muted">{r.kind === "profile" ? "" : profileName(r.profile_id)}</td>
                <td className="muted">видалено {fmtDate(r.deleted_at)}</td>
                <td>
                  <button className="link" onClick={() => restore(() => api.restore(r.id))}>Відновити</button>{" "}
                  <button className="link danger" onClick={() => purge(recordTitle(r.kind, r.data), () => api.purge(r.id), r.kind === "profile" ? "\nРазом із профілем буде видалено ВСІ записи й документи цієї людини." : "")}>Видалити назавжди</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      <Section title="Документи">
        {!docs.length && <Empty>Немає.</Empty>}
        <table className="values">
          <tbody>
            {docs.map((m) => (
              <tr key={m.id}>
                <td>📄 {m.file_name}</td>
                <td className="muted">{profileName(m.profile_id)}</td>
                <td className="muted">видалено {fmtDate(m.deleted_at)}</td>
                <td>
                  <button className="link" onClick={() => restore(() => api.docRestore(m.id))}>Відновити</button>{" "}
                  <button className="link danger" onClick={() => purge(m.file_name, () => api.docPurge(m.id))}>Видалити назавжди</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
    </div>
  );
}
