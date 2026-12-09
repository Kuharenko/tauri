//! Зашифрована база (SQLCipher) і операції із записами.
//!
//! Усі сутності (профіль, хвороба, аналіз, ліки, …) зберігаються як JSON у
//! таблиці `records`. Це дає однакові для всіх модулів:
//!   * історію версій (кожна зміна кладе попередній стан у `record_versions`);
//!   * кошик (`deleted_at`), відновлення і остаточне видалення лише вручну.
//! Програма ніколи не змінює значення, які ввів юзер: `data` зберігається як є.

use crate::crypto::{self, Key32};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::Path;

/// Міграції структури бази. Індекс + 1 = номер версії (PRAGMA user_version).
/// Нові міграції лише ДОДАЮТЬСЯ в кінець; старі ніколи не змінюються.
pub const MIGRATIONS: &[&str] = &[
    // v1
    r#"
    CREATE TABLE records (
        id          TEXT PRIMARY KEY,
        kind        TEXT NOT NULL,
        profile_id  TEXT,
        data        TEXT NOT NULL,
        version     INTEGER NOT NULL DEFAULT 1,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL,
        deleted_at  TEXT
    );
    CREATE INDEX idx_records_profile ON records(profile_id, kind);
    CREATE TABLE record_versions (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        record_id  TEXT NOT NULL,
        version    INTEGER NOT NULL,
        data       TEXT NOT NULL,
        action     TEXT NOT NULL,
        saved_at   TEXT NOT NULL
    );
    CREATE INDEX idx_versions_record ON record_versions(record_id);
    CREATE TABLE documents (
        id          TEXT PRIMARY KEY,
        profile_id  TEXT,
        file_name   TEXT NOT NULL,
        mime        TEXT NOT NULL,
        size        INTEGER NOT NULL,
        sha256      TEXT NOT NULL,
        added_at    TEXT NOT NULL,
        deleted_at  TEXT
    );
    CREATE TABLE settings (
        key    TEXT PRIMARY KEY,
        value  TEXT NOT NULL
    );
    "#,
];

pub fn now() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

fn db_key_pragma(conn: &Connection, db_key: &[u8; 32]) -> Result<(), String> {
    // Сирий 256-бітний ключ (x'..'): SQLCipher не застосовує власний PBKDF2,
    // бо ключ уже виведено через Argon2id + HKDF.
    let hexkey = zeroize::Zeroizing::new(hex::encode(db_key));
    conn.execute_batch(&format!("PRAGMA key = \"x'{}'\";", hexkey.as_str()))
        .map_err(|e| e.to_string())?;
    // Перевірка ключа: з невірним ключем читання схеми падає.
    conn.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get::<_, i64>(0))
        .map_err(|_| "DB_KEY_MISMATCH".to_string())?;
    Ok(())
}

pub fn open(path: &Path, master: &[u8; 32]) -> Result<Connection, String> {
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    db_key_pragma(&conn, &crypto::subkey(master, "db"))?;
    conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA journal_mode = DELETE; PRAGMA secure_delete = ON;")
        .map_err(|e| e.to_string())?;
    Ok(conn)
}

pub fn open_readonly(path: &Path, master: &[u8; 32]) -> Result<Connection, String> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| e.to_string())?;
    db_key_pragma(&conn, &crypto::subkey(master, "db"))?;
    Ok(conn)
}

pub fn schema_version(conn: &Connection) -> Result<i64, String> {
    conn.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(|e| e.to_string())
}

/// Застосовує міграції. `before_upgrade` викликається ПЕРЕД зміною структури
/// вже наявної бази (там робиться автоматичний бекап).
pub fn migrate(
    conn: &mut Connection,
    migrations: &[&str],
    before_upgrade: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    let current = schema_version(conn)? as usize;
    if current > migrations.len() {
        return Err("DB_FROM_NEWER_APP".into());
    }
    if current == migrations.len() {
        return Ok(());
    }
    if current > 0 {
        before_upgrade()?;
    }
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    for (i, sql) in migrations.iter().enumerate().skip(current) {
        tx.execute_batch(sql).map_err(|e| format!("migration {}: {}", i + 1, e))?;
    }
    tx.execute_batch(&format!("PRAGMA user_version = {}", migrations.len()))
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

// ---------------- Записи ----------------

#[derive(Serialize, Clone, Debug)]
pub struct Record {
    pub id: String,
    pub kind: String,
    pub profile_id: Option<String>,
    pub data: Value,
    pub version: i64,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

const REC_COLS: &str = "id, kind, profile_id, data, version, created_at, updated_at, deleted_at";

fn row_to_record(r: &rusqlite::Row) -> rusqlite::Result<Record> {
    let data: String = r.get(3)?;
    Ok(Record {
        id: r.get(0)?,
        kind: r.get(1)?,
        profile_id: r.get(2)?,
        data: serde_json::from_str(&data).unwrap_or(Value::Null),
        version: r.get(4)?,
        created_at: r.get(5)?,
        updated_at: r.get(6)?,
        deleted_at: r.get(7)?,
    })
}

/// Усі активні записи профілю + спільні записи (профілі, довідник показників, лікарі).
pub fn list_for_profile(conn: &Connection, profile_id: Option<&str>) -> Result<Vec<Record>, String> {
    let sql = format!(
        "SELECT {REC_COLS} FROM records WHERE deleted_at IS NULL AND (profile_id IS NULL OR profile_id = ?1) ORDER BY created_at"
    );
    let mut st = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = st
        .query_map(params![profile_id.unwrap_or("")], row_to_record)
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

pub fn get(conn: &Connection, id: &str) -> Result<Option<Record>, String> {
    conn.query_row(&format!("SELECT {REC_COLS} FROM records WHERE id = ?1"), [id], row_to_record)
        .optional()
        .map_err(|e| e.to_string())
}

fn push_version(conn: &Connection, rec: &Record, action: &str) -> Result<(), String> {
    conn.execute(
        "INSERT INTO record_versions (record_id, version, data, action, saved_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![rec.id, rec.version, rec.data.to_string(), action, now()],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Створює або оновлює запис. Попередній стан завжди зберігається в історії.
pub fn save(
    conn: &mut Connection,
    id: Option<&str>,
    kind: &str,
    profile_id: Option<&str>,
    data: &Value,
) -> Result<Record, String> {
    if !data.is_object() {
        return Err("DATA_MUST_BE_OBJECT".into());
    }
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let ts = now();
    let id = match id.and_then(|i| get(&tx, i).transpose()) {
        Some(prev) => {
            let prev = prev?;
            if prev.deleted_at.is_some() {
                return Err("RECORD_IN_TRASH".into());
            }
            if prev.data == *data {
                return Ok(prev); // нічого не змінилося — нова версія не потрібна
            }
            push_version(&tx, &prev, "update")?;
            tx.execute(
                "UPDATE records SET data = ?1, version = version + 1, updated_at = ?2 WHERE id = ?3",
                params![data.to_string(), ts, prev.id],
            )
            .map_err(|e| e.to_string())?;
            prev.id
        }
        None => {
            let new_id = uuid::Uuid::new_v4().to_string();
            tx.execute(
                "INSERT INTO records (id, kind, profile_id, data, version, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 1, ?5, ?5)",
                params![new_id, kind, profile_id, data.to_string(), ts],
            )
            .map_err(|e| e.to_string())?;
            new_id
        }
    };
    let rec = get(&tx, &id)?.ok_or("NOT_FOUND")?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(rec)
}

pub fn trash(conn: &mut Connection, id: &str) -> Result<(), String> {
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let rec = get(&tx, id)?.ok_or("NOT_FOUND")?;
    push_version(&tx, &rec, "trash")?;
    tx.execute("UPDATE records SET deleted_at = ?1 WHERE id = ?2", params![now(), id])
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

pub fn restore(conn: &Connection, id: &str) -> Result<(), String> {
    conn.execute("UPDATE records SET deleted_at = NULL WHERE id = ?1", [id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Остаточне видалення — тільки з кошика і тільки після підтвердження в інтерфейсі.
/// Для профілю видаляються також усі його записи й документи.
pub fn purge(conn: &mut Connection, docs_dir: &Path, id: &str) -> Result<(), String> {
    let rec = get(conn, id)?.ok_or("NOT_FOUND")?;
    if rec.deleted_at.is_none() {
        return Err("NOT_IN_TRASH".into());
    }
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let mut doc_ids: Vec<String> = vec![];
    if rec.kind == "profile" {
        let mut st = tx.prepare("SELECT id FROM documents WHERE profile_id = ?1").map_err(|e| e.to_string())?;
        doc_ids = st
            .query_map([id], |r| r.get(0))
            .map_err(|e| e.to_string())?
            .collect::<Result<_, _>>()
            .map_err(|e| e.to_string())?;
        drop(st);
        tx.execute(
            "DELETE FROM record_versions WHERE record_id IN (SELECT id FROM records WHERE profile_id = ?1)",
            [id],
        )
        .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM records WHERE profile_id = ?1", [id]).map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM documents WHERE profile_id = ?1", [id]).map_err(|e| e.to_string())?;
    }
    tx.execute("DELETE FROM record_versions WHERE record_id = ?1", [id]).map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM records WHERE id = ?1", [id]).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    for d in doc_ids {
        let _ = fs::remove_file(docs_dir.join(format!("{d}.bin")));
    }
    Ok(())
}

#[derive(Serialize)]
pub struct Version {
    pub version: i64,
    pub data: Value,
    pub action: String,
    pub saved_at: String,
}

pub fn versions(conn: &Connection, id: &str) -> Result<Vec<Version>, String> {
    let mut st = conn
        .prepare("SELECT version, data, action, saved_at FROM record_versions WHERE record_id = ?1 ORDER BY id DESC")
        .map_err(|e| e.to_string())?;
    let rows = st
        .query_map([id], |r| {
            let d: String = r.get(1)?;
            Ok(Version {
                version: r.get(0)?,
                data: serde_json::from_str(&d).unwrap_or(Value::Null),
                action: r.get(2)?,
                saved_at: r.get(3)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

pub fn trashed(conn: &Connection) -> Result<Vec<Record>, String> {
    let mut st = conn
        .prepare(&format!("SELECT {REC_COLS} FROM records WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC"))
        .map_err(|e| e.to_string())?;
    let rows = st.query_map([], row_to_record).map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

// ---------------- Документи (оригінали PDF / фото) ----------------

#[derive(Serialize, Clone, Debug)]
pub struct DocMeta {
    pub id: String,
    pub profile_id: Option<String>,
    pub file_name: String,
    pub mime: String,
    pub size: i64,
    pub sha256: String,
    pub added_at: String,
    pub deleted_at: Option<String>,
}

const DOC_COLS: &str = "id, profile_id, file_name, mime, size, sha256, added_at, deleted_at";

fn row_to_doc(r: &rusqlite::Row) -> rusqlite::Result<DocMeta> {
    Ok(DocMeta {
        id: r.get(0)?,
        profile_id: r.get(1)?,
        file_name: r.get(2)?,
        mime: r.get(3)?,
        size: r.get(4)?,
        sha256: r.get(5)?,
        added_at: r.get(6)?,
        deleted_at: r.get(7)?,
    })
}

pub fn mime_for(name: &str) -> &'static str {
    let lower = name.to_lowercase();
    match lower.rsplit('.').next().unwrap_or("") {
        "pdf" => "application/pdf",
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "heic" => "image/heic",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "tif" | "tiff" => "image/tiff",
        _ => "application/octet-stream",
    }
}

pub const MAX_DOC_BYTES: u64 = 200 * 1024 * 1024;

/// Імпортує файл: оригінал шифрується байт-у-байт і більше не змінюється.
pub fn doc_import(
    conn: &Connection,
    docs_dir: &Path,
    doc_key: &Key32,
    profile_id: Option<&str>,
    src: &Path,
) -> Result<DocMeta, String> {
    let size = fs::metadata(src).map_err(|e| e.to_string())?.len();
    if size > MAX_DOC_BYTES {
        return Err("FILE_TOO_LARGE".into());
    }
    let bytes = zeroize::Zeroizing::new(fs::read(src).map_err(|e| e.to_string())?);
    let name = src.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "file".into());
    let id = uuid::Uuid::new_v4().to_string();
    let sha = crypto::sha256_hex(&bytes);
    fs::create_dir_all(docs_dir).map_err(|e| e.to_string())?;
    let enc = crypto::seal(doc_key, &bytes)?;
    fs::write(docs_dir.join(format!("{id}.bin")), enc).map_err(|e| e.to_string())?;
    conn.execute(
        &format!("INSERT INTO documents ({DOC_COLS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL)"),
        params![id, profile_id, name, mime_for(&name), bytes.len() as i64, sha, now()],
    )
    .map_err(|e| e.to_string())?;
    doc_get_meta(conn, &id)
}

pub fn doc_get_meta(conn: &Connection, id: &str) -> Result<DocMeta, String> {
    conn.query_row(&format!("SELECT {DOC_COLS} FROM documents WHERE id = ?1"), [id], row_to_doc)
        .map_err(|e| e.to_string())
}

pub fn doc_list(conn: &Connection, profile_id: Option<&str>, deleted: bool) -> Result<Vec<DocMeta>, String> {
    let sql = if deleted {
        format!("SELECT {DOC_COLS} FROM documents WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC")
    } else {
        format!("SELECT {DOC_COLS} FROM documents WHERE deleted_at IS NULL AND (profile_id IS NULL OR profile_id = ?1) ORDER BY added_at DESC")
    };
    let mut st = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = if deleted {
        st.query_map([], row_to_doc)
    } else {
        st.query_map([profile_id.unwrap_or("")], row_to_doc)
    }
    .map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

/// Розшифровує документ у пам'ять (без тимчасових файлів на диску).
pub fn doc_read(conn: &Connection, docs_dir: &Path, doc_key: &Key32, id: &str) -> Result<zeroize::Zeroizing<Vec<u8>>, String> {
    let meta = doc_get_meta(conn, id)?;
    let enc = fs::read(docs_dir.join(format!("{}.bin", meta.id))).map_err(|e| e.to_string())?;
    let plain = crypto::open(doc_key, &enc)?;
    if crypto::sha256_hex(&plain) != meta.sha256 {
        return Err("DOC_CHECKSUM_MISMATCH".into());
    }
    Ok(plain)
}

pub fn doc_set_deleted(conn: &Connection, id: &str, deleted: bool) -> Result<(), String> {
    let v: Option<String> = if deleted { Some(now()) } else { None };
    conn.execute("UPDATE documents SET deleted_at = ?1 WHERE id = ?2", params![v, id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn doc_purge(conn: &Connection, docs_dir: &Path, id: &str) -> Result<(), String> {
    let meta = doc_get_meta(conn, id)?;
    if meta.deleted_at.is_none() {
        return Err("NOT_IN_TRASH".into());
    }
    conn.execute("DELETE FROM documents WHERE id = ?1", [id]).map_err(|e| e.to_string())?;
    let _ = fs::remove_file(docs_dir.join(format!("{id}.bin")));
    Ok(())
}

// ---------------- Налаштування (всередині зашифрованої бази) ----------------

pub fn setting_get(conn: &Connection, key: &str) -> Result<Option<String>, String> {
    conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())
}

pub fn setting_set(conn: &Connection, key: &str, value: &str) -> Result<(), String> {
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn count_records(conn: &Connection) -> Result<i64, String> {
    conn.query_row("SELECT count(*) FROM records", [], |r| r.get(0)).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fresh(dir: &Path) -> (Connection, Key32) {
        let k = crypto::random_key();
        let mut c = open(&dir.join(crate::vault::DB_FILE), &k).unwrap();
        migrate(&mut c, MIGRATIONS, || Ok(())).unwrap();
        (c, k)
    }

    #[test]
    fn versions_and_trash() {
        let d = tempfile::tempdir().unwrap();
        let (mut c, _) = fresh(d.path());
        let r = save(&mut c, None, "diary", Some("p1"), &json!({"text": "болів живіт"})).unwrap();
        let r2 = save(&mut c, Some(&r.id), "diary", Some("p1"), &json!({"text": "болів живіт, 3/10"})).unwrap();
        assert_eq!(r2.version, 2);
        let v = versions(&c, &r.id).unwrap();
        assert_eq!(v.len(), 1);
        assert_eq!(v[0].data["text"], "болів живіт");
        // без змін — без нової версії
        save(&mut c, Some(&r.id), "diary", Some("p1"), &json!({"text": "болів живіт, 3/10"})).unwrap();
        assert_eq!(versions(&c, &r.id).unwrap().len(), 1);
        // остаточне видалення можливе лише з кошика
        assert!(purge(&mut c, d.path(), &r.id).is_err());
        trash(&mut c, &r.id).unwrap();
        assert!(list_for_profile(&c, Some("p1")).unwrap().is_empty());
        restore(&c, &r.id).unwrap();
        assert_eq!(list_for_profile(&c, Some("p1")).unwrap().len(), 1);
        trash(&mut c, &r.id).unwrap();
        purge(&mut c, d.path(), &r.id).unwrap();
        assert!(get(&c, &r.id).unwrap().is_none());
    }

    #[test]
    fn wrong_key_rejected() {
        let d = tempfile::tempdir().unwrap();
        let (c, _) = fresh(d.path());
        drop(c);
        let other = crypto::random_key();
        assert!(open(&d.path().join(crate::vault::DB_FILE), &other).is_err());
    }

    /// Обов'язковий сценарій із концепції: оновлення структури бази на копії даних.
    #[test]
    fn migration_upgrade_keeps_data_and_runs_backup_hook() {
        let d = tempfile::tempdir().unwrap();
        let (mut c, k) = fresh(d.path());
        let r = save(&mut c, None, "disease", Some("p1"), &json!({"name": "Гастрит"})).unwrap();
        drop(c);
        let mut c = open(&d.path().join(crate::vault::DB_FILE), &k).unwrap();
        let future: Vec<&str> = MIGRATIONS
            .iter()
            .copied()
            .chain(std::iter::once("ALTER TABLE records ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;"))
            .collect();
        let mut hook_called = false;
        migrate(&mut c, &future, || {
            hook_called = true;
            Ok(())
        })
        .unwrap();
        assert!(hook_called, "перед зміною структури має робитися бекап");
        assert_eq!(schema_version(&c).unwrap(), future.len() as i64);
        assert_eq!(get(&c, &r.id).unwrap().unwrap().data["name"], "Гастрит");
        // повторний запуск — нічого не робить
        migrate(&mut c, &future, || panic!("не має викликатись")).unwrap();
        // база від новішої версії програми не відкривається старою
        assert!(migrate(&mut c, MIGRATIONS, || Ok(())).is_err());
    }
}
