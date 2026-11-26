//! Settings from the environment and the device's serial and secret from a root-only file.

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

use ignis_capture::check_server_url;
use ignis_capture::contracts::DeviceTokenRequest;

const DEFAULT_IDENTITY: &str = "/etc/ignis-roomd/identity.json";
const DEFAULT_STATE: &str = "/var/lib/ignis-roomd";
/// 10.6; the first board has 12 (D-051).
const DEFAULT_LEDS: usize = 24;
const MAX_LEDS: usize = 1024;

pub struct Config {
    pub server_url: String,
    pub identity: PathBuf,
    pub token_file: PathBuf,
    pub ring_leds: usize,
}

impl Config {
    /// `IGNIS_SERVER_URL` (required), `IGNIS_ROOM_IDENTITY`, `IGNIS_RING_LEDS`, and systemd's
    /// `STATE_DIRECTORY`.
    pub fn from_env(get: impl Fn(&str) -> Option<String>) -> Result<Self, String> {
        let server_url = get("IGNIS_SERVER_URL").ok_or("IGNIS_SERVER_URL is not set")?;
        let ring_leds = match get("IGNIS_RING_LEDS") {
            None => DEFAULT_LEDS,
            Some(value) => value
                .parse()
                .ok()
                .filter(|n| (1..=MAX_LEDS).contains(n))
                .ok_or("IGNIS_RING_LEDS must be a number of LEDs")?,
        };
        let state = get("STATE_DIRECTORY").unwrap_or_else(|| DEFAULT_STATE.into());
        Ok(Self {
            server_url: check_server_url(&server_url)?,
            identity: get("IGNIS_ROOM_IDENTITY")
                .unwrap_or_else(|| DEFAULT_IDENTITY.into())
                .into(),
            token_file: Path::new(&state).join("token"),
            ring_leds,
        })
    }
}

/// `{"serial": "...", "secret": "..."}`, written at assembly (`scripts/register-device.sh`).
/// Refused when anyone but its owner can read it.
pub fn identity(path: &Path) -> Result<DeviceTokenRequest, String> {
    let error = |_| "the identity file cannot be read".to_owned();
    if fs::metadata(path).map_err(error)?.permissions().mode() & 0o077 != 0 {
        return Err("the identity file must be readable by its owner only (0600)".into());
    }
    // The parser's message could quote the secret: it is dropped.
    serde_json::from_slice(&fs::read(path).map_err(error)?)
        .map_err(|_| "the identity file is not {serial, secret}".to_owned())
}
