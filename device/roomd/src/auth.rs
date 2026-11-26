//! The device's token (D-026, D-061): asked for with the serial and secret, polled for until an
//! admin has paired the device, renewed while idle, and kept in a file only its owner can read.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::path::PathBuf;
use std::sync::mpsc::{channel, Receiver, TryRecvError};
use std::thread;
use std::time::{Duration, Instant};

use ignis_capture::contracts::{DeviceToken, DeviceTokenRequest};
use ignis_capture::{send, FetchError, Token, Verb};

use crate::note;

#[derive(Clone, Debug)]
pub struct AuthTiming {
    /// A token lasts 12 h and a meeting at most 3: renewed at half.
    pub renew: Duration,
    /// While not paired, or after a failure. The server takes 120 asks per address and window.
    pub retry: Duration,
    pub rate_limited: Duration,
}

impl Default for AuthTiming {
    fn default() -> Self {
        Self {
            renew: Duration::from_secs(6 * 60 * 60),
            retry: Duration::from_secs(15),
            rate_limited: Duration::from_secs(5 * 60),
        }
    }
}

pub struct Auth {
    server_url: String,
    identity: DeviceTokenRequest,
    file: PathBuf,
    timing: AuthTiming,
    token: Option<Token>,
    pending: Option<Receiver<Result<String, FetchError>>>,
    next: Instant,
}

impl Auth {
    /// A token kept from before is used while it is young.
    pub fn new(
        server_url: String,
        identity: DeviceTokenRequest,
        file: PathBuf,
        timing: AuthTiming,
    ) -> Self {
        let mut next = Instant::now();
        let kept = fs::metadata(&file).ok().and_then(|meta| {
            let age = meta.modified().ok()?.elapsed().ok()?;
            let left = timing.renew.checked_sub(age)?;
            if meta.permissions().mode() & 0o077 != 0 {
                return None;
            }
            let token = fs::read_to_string(&file).ok()?;
            (!token.trim().is_empty()).then(|| {
                next += left;
                Token::new(token)
            })
        });
        Self {
            server_url,
            identity,
            file,
            timing,
            token: kept,
            pending: None,
            next,
        }
    }

    /// `None` while the device is not paired or has not been able to ask.
    pub fn token(&self) -> Option<Token> {
        self.token.clone()
    }

    /// The server refused the token: it is forgotten and asked for again.
    pub fn refused(&mut self) {
        self.forget();
        self.next = Instant::now();
    }

    fn forget(&mut self) {
        self.token = None;
        let _ = fs::remove_file(&self.file);
    }

    /// Never blocks. `idle`: no session, so a renewal may be asked for.
    pub fn tick(&mut self, idle: bool) {
        if let Some(pending) = &self.pending {
            let result = match pending.try_recv() {
                Ok(result) => result,
                Err(TryRecvError::Empty) => return,
                Err(TryRecvError::Disconnected) => Err(FetchError::Unreachable),
            };
            self.pending = None;
            self.answered(result);
        }
        if (idle || self.token.is_none()) && Instant::now() >= self.next {
            self.ask();
        }
    }

    fn ask(&mut self) {
        let (server_url, identity) = (self.server_url.clone(), self.identity.clone());
        let (answer, pending) = channel();
        // On a thread of its own: the main loop keeps watching the button and the switch.
        thread::spawn(move || {
            let result = serde_json::to_vec(&identity)
                .map_err(|_| FetchError::Rejected)
                .and_then(|body| {
                    send(
                        &server_url,
                        None,
                        Verb::Post,
                        &["devices", "room", "token"],
                        body,
                    )
                })
                .and_then(|body| {
                    serde_json::from_slice::<DeviceToken>(&body)
                        .map(|reply| reply.device_token)
                        .map_err(|_| FetchError::Rejected)
                });
            let _ = answer.send(result);
        });
        self.pending = Some(pending);
    }

    fn answered(&mut self, result: Result<String, FetchError>) {
        let wait = match result {
            Ok(token) => {
                if self.token.is_none() {
                    note("paired");
                }
                if self.keep(&token).is_err() {
                    note("the token could not be saved");
                }
                self.token = Some(Token::new(token));
                self.timing.renew
            }
            // Unknown, wrong secret and unpaired are one answer.
            Err(FetchError::NotFound) => {
                if self.token.is_some() {
                    note("no longer paired");
                }
                self.forget();
                self.timing.retry
            }
            Err(FetchError::RateLimited) => self.timing.rate_limited,
            Err(error) => {
                note(format_args!("no token: {error:?}"));
                self.timing.retry
            }
        };
        self.next = Instant::now() + wait;
    }

    /// Written whole beside the old one, then moved over it.
    fn keep(&self, token: &str) -> std::io::Result<()> {
        let new = self.file.with_extension("new");
        let _ = fs::remove_file(&new);
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&new)?;
        file.write_all(token.as_bytes())?;
        file.sync_all()?;
        fs::rename(new, &self.file)
    }
}
