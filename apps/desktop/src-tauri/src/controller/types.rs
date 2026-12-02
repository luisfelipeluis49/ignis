use std::sync::Arc;

use ignis_capture::platform::{CallApp, CaptureError, SourceKind};
use ignis_capture::{check_server_url, Directory, FetchError, StartError, StopCause, StopReason};
use ignis_contracts::ErrorBody;
use serde::de::DeserializeOwned;
use serde::Serialize;

use crate::engine::{Attempt, Running};
use crate::ui::{error, CaptureState, CaptureWarning, UiEvent};
use crate::vault::Credentials;

pub trait Sink: Send + Sync {
    /// Must not block and must not call back into the controller.
    fn emit(&self, event: UiEvent);
}

pub(super) struct Session {
    pub(super) id: u64,
    pub(super) attempt: Arc<dyn Attempt>,
    pub(super) running: Option<Arc<dyn Running>>,
    /// Set by whoever stops it first; that one, or the pending start, finishes it.
    pub(super) stopping: Option<StopReason>,
    /// A practice (F11): no call starts or ends it, and the server ending it is its normal end.
    pub(super) practice: bool,
    /// The output device the system audio is taken from; `None` is the default one.
    pub(super) output_device: Option<String>,
}

/// The addresses fixed when the app was built.
#[derive(Default)]
pub struct Servers {
    /// Where a person who types no address signs in.
    pub builtin: Option<String>,
    /// Names another region's server for an email domain (D-095). Used only beside `builtin`.
    pub directory: Option<Directory>,
}

impl Servers {
    /// From the build's `IGNIS_CLIENT_*` variables; a value that cannot be used is none.
    pub fn new(
        builtin: Option<&str>,
        directory: Option<&str>,
        host_suffixes: Option<&str>,
    ) -> Self {
        Self {
            builtin: builtin.and_then(|url| check_server_url(url).ok()),
            directory: directory
                .zip(host_suffixes)
                .and_then(|(url, suffixes)| Directory::new(url, suffixes)),
        }
    }
}

/// A sign-in link this run asked for: its server is the one that makes the code to paste.
pub(super) struct Linked {
    pub(super) email: String,
    pub(super) server_url: String,
}

#[derive(Default)]
pub(super) struct State {
    /// `None` until the keychain has been read.
    pub(super) credentials: Option<Option<Credentials>>,
    pub(super) call: Option<CallApp>,
    pub(super) capture: CaptureState,
    /// For the running or the next session only: it is off again when a session ends.
    pub(super) screen_sharing: bool,
    pub(super) session: Option<Session>,
    pub(super) sessions_begun: u64,
    pub(super) linked: Option<Linked>,
}

impl State {
    pub(super) fn current(&mut self, id: u64) -> Option<&mut Session> {
        self.session.as_mut().filter(|session| session.id == id)
    }
}

/// Whether anything changed.
pub(super) fn set_warning(capture: &mut CaptureState, warning: CaptureWarning, on: bool) -> bool {
    let had = capture.warnings.contains(&warning);
    if on && !had {
        capture.warnings.push(warning);
    } else if !on {
        capture.warnings.retain(|other| *other != warning);
    }
    had != on
}

/// The bridge's error codes (`KNOWN_ERROR_CODES`) for a failed start.
pub(super) fn start_error(failure: &StartError) -> ErrorBody {
    error(match failure {
        StartError::Capture(SourceKind::Mic, CaptureError::PermissionDenied) => "microphone_denied",
        StartError::Capture(SourceKind::System, CaptureError::PermissionDenied) => {
            "system_audio_denied"
        }
        StartError::Capture(..) | StartError::Output(_) => "device_error",
        StartError::Unauthorized => "unauthorized",
        StartError::TooManySessions => "too_many_sessions",
        StartError::Server(code) => match code.as_str() {
            "unreachable" | "connect_timeout" | "start_timeout" | "socket_closed"
            | "send_failed" => "server_unreachable",
            "session_lost" => "not_found",
            other if other.starts_with("http_5") => "server_unreachable",
            other => other,
        },
        StartError::InvalidConfig(_) | StartError::Pipeline(_) | StartError::Cancelled => {
            "internal"
        }
    })
}

/// What to tell the person when a session ends that they did not stop.
pub(super) fn end_error(cause: StopCause) -> Option<ErrorBody> {
    Some(error(match cause {
        StopCause::Requested(_) => return None,
        StopCause::ServerStopped => "session_stopped",
        StopCause::Replaced => "replaced",
        StopCause::SessionLost => "not_found",
        StopCause::Unauthorized => "unauthorized",
        StopCause::ConnectionLost => "server_unreachable",
    }))
}

/// The email carries 32 random bytes in base64url, without a dot; a session token has one.
pub(super) fn is_emailed_code(code: &str) -> bool {
    code.len() == 43
        && code
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub(super) fn json<T: Serialize>(body: &T) -> Result<Vec<u8>, ErrorBody> {
    serde_json::to_vec(body).map_err(|_| error("internal"))
}

pub(super) fn parse<T: DeserializeOwned>(reply: &[u8]) -> Result<T, ErrorBody> {
    serde_json::from_slice(reply).map_err(|_| error("internal"))
}

pub(super) fn fetch_error(failure: FetchError) -> ErrorBody {
    error(match failure {
        FetchError::Unauthorized => "unauthorized",
        FetchError::Forbidden => "forbidden",
        FetchError::NotFound => "not_found",
        FetchError::RateLimited => "rate_limited",
        FetchError::Unreachable => "server_unreachable",
        FetchError::Rejected => "internal",
    })
}
