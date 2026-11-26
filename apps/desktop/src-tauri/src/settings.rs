//! The few switches this computer remembers (D-032). Nothing said, heard or typed is here: the
//! token is in the keychain (`vault.rs`).

use std::fs;
use std::path::PathBuf;

pub trait Settings: Send + Sync {
    /// "Say asked words in my ear". Off unless the person switched it on.
    fn say_asked_words(&self) -> bool;

    fn set_say_asked_words(&self, on: bool) -> std::io::Result<()>;
}

/// One file in the app's configuration directory: there while the switch is on. Without a
/// directory the switch cannot be kept.
pub struct Marker(pub Option<PathBuf>);

impl Marker {
    const FILE: &'static str = "say-asked-words";
}

impl Settings for Marker {
    fn say_asked_words(&self) -> bool {
        self.0
            .as_ref()
            .is_some_and(|dir| dir.join(Self::FILE).exists())
    }

    fn set_say_asked_words(&self, on: bool) -> std::io::Result<()> {
        let Some(dir) = &self.0 else {
            return Err(std::io::ErrorKind::NotFound.into());
        };
        if on {
            fs::create_dir_all(dir)?;
            return fs::write(dir.join(Self::FILE), b"");
        }
        match fs::remove_file(dir.join(Self::FILE)) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error),
            _ => Ok(()),
        }
    }
}
