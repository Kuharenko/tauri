//! Touch ID (macOS): копія головного ключа лежить у Keychain користувача і
//! видається лише після успішної біометрії (LocalAuthentication).
//! На інших ОС — заглушки (Touch ID недоступний).

#[cfg(target_os = "macos")]
mod imp {
    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_foundation::{NSError, NSString};
    use objc2_local_authentication::{LAContext, LAPolicy};
    use security_framework::passwords::{delete_generic_password, get_generic_password, set_generic_password};
    use std::sync::mpsc;
    use std::time::Duration;

    const SERVICE: &str = "ua.family.medarchive";
    const ACCOUNT: &str = "master-key";

    pub fn available() -> bool {
        unsafe {
            let ctx = LAContext::new();
            ctx.canEvaluatePolicy_error(LAPolicy::DeviceOwnerAuthenticationWithBiometrics).is_ok()
        }
    }

    pub fn authenticate(reason: &str) -> Result<(), String> {
        let (tx, rx) = mpsc::channel::<bool>();
        let block = RcBlock::new(move |ok: Bool, _err: *mut NSError| {
            let _ = tx.send(ok.as_bool());
        });
        unsafe {
            let ctx = LAContext::new();
            ctx.evaluatePolicy_localizedReason_reply(
                LAPolicy::DeviceOwnerAuthenticationWithBiometrics,
                &NSString::from_str(reason),
                &block,
            );
        }
        match rx.recv_timeout(Duration::from_secs(120)) {
            Ok(true) => Ok(()),
            _ => Err("TOUCHID_FAILED".into()),
        }
    }

    pub fn store_key(key: &[u8]) -> Result<(), String> {
        let _ = delete_generic_password(SERVICE, ACCOUNT);
        set_generic_password(SERVICE, ACCOUNT, key).map_err(|e| e.to_string())
    }

    pub fn load_key() -> Result<Vec<u8>, String> {
        get_generic_password(SERVICE, ACCOUNT).map_err(|e| e.to_string())
    }

    pub fn delete_key() {
        let _ = delete_generic_password(SERVICE, ACCOUNT);
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    pub fn available() -> bool {
        false
    }
    pub fn authenticate(_reason: &str) -> Result<(), String> {
        Err("TOUCHID_UNAVAILABLE".into())
    }
    pub fn store_key(_key: &[u8]) -> Result<(), String> {
        Err("TOUCHID_UNAVAILABLE".into())
    }
    pub fn load_key() -> Result<Vec<u8>, String> {
        Err("TOUCHID_UNAVAILABLE".into())
    }
    pub fn delete_key() {}
}

pub use imp::*;
