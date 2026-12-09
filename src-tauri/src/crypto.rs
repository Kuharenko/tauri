//! Криптографія: Argon2id для виведення ключа з пароля, AES-256-GCM для
//! «загортання» головного ключа і шифрування документів, HKDF для підключів.
//!
//! УВАГА: цей файл проходить окрему перевірку перед злиттям (див. концепцію).

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use hkdf::Hkdf;
use rand::rngs::OsRng;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

pub type Key32 = Zeroizing<[u8; 32]>;

const NONCE_LEN: usize = 12;

/// Параметри Argon2id. Зберігаються у vault.json, щоб їх можна було посилити пізніше.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct KdfParams {
    pub m_kib: u32,
    pub t: u32,
    pub p: u32,
}

impl KdfParams {
    /// Робочі параметри: 64 МіБ пам'яті, 3 проходи (~0,3–0,7 с на сучасному Mac).
    pub fn production() -> Self {
        Self { m_kib: 64 * 1024, t: 3, p: 1 }
    }
    /// Легкі параметри лише для автотестів.
    #[cfg(test)]
    pub fn testing() -> Self {
        Self { m_kib: 1024, t: 1, p: 1 }
    }
}

pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    OsRng.fill_bytes(&mut b);
    b
}

pub fn random_key() -> Key32 {
    Zeroizing::new(random_bytes::<32>())
}

/// Ключ шифрування ключа (KEK) з пароля або ключа відновлення.
pub fn derive_kek(secret: &[u8], salt: &[u8], p: &KdfParams) -> Result<Key32, String> {
    let params = Params::new(p.m_kib, p.t, p.p, Some(32)).map_err(|e| e.to_string())?;
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut out = Zeroizing::new([0u8; 32]);
    argon
        .hash_password_into(secret, salt, out.as_mut())
        .map_err(|e| e.to_string())?;
    Ok(out)
}

/// Підключ для окремого призначення (база / документи), щоб один і той самий
/// головний ключ не використовувався напряму у двох різних шифрах.
pub fn subkey(master: &[u8; 32], label: &str) -> Key32 {
    let hk = Hkdf::<Sha256>::new(Some(b"medarchive-v1"), master);
    let mut out = Zeroizing::new([0u8; 32]);
    hk.expand(label.as_bytes(), out.as_mut()).expect("32 bytes is a valid HKDF length");
    out
}

/// Шифрує: результат = nonce(12) || ciphertext+tag.
pub fn seal(key: &[u8; 32], plain: &[u8]) -> Result<Vec<u8>, String> {
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key));
    let nonce_bytes = random_bytes::<NONCE_LEN>();
    let ct = cipher
        .encrypt(Nonce::from_slice(&nonce_bytes), plain)
        .map_err(|_| "ENCRYPT_FAILED".to_string())?;
    let mut out = Vec::with_capacity(NONCE_LEN + ct.len());
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ct);
    Ok(out)
}

/// Розшифровує те, що повернув `seal`. Помилка, якщо ключ невірний або дані змінено.
pub fn open(key: &[u8; 32], data: &[u8]) -> Result<Zeroizing<Vec<u8>>, String> {
    if data.len() < NONCE_LEN + 16 {
        return Err("DECRYPT_FAILED".into());
    }
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key));
    let (nonce, ct) = data.split_at(NONCE_LEN);
    cipher
        .decrypt(Nonce::from_slice(nonce), ct)
        .map(Zeroizing::new)
        .map_err(|_| "DECRYPT_FAILED".to_string())
}

pub fn sha256_hex(data: &[u8]) -> String {
    hex::encode(Sha256::digest(data))
}

// ---------- Ключ відновлення ----------
// 160 випадкових біт → 32 символи без схожих літер (без I, O, 0, 1),
// групами по 4: «ABCD-EFGH-...». Друкується на папері у 2 копіях.

const RK_ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

pub fn generate_recovery_key() -> Zeroizing<String> {
    let bytes = random_bytes::<20>();
    let mut bits: u64 = 0;
    let mut nbits = 0;
    let mut chars = Vec::with_capacity(32);
    for b in bytes {
        bits = (bits << 8) | b as u64;
        nbits += 8;
        while nbits >= 5 {
            nbits -= 5;
            chars.push(RK_ALPHABET[((bits >> nbits) & 31) as usize]);
        }
    }
    let s: Vec<String> = chars
        .chunks(4)
        .map(|c| String::from_utf8(c.to_vec()).unwrap())
        .collect();
    Zeroizing::new(s.join("-"))
}

/// Нормалізує введений ключ: великі літери, без дефісів і пробілів.
pub fn normalize_recovery_key(input: &str) -> Zeroizing<String> {
    Zeroizing::new(
        input
            .chars()
            .map(|c| c.to_ascii_uppercase())
            .filter(|c| RK_ALPHABET.contains(&(*c as u8)) && c.is_ascii())
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seal_open_roundtrip_and_tamper() {
        let k = random_key();
        let ct = seal(&k, b"hello").unwrap();
        assert_eq!(&open(&k, &ct).unwrap()[..], b"hello");
        let mut bad = ct.clone();
        let last = bad.len() - 1;
        bad[last] ^= 1;
        assert!(open(&k, &bad).is_err());
        let other = random_key();
        assert!(open(&other, &ct).is_err());
    }

    #[test]
    fn recovery_key_format() {
        let rk = generate_recovery_key();
        assert_eq!(rk.len(), 32 + 7);
        let n = normalize_recovery_key(&rk.to_lowercase().replace('-', " "));
        assert_eq!(n.len(), 32);
        assert_eq!(*n, rk.replace('-', ""));
    }
}
