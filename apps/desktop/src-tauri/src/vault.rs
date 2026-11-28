//! The token and the server URL, kept in the operating system's keychain: Keychain on macOS,
//! Credential Manager on Windows, the Secret Service on Linux. There is no file fallback: without
//! a keychain, signing in fails.

use keyring::{Entry, Error};
use serde::{Deserialize, Serialize};

// Pre-signing prototype/dev builds used "com.ignis.desktop".
const SERVICE: &str = "com.ignistalks.ignis";
const ACCOUNT: &str = "session";

/// No `Debug`: it holds the token.
#[derive(Clone, Serialize, Deserialize)]
pub struct Credentials {
    pub server_url: String,
    pub token: String,
}

/// The keychain failed. Carries nothing: a backend's message could quote the secret.
#[derive(Debug)]
pub struct VaultError;

pub trait Vault: Send + Sync {
    fn load(&self) -> Result<Option<Credentials>, VaultError>;
    fn save(&self, credentials: &Credentials) -> Result<(), VaultError>;
    /// Succeeds also when there was nothing to delete.
    fn delete(&self) -> Result<(), VaultError>;
}

pub struct Keychain;

fn entry() -> Result<Entry, VaultError> {
    Entry::new(SERVICE, ACCOUNT).map_err(|_| VaultError)
}

impl Vault for Keychain {
    fn load(&self) -> Result<Option<Credentials>, VaultError> {
        match entry()?.get_secret() {
            // Unreadable content counts as signed out: signing in again replaces it.
            Ok(secret) => Ok(serde_json::from_slice(&secret).ok()),
            Err(Error::NoEntry) => Ok(None),
            Err(_) => Err(VaultError),
        }
    }

    fn save(&self, credentials: &Credentials) -> Result<(), VaultError> {
        let secret = serde_json::to_vec(credentials).map_err(|_| VaultError)?;
        entry()?.set_secret(&secret).map_err(|_| VaultError)
    }

    fn delete(&self) -> Result<(), VaultError> {
        match entry()?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(_) => Err(VaultError),
        }
    }
}
