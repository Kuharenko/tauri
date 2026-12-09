//! Сімейний медичний архів — Rust-ядро Tauri.
//! Без мережі, без ШІ, дані юзера не змінюються програмою.

mod backup;
mod crypto;
mod store;
mod touchid;
mod vault;

use crypto::{Key32, KdfParams};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{Manager, State};
use zeroize::Zeroizing;

type R<T> = Result<T, String>;

const AUTOLOCK: Duration = Duration::from_secs(5 * 60);
const LOCKOUT_FILE: &str = "lockout.json";

struct Session {
    conn: Connection,
    dek: Key32,
    doc_key: Key32,
}

struct Inner {
    session: Option<Session>,
    last_activity: Instant,
}

pub struct AppState {
    dir: PathBuf,
    inner: Mutex<Inner>,
}

impl AppState {
    fn docs_dir(&self) -> PathBuf {
        self.dir.join(vault::DOCS_DIR)
    }

    /// Виконує дію з відкритою сесією. Якщо сплив час бездіяльності — блокує.
    fn with<T>(&self, f: impl FnOnce(&mut Session) -> R<T>) -> R<T> {
        let mut g = self.inner.lock().map_err(|_| "STATE_POISONED")?;
        if g.session.is_some() && g.last_activity.elapsed() > AUTOLOCK {
            g.session = None;
        }
        g.last_activity = Instant::now();
        let s = g.session.as_mut().ok_or("LOCKED")?;
        f(s)
    }
}

// ---------------- Затримка після невдалих спроб ----------------

#[derive(Serialize, Deserialize, Default)]
struct Lockout {
    failures: u32,
    until: i64,
}

fn now_unix() -> i64 {
    chrono::Utc::now().timestamp()
}

fn load_lockout(dir: &Path) -> Lockout {
    fs::read(dir.join(LOCKOUT_FILE))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn save_lockout(dir: &Path, l: &Lockout) {
    let _ = fs::write(dir.join(LOCKOUT_FILE), serde_json::to_vec(l).unwrap());
}

fn check_lockout(dir: &Path) -> R<()> {
    let l = load_lockout(dir);
    let wait = l.until - now_unix();
    if wait > 0 {
        return Err(format!("WAIT:{wait}"));
    }
    Ok(())
}

/// Після 5 невдалих спроб — пауза 30 с, далі подвоюється (максимум 15 хв).
fn register_failure(dir: &Path) {
    let mut l = load_lockout(dir);
    l.failures += 1;
    if l.failures >= 5 {
        let secs = (30i64 << (l.failures - 5).min(5)).min(900);
        l.until = now_unix() + secs;
    }
    save_lockout(dir, &l);
}

fn reset_failures(dir: &Path) {
    save_lockout(dir, &Lockout::default());
}

// ---------------- Відкриття сесії ----------------

fn open_session(state: &AppState, dek: Key32) -> R<()> {
    let dir = &state.dir;
    let mut conn = store::open(&dir.join(vault::DB_FILE), &dek)?;
    let version_before = store::schema_version(&conn)?;
    store::migrate(&mut conn, store::MIGRATIONS, || {
        // Автоматичний бекап перед зміною структури бази.
        backup::create(dir, &dir.join("auto-backups"), version_before, backup::KEEP).map(|_| ())
    })?;
    let doc_key = crypto::subkey(&dek, "docs");
    let mut g = state.inner.lock().map_err(|_| "STATE_POISONED")?;
    g.session = Some(Session { conn, dek, doc_key });
    g.last_activity = Instant::now();
    Ok(())
}

#[derive(Serialize)]
struct Status {
    initialized: bool,
    unlocked: bool,
    touch_id_available: bool,
    touch_id_enabled: bool,
    wait_secs: i64,
    autolock_secs: u64,
}

#[tauri::command]
fn status(state: State<'_, AppState>) -> R<Status> {
    let initialized = vault::exists(&state.dir);
    let touch_id_enabled = initialized && vault::load(&state.dir).map(|m| m.touch_id).unwrap_or(false);
    let mut g = state.inner.lock().map_err(|_| "STATE_POISONED")?;
    if g.session.is_some() && g.last_activity.elapsed() > AUTOLOCK {
        g.session = None;
    }
    Ok(Status {
        initialized,
        unlocked: g.session.is_some(),
        touch_id_available: touchid::available(),
        touch_id_enabled,
        wait_secs: (load_lockout(&state.dir).until - now_unix()).max(0),
        autolock_secs: AUTOLOCK.as_secs(),
    })
}

/// Перший запуск: створює сховище, повертає ключ відновлення для друку.
#[tauri::command]
async fn setup(state: State<'_, AppState>, password: String) -> R<String> {
    if vault::exists(&state.dir) {
        return Err("ALREADY_INITIALIZED".into());
    }
    let password = Zeroizing::new(password);
    let (meta, dek, rk) = vault::create(&password, KdfParams::production())?;
    if state.dir.join(vault::DB_FILE).exists() {
        return Err("DB_EXISTS_WITHOUT_VAULT".into());
    }
    vault::save(&state.dir, &meta)?;
    open_session(&state, dek)?;
    Ok(rk.to_string())
}

#[tauri::command]
async fn unlock(state: State<'_, AppState>, password: String) -> R<()> {
    check_lockout(&state.dir)?;
    let password = Zeroizing::new(password);
    let meta = vault::load(&state.dir)?;
    match vault::unlock_with_password(&meta, &password) {
        Ok(dek) => {
            reset_failures(&state.dir);
            open_session(&state, dek)
        }
        Err(e) => {
            register_failure(&state.dir);
            Err(e)
        }
    }
}

#[tauri::command]
async fn unlock_touch_id(state: State<'_, AppState>) -> R<()> {
    check_lockout(&state.dir)?;
    let meta = vault::load(&state.dir)?;
    if !meta.touch_id {
        return Err("TOUCHID_NOT_ENABLED".into());
    }
    touchid::authenticate("відкрити медичний архів")?;
    let raw = Zeroizing::new(touchid::load_key()?);
    if raw.len() != 32 {
        return Err("TOUCHID_KEY_INVALID".into());
    }
    let mut dek = Zeroizing::new([0u8; 32]);
    dek.copy_from_slice(&raw);
    open_session(&state, dek)
}

/// Забутий пароль: вхід паперовим ключем відновлення + новий пароль.
#[tauri::command]
async fn recover(state: State<'_, AppState>, recovery_key: String, new_password: String) -> R<()> {
    check_lockout(&state.dir)?;
    let mut meta = vault::load(&state.dir)?;
    let dek = match vault::unlock_with_recovery(&meta, &recovery_key) {
        Ok(k) => k,
        Err(e) => {
            register_failure(&state.dir);
            return Err(e);
        }
    };
    reset_failures(&state.dir);
    vault::set_password(&mut meta, &dek, &new_password)?;
    vault::save(&state.dir, &meta)?;
    open_session(&state, dek)
}

#[tauri::command]
async fn change_password(state: State<'_, AppState>, old_password: String, new_password: String) -> R<()> {
    let dek = state.with(|s| Ok(s.dek.clone()))?;
    let mut meta = vault::load(&state.dir)?;
    let check = vault::unlock_with_password(&meta, &old_password)?;
    if *check != *dek {
        return Err("WRONG_PASSWORD".into());
    }
    vault::set_password(&mut meta, &dek, &new_password)?;
    vault::save(&state.dir, &meta)
}

#[tauri::command]
fn lock(state: State<'_, AppState>) -> R<()> {
    let mut g = state.inner.lock().map_err(|_| "STATE_POISONED")?;
    g.session = None;
    Ok(())
}

#[tauri::command]
fn touch_activity(state: State<'_, AppState>) -> R<()> {
    state.with(|_| Ok(()))
}

#[tauri::command]
async fn set_touch_id(state: State<'_, AppState>, enabled: bool, password: String) -> R<()> {
    let dek = state.with(|s| Ok(s.dek.clone()))?;
    let mut meta = vault::load(&state.dir)?;
    vault::unlock_with_password(&meta, &password)?;
    if enabled {
        touchid::authenticate("увімкнути вхід через Touch ID")?;
        touchid::store_key(&dek[..])?;
    } else {
        touchid::delete_key();
    }
    meta.touch_id = enabled;
    vault::save(&state.dir, &meta)
}

// ---------------- Записи ----------------

#[tauri::command]
fn records_all(state: State<'_, AppState>, profile_id: Option<String>) -> R<Vec<store::Record>> {
    state.with(|s| store::list_for_profile(&s.conn, profile_id.as_deref()))
}

#[tauri::command]
fn record_save(
    state: State<'_, AppState>,
    id: Option<String>,
    kind: String,
    profile_id: Option<String>,
    data: Value,
) -> R<store::Record> {
    state.with(|s| store::save(&mut s.conn, id.as_deref(), &kind, profile_id.as_deref(), &data))
}

#[tauri::command]
fn record_trash(state: State<'_, AppState>, id: String) -> R<()> {
    state.with(|s| store::trash(&mut s.conn, &id))
}

#[tauri::command]
fn record_restore(state: State<'_, AppState>, id: String) -> R<()> {
    state.with(|s| store::restore(&s.conn, &id))
}

#[tauri::command]
fn record_purge(state: State<'_, AppState>, id: String) -> R<()> {
    let docs = state.docs_dir();
    state.with(|s| store::purge(&mut s.conn, &docs, &id))
}

#[tauri::command]
fn record_versions(state: State<'_, AppState>, id: String) -> R<Vec<store::Version>> {
    state.with(|s| store::versions(&s.conn, &id))
}

#[derive(Serialize)]
struct Trash {
    records: Vec<store::Record>,
    documents: Vec<store::DocMeta>,
}

#[tauri::command]
fn trash_list(state: State<'_, AppState>) -> R<Trash> {
    state.with(|s| {
        Ok(Trash { records: store::trashed(&s.conn)?, documents: store::doc_list(&s.conn, None, true)? })
    })
}

// ---------------- Документи ----------------

#[tauri::command]
async fn doc_import(state: State<'_, AppState>, profile_id: Option<String>, path: String) -> R<store::DocMeta> {
    let docs = state.docs_dir();
    state.with(|s| store::doc_import(&s.conn, &docs, &s.doc_key, profile_id.as_deref(), Path::new(&path)))
}

#[tauri::command]
fn doc_list(state: State<'_, AppState>, profile_id: Option<String>) -> R<Vec<store::DocMeta>> {
    state.with(|s| store::doc_list(&s.conn, profile_id.as_deref(), false))
}

/// Повертає розшифровані байти напряму у вебвʼю (ArrayBuffer), без тимчасових файлів.
#[tauri::command]
async fn doc_read(state: State<'_, AppState>, id: String) -> R<tauri::ipc::Response> {
    let docs = state.docs_dir();
    state.with(|s| {
        let bytes = store::doc_read(&s.conn, &docs, &s.doc_key, &id)?;
        Ok(tauri::ipc::Response::new(bytes.to_vec()))
    })
}

/// Зберегти копію оригіналу у вибране адміністратором місце.
#[tauri::command]
async fn doc_export(state: State<'_, AppState>, id: String, dest: String) -> R<()> {
    let docs = state.docs_dir();
    state.with(|s| {
        let bytes = store::doc_read(&s.conn, &docs, &s.doc_key, &id)?;
        fs::write(&dest, &bytes[..]).map_err(|e| e.to_string())
    })
}

#[tauri::command]
fn doc_trash(state: State<'_, AppState>, id: String) -> R<()> {
    state.with(|s| store::doc_set_deleted(&s.conn, &id, true))
}

#[tauri::command]
fn doc_restore(state: State<'_, AppState>, id: String) -> R<()> {
    state.with(|s| store::doc_set_deleted(&s.conn, &id, false))
}

#[tauri::command]
fn doc_purge(state: State<'_, AppState>, id: String) -> R<()> {
    let docs = state.docs_dir();
    state.with(|s| store::doc_purge(&s.conn, &docs, &id))
}

// ---------------- Налаштування ----------------

#[tauri::command]
fn setting_get(state: State<'_, AppState>, key: String) -> R<Option<String>> {
    state.with(|s| store::setting_get(&s.conn, &key))
}

#[tauri::command]
fn setting_set(state: State<'_, AppState>, key: String, value: String) -> R<()> {
    state.with(|s| store::setting_set(&s.conn, &key, &value))
}

// ---------------- Бекапи ----------------

#[tauri::command]
async fn backup_create(state: State<'_, AppState>, dest: String) -> R<backup::BackupInfo> {
    let dir = state.dir.clone();
    state.with(|s| {
        let v = store::schema_version(&s.conn)?;
        let info = backup::create(&dir, Path::new(&dest), v, backup::KEEP)?;
        store::setting_set(&s.conn, "last_backup_at", &store::now())?;
        Ok(info)
    })
}

#[tauri::command]
fn backup_list(dest: String) -> R<Vec<String>> {
    // Помилка, якщо папка недоступна (флешку не підключено) — так інтерфейс це розрізняє.
    fs::read_dir(&dest).map_err(|_| "DIR_UNAVAILABLE".to_string())?;
    Ok(backup::list(Path::new(&dest)).into_iter().map(|p| p.to_string_lossy().to_string()).collect())
}

#[tauri::command]
async fn backup_verify(path: String, password: Option<String>, recovery_key: Option<String>) -> R<backup::VerifyReport> {
    let secret = match (&password, &recovery_key) {
        (Some(p), _) => backup::Secret::Password(p),
        (None, Some(r)) => backup::Secret::Recovery(r),
        _ => return Err("SECRET_REQUIRED".into()),
    };
    backup::verify(Path::new(&path), secret)
}

/// Відновлення можливе і до входу (наприклад, на новому Mac).
#[tauri::command]
async fn backup_restore(
    state: State<'_, AppState>,
    path: String,
    password: Option<String>,
    recovery_key: Option<String>,
) -> R<backup::VerifyReport> {
    let secret = match (&password, &recovery_key) {
        (Some(p), _) => backup::Secret::Password(p),
        (None, Some(r)) => backup::Secret::Recovery(r),
        _ => return Err("SECRET_REQUIRED".into()),
    };
    let mut g = state.inner.lock().map_err(|_| "STATE_POISONED")?;
    let schema = match g.session.as_ref() {
        Some(s) => Some(store::schema_version(&s.conn)?),
        None => None,
    };
    g.session = None; // закриваємо базу перед заміною файлів
    let rep = backup::restore(&state.dir, Path::new(&path), secret, schema)?;
    // Ключ у Keychain міг належати іншому архіву — Touch ID треба ввімкнути заново.
    touchid::delete_key();
    if let Ok(mut meta) = vault::load(&state.dir) {
        meta.touch_id = false;
        vault::save(&state.dir, &meta)?;
    }
    Ok(rep)
}

// ---------------- Друк / PDF ----------------

/// Стандартний діалог друку macOS (там же «Зберегти як PDF»).
#[tauri::command]
fn print_page(window: tauri::WebviewWindow) -> R<()> {
    window.print().map_err(|e| e.to_string())
}

#[tauri::command]
fn app_info(state: State<'_, AppState>) -> Value {
    serde_json::json!({
        "version": env!("CARGO_PKG_VERSION"),
        "data_dir": state.dir.to_string_lossy(),
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            fs::create_dir_all(&dir)?;
            app.manage(AppState {
                dir,
                inner: Mutex::new(Inner { session: None, last_activity: Instant::now() }),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            status,
            setup,
            unlock,
            unlock_touch_id,
            recover,
            change_password,
            lock,
            touch_activity,
            set_touch_id,
            records_all,
            record_save,
            record_trash,
            record_restore,
            record_purge,
            record_versions,
            trash_list,
            doc_import,
            doc_list,
            doc_read,
            doc_export,
            doc_trash,
            doc_restore,
            doc_purge,
            setting_get,
            setting_set,
            backup_create,
            backup_list,
            backup_verify,
            backup_restore,
            print_page,
            app_info,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
