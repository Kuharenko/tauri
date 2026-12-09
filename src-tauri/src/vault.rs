//! Сховище ключів (vault.json).
//!
//! Головний ключ даних (DEK, 256 біт) генерується один раз і ніколи не
//! зберігається відкрито. Він «загорнутий» двічі:
//!   * ключем із пароля адміністратора (Argon2id);
//!   * ключем із паперового ключа відновлення (Argon2id).
//! Зміна пароля перезагортає лише DEK — дані перешифровувати не треба.
//!
//! УВАГА: цей файл проходить окрему перевірку перед злиттям.

use crate::crypto::{self, Key32, KdfParams};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use zeroize::Zeroizing;

pub const VAULT_FILE: &str = "vault.json";
pub const DB_FILE: &str = "archive.db";
pub const DOCS_DIR: &str = "docs";

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Wrapped {
    pub salt: String,
    pub data: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct VaultMeta {
    pub format: u32,
    pub kdf: KdfParams,
    pub password: Wrapped,
    pub recovery: Wrapped,
    pub created_at: String,
    /// Чи збережено копію ключа в Keychain для входу через Touch ID (не секрет).
    #[serde(default)]
    pub touch_id: bool,
}

fn wrap(secret: &[u8], dek: &[u8; 32], kdf: &KdfParams) -> Result<Wrapped, String> {
    let salt = crypto::random_bytes::<16>();
    let kek = crypto::derive_kek(secret, &salt, kdf)?;
    Ok(Wrapped { salt: hex::encode(salt), data: hex::encode(crypto::seal(&kek, dek)?) })
}

fn unwrap(secret: &[u8], w: &Wrapped, kdf: &KdfParams) -> Result<Key32, String> {
    let salt = hex::decode(&w.salt).map_err(|e| e.to_string())?;
    let data = hex::decode(&w.data).map_err(|e| e.to_string())?;
    let kek = crypto::derive_kek(secret, &salt, kdf)?;
    let plain = crypto::open(&kek, &data)?;
    if plain.len() != 32 {
        return Err("BAD_VAULT".into());
    }
    let mut k = Zeroizing::new([0u8; 32]);
    k.copy_from_slice(&plain);
    Ok(k)
}

pub fn validate_password(pw: &str) -> Result<(), String> {
    if pw.chars().count() < 10 {
        return Err("PASSWORD_TOO_SHORT".into());
    }
    Ok(())
}

/// Створює нове сховище. Повертає (meta, DEK, ключ відновлення для друку).
pub fn create(password: &str, kdf: KdfParams) -> Result<(VaultMeta, Key32, Zeroizing<String>), String> {
    validate_password(password)?;
    let dek = crypto::random_key();
    let rk = crypto::generate_recovery_key();
    let rk_norm = crypto::normalize_recovery_key(&rk);
    let meta = VaultMeta {
        format: 1,
        password: wrap(password.as_bytes(), &dek, &kdf)?,
        recovery: wrap(rk_norm.as_bytes(), &dek, &kdf)?,
        kdf,
        created_at: chrono::Local::now().to_rfc3339(),
        touch_id: false,
    };
    Ok((meta, dek, rk))
}

pub fn unlock_with_password(meta: &VaultMeta, password: &str) -> Result<Key32, String> {
    unwrap(password.as_bytes(), &meta.password, &meta.kdf).map_err(|_| "WRONG_PASSWORD".into())
}

pub fn unlock_with_recovery(meta: &VaultMeta, rk: &str) -> Result<Key32, String> {
    let n = crypto::normalize_recovery_key(rk);
    unwrap(n.as_bytes(), &meta.recovery, &meta.kdf).map_err(|_| "WRONG_RECOVERY_KEY".into())
}

/// Новий пароль для того самого DEK.
pub fn set_password(meta: &mut VaultMeta, dek: &[u8; 32], new_password: &str) -> Result<(), String> {
    validate_password(new_password)?;
    meta.password = wrap(new_password.as_bytes(), dek, &meta.kdf)?;
    Ok(())
}

pub fn load(dir: &Path) -> Result<VaultMeta, String> {
    let s = fs::read_to_string(dir.join(VAULT_FILE)).map_err(|e| e.to_string())?;
    serde_json::from_str(&s).map_err(|e| e.to_string())
}

/// Атомарний запис: спочатку тимчасовий файл, потім перейменування.
pub fn save(dir: &Path, meta: &VaultMeta) -> Result<(), String> {
    let tmp = dir.join("vault.json.tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(meta).unwrap()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, dir.join(VAULT_FILE)).map_err(|e| e.to_string())
}

pub fn exists(dir: &Path) -> bool {
    dir.join(VAULT_FILE).exists()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Обов'язковий сценарій із концепції: зміна пароля.
    #[test]
    fn change_password_keeps_dek_and_recovery() {
        let (mut meta, dek, rk) = create("old-password-123", KdfParams::testing()).unwrap();
        assert_eq!(*unlock_with_password(&meta, "old-password-123").unwrap(), *dek);
        set_password(&mut meta, &dek, "new-password-456").unwrap();
        assert!(unlock_with_password(&meta, "old-password-123").is_err());
        assert_eq!(*unlock_with_password(&meta, "new-password-456").unwrap(), *dek);
        // ключ відновлення продовжує працювати
        assert_eq!(*unlock_with_recovery(&meta, &rk.to_lowercase()).unwrap(), *dek);
    }

    #[test]
    fn short_password_rejected() {
        assert!(create("short", KdfParams::testing()).is_err());
    }
}
