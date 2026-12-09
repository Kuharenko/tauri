//! Бекапи: копія зашифрованих файлів (vault.json, archive.db, docs/) у вибрану
//! папку (флешка, NAS). Дані в бекапі лишаються зашифрованими — для відновлення
//! потрібен пароль, чинний на момент бекапу, або ключ відновлення.
//!
//! УВАГА: цей файл проходить окрему перевірку перед злиттям.

use crate::crypto;
use crate::store;
use crate::vault::{self, DB_FILE, DOCS_DIR, VAULT_FILE};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

pub const PREFIX: &str = "MedArchive-";
pub const KEEP: usize = 10;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ManifestFile {
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Manifest {
    pub created_at: String,
    pub app_version: String,
    pub schema_version: i64,
    pub files: Vec<ManifestFile>,
}

#[derive(Serialize, Clone, Debug)]
pub struct BackupInfo {
    pub path: String,
    pub created_at: String,
    pub files: usize,
    pub removed_old: Vec<String>,
}

fn copy_hashed(src: &Path, dst: &Path, rel: &str, files: &mut Vec<ManifestFile>) -> Result<(), String> {
    let bytes = fs::read(src).map_err(|e| format!("{rel}: {e}"))?;
    fs::write(dst, &bytes).map_err(|e| format!("{rel}: {e}"))?;
    files.push(ManifestFile { path: rel.into(), size: bytes.len() as u64, sha256: crypto::sha256_hex(&bytes) });
    Ok(())
}

/// Створює бекап. Викликати лише тоді, коли немає незавершених транзакцій
/// (команди тримають м'ютекс сесії, тому це гарантовано).
pub fn create(app_dir: &Path, dest_root: &Path, schema_version: i64, keep: usize) -> Result<BackupInfo, String> {
    fs::create_dir_all(dest_root).map_err(|e| e.to_string())?;
    let stamp = chrono::Local::now().format("%Y-%m-%d_%H-%M-%S").to_string();
    let mut name = format!("{PREFIX}{stamp}");
    let mut n = 1;
    while dest_root.join(&name).exists() {
        n += 1;
        name = format!("{PREFIX}{stamp}-{n}");
    }
    let partial = dest_root.join(format!("{name}.partial"));
    let _ = fs::remove_dir_all(&partial);
    fs::create_dir_all(partial.join(DOCS_DIR)).map_err(|e| e.to_string())?;

    let mut files = vec![];
    copy_hashed(&app_dir.join(VAULT_FILE), &partial.join(VAULT_FILE), VAULT_FILE, &mut files)?;
    copy_hashed(&app_dir.join(DB_FILE), &partial.join(DB_FILE), DB_FILE, &mut files)?;
    if let Ok(rd) = fs::read_dir(app_dir.join(DOCS_DIR)) {
        for e in rd.flatten() {
            let fname = e.file_name().to_string_lossy().to_string();
            if !fname.ends_with(".bin") {
                continue;
            }
            let rel = format!("{DOCS_DIR}/{fname}");
            copy_hashed(&e.path(), &partial.join(DOCS_DIR).join(&fname), &rel, &mut files)?;
        }
    }
    let manifest = Manifest {
        created_at: chrono::Local::now().to_rfc3339(),
        app_version: env!("CARGO_PKG_VERSION").into(),
        schema_version,
        files,
    };
    fs::write(partial.join("manifest.json"), serde_json::to_vec_pretty(&manifest).unwrap())
        .map_err(|e| e.to_string())?;
    let final_dir = dest_root.join(&name);
    fs::rename(&partial, &final_dir).map_err(|e| e.to_string())?;
    let removed_old = prune(dest_root, keep)?;
    Ok(BackupInfo {
        path: final_dir.to_string_lossy().into(),
        created_at: manifest.created_at,
        files: manifest.files.len(),
        removed_old,
    })
}

/// Список бекапів у папці, від найновішого.
pub fn list(dest_root: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = fs::read_dir(dest_root)
        .map(|rd| {
            rd.flatten()
                .map(|e| e.path())
                .filter(|p| {
                    let n = p.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
                    p.is_dir() && n.starts_with(PREFIX) && !n.ends_with(".partial") && p.join("manifest.json").exists()
                })
                .collect()
        })
        .unwrap_or_default();
    v.sort();
    v.reverse();
    v
}

/// Зберігаються останні `keep` копій; старіші видаляються.
fn prune(dest_root: &Path, keep: usize) -> Result<Vec<String>, String> {
    let all = list(dest_root);
    let mut removed = vec![];
    for old in all.into_iter().skip(keep) {
        fs::remove_dir_all(&old).map_err(|e| e.to_string())?;
        removed.push(old.to_string_lossy().to_string());
    }
    Ok(removed)
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct VerifyReport {
    pub ok: bool,
    pub created_at: String,
    pub records: i64,
    pub documents: usize,
    pub problems: Vec<String>,
}

pub enum Secret<'a> {
    Password(&'a str),
    Recovery(&'a str),
}

/// «Перевірити бекап»: контрольні суми, розшифрування ключа, цілісність бази,
/// розшифрування кожного документа і звірка його SHA-256.
pub fn verify(backup_dir: &Path, secret: Secret) -> Result<VerifyReport, String> {
    let mut rep = VerifyReport::default();
    let manifest: Manifest = serde_json::from_slice(
        &fs::read(backup_dir.join("manifest.json")).map_err(|_| "NOT_A_BACKUP".to_string())?,
    )
    .map_err(|_| "NOT_A_BACKUP".to_string())?;
    rep.created_at = manifest.created_at.clone();
    for f in &manifest.files {
        match fs::read(backup_dir.join(&f.path)) {
            Ok(b) if crypto::sha256_hex(&b) == f.sha256 => {}
            Ok(_) => rep.problems.push(format!("Файл змінено або пошкоджено: {}", f.path)),
            Err(_) => rep.problems.push(format!("Файл відсутній: {}", f.path)),
        }
    }
    let meta = vault::load(backup_dir)?;
    let dek = match secret {
        Secret::Password(p) => vault::unlock_with_password(&meta, p)?,
        Secret::Recovery(r) => vault::unlock_with_recovery(&meta, r)?,
    };
    let conn = store::open_readonly(&backup_dir.join(DB_FILE), &dek)?;
    let integrity: String = conn
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if integrity != "ok" {
        rep.problems.push(format!("Цілісність бази: {integrity}"));
    }
    rep.records = store::count_records(&conn)?;
    let mut st = conn.prepare("SELECT id FROM documents").map_err(|e| e.to_string())?;
    let all_ids: Vec<String> = st
        .query_map([], |r| r.get(0))
        .map_err(|e| e.to_string())?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    drop(st);
    let doc_key = crypto::subkey(&dek, "docs");
    for id in &all_ids {
        if let Err(e) = store::doc_read(&conn, &backup_dir.join(DOCS_DIR), &doc_key, id) {
            rep.problems.push(format!("Документ {id}: {e}"));
        }
    }
    rep.documents = all_ids.len();
    rep.ok = rep.problems.is_empty();
    Ok(rep)
}

/// Відновлення з бекапу. Перед заміною поточні дані автоматично зберігаються
/// в `<app>/auto-backups`. Сесію перед викликом треба закрити.
pub fn restore(app_dir: &Path, backup_dir: &Path, secret: Secret, current_schema: Option<i64>) -> Result<VerifyReport, String> {
    let rep = verify(backup_dir, secret)?;
    if !rep.ok {
        return Err(format!("BACKUP_INVALID: {}", rep.problems.join("; ")));
    }
    if vault::exists(app_dir) && app_dir.join(DB_FILE).exists() {
        create(app_dir, &app_dir.join("auto-backups"), current_schema.unwrap_or(0), KEEP)?;
    }
    // Готуємо нову копію поруч, потім міняємо місцями.
    let staging = app_dir.join("restore-staging");
    let _ = fs::remove_dir_all(&staging);
    fs::create_dir_all(staging.join(DOCS_DIR)).map_err(|e| e.to_string())?;
    let manifest: Manifest =
        serde_json::from_slice(&fs::read(backup_dir.join("manifest.json")).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    for f in &manifest.files {
        fs::copy(backup_dir.join(&f.path), staging.join(&f.path)).map_err(|e| e.to_string())?;
    }
    let _ = fs::remove_dir_all(app_dir.join(DOCS_DIR));
    fs::rename(staging.join(DOCS_DIR), app_dir.join(DOCS_DIR)).map_err(|e| e.to_string())?;
    fs::rename(staging.join(DB_FILE), app_dir.join(DB_FILE)).map_err(|e| e.to_string())?;
    fs::rename(staging.join(VAULT_FILE), app_dir.join(VAULT_FILE)).map_err(|e| e.to_string())?;
    let _ = fs::remove_dir_all(&staging);
    Ok(rep)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::KdfParams;
    use serde_json::json;

    fn setup_app(dir: &Path, pw: &str) -> (crate::crypto::Key32, String) {
        let (meta, dek, rk) = vault::create(pw, KdfParams::testing()).unwrap();
        vault::save(dir, &meta).unwrap();
        let mut c = store::open(&dir.join(DB_FILE), &dek).unwrap();
        store::migrate(&mut c, store::MIGRATIONS, || Ok(())).unwrap();
        (dek, rk.to_string())
    }

    /// Обов'язковий сценарій із концепції: бекап → відновлення.
    #[test]
    fn backup_then_restore() {
        let app = tempfile::tempdir().unwrap();
        let dest = tempfile::tempdir().unwrap();
        let (dek, rk) = setup_app(app.path(), "password-12345");
        let doc_key = crypto::subkey(&dek, "docs");
        let mut c = store::open(&app.path().join(DB_FILE), &dek).unwrap();
        let rec = store::save(&mut c, None, "disease", Some("p1"), &json!({"name": "Гіпертонія"})).unwrap();
        let src = app.path().join("blank.pdf");
        fs::write(&src, b"%PDF-1.4 fake lab form").unwrap();
        let doc = store::doc_import(&c, &app.path().join(DOCS_DIR), &doc_key, Some("p1"), &src).unwrap();
        drop(c);

        let info = create(app.path(), dest.path(), 1, KEEP).unwrap();
        let bdir = PathBuf::from(&info.path);

        // перевірка паролем і ключем відновлення
        let rep = verify(&bdir, Secret::Password("password-12345")).unwrap();
        assert!(rep.ok, "{:?}", rep.problems);
        assert_eq!(rep.records, 1);
        assert_eq!(rep.documents, 1);
        assert!(verify(&bdir, Secret::Recovery(&rk)).unwrap().ok);
        assert!(verify(&bdir, Secret::Password("wrong-password")).is_err());

        // псуємо поточні дані, потім відновлюємо
        let mut c = store::open(&app.path().join(DB_FILE), &dek).unwrap();
        store::trash(&mut c, &rec.id).unwrap();
        store::purge(&mut c, &app.path().join(DOCS_DIR), &rec.id).unwrap();
        drop(c);
        fs::remove_file(app.path().join(DOCS_DIR).join(format!("{}.bin", doc.id))).unwrap();

        restore(app.path(), &bdir, Secret::Password("password-12345"), Some(1)).unwrap();
        let c = store::open(&app.path().join(DB_FILE), &dek).unwrap();
        assert_eq!(store::get(&c, &rec.id).unwrap().unwrap().data["name"], "Гіпертонія");
        let bytes = store::doc_read(&c, &app.path().join(DOCS_DIR), &doc_key, &doc.id).unwrap();
        assert_eq!(&bytes[..], b"%PDF-1.4 fake lab form");
        // перед відновленням зроблено автоматичний бекап поточного стану
        assert_eq!(list(&app.path().join("auto-backups")).len(), 1);
    }

    #[test]
    fn tampered_backup_detected_and_rotation() {
        let app = tempfile::tempdir().unwrap();
        let dest = tempfile::tempdir().unwrap();
        setup_app(app.path(), "password-12345");
        for _ in 0..3 {
            create(app.path(), dest.path(), 1, 2).unwrap();
        }
        let all = list(dest.path());
        assert_eq!(all.len(), 2, "зберігається не більше `keep` копій");
        let mut db = fs::read(all[0].join(DB_FILE)).unwrap();
        let n = db.len() - 10;
        db[n] ^= 0xff;
        fs::write(all[0].join(DB_FILE), db).unwrap();
        let rep = verify(&all[0], Secret::Password("password-12345")).unwrap();
        assert!(!rep.ok);
    }
}
