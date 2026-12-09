import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { api, errText } from "../api";
import { useData } from "../data";
import { Empty } from "../components/ui";
import { fmtDate, fmtSize } from "../util";

/** Усі оригінали (PDF, фото) профілю. Зберігаються зашифровано, не змінюються. */
export function Documents() {
  const d = useData();
  const usedBy = (id: string) =>
    d.records.filter((r) => Array.isArray(r.data.document_ids) && r.data.document_ids.includes(id));
  const add = async () => {
    const sel = await openDialog({ multiple: true, filters: [{ name: "PDF і фото", extensions: ["pdf", "jpg", "jpeg", "png", "heic", "tif", "tiff", "webp"] }] });
    if (!sel) return;
    try {
      for (const p of Array.isArray(sel) ? sel : [sel]) await api.docImport(d.profileId, p);
      await d.reload();
      d.toast("Документи зашифровано і додано до архіву.");
    } catch (e) {
      d.toast(errText(e), true);
    }
  };
  const trash = async (id: string, name: string) => {
    if (!(await d.confirm(`Перемістити документ «${name}» у кошик?`))) return;
    await api.docTrash(id).catch((e) => d.toast(errText(e), true));
    await d.reload();
  };
  return (
    <div>
      <div className="page-head">
        <h2>Документи</h2>
        <button className="primary" onClick={add}>+ Додати файли</button>
      </div>
      <div className="card">
        {!d.docs.length && <Empty>Оригінали бланків і висновків. Файли шифруються (AES-256) і відкриваються лише всередині програми.</Empty>}
        <table className="values">
          <tbody>
            {d.docs.map((m) => {
              const used = usedBy(m.id);
              return (
                <tr key={m.id}>
                  <td><button className="link" onClick={() => d.openDoc(m.id)}>📄 {m.file_name}</button></td>
                  <td className="muted">{fmtSize(m.size)}</td>
                  <td className="muted">додано {fmtDate(m.added_at)}</td>
                  <td className="muted small">{used.length ? `прив'язано: ${used.length}` : "не прив'язано"}</td>
                  <td><button className="link danger" onClick={() => trash(m.id, m.file_name)}>У кошик</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
