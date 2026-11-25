//! The shapes of `packages/ui/src/bridge.ts`, between the webview and this shell. Field names are
//! the bridge's. Not wire contracts, except the payloads taken from `ignis-contracts`.

use ignis_contracts::{AudioSource, ErrorBody, TranscriptLinePayload};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CapturePhase {
    #[default]
    Idle,
    Starting,
    Active,
    Stopping,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CaptureWarning {
    UseHeadphones,
    OutputDeviceMismatch,
    SystemAudioUnavailable,
    Reconnecting,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct CaptureState {
    pub phase: CapturePhase,
    pub sources: Vec<AudioSource>,
    pub warnings: Vec<CaptureWarning>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct DetectedCall {
    pub app: Option<String>,
}

#[derive(Serialize)]
pub struct ShellStatus {
    pub signed_in: bool,
    pub server_url: Option<String>,
    pub capture: CaptureState,
    pub call: Option<DetectedCall>,
}

/// No `Debug`: it holds the token.
#[derive(Deserialize)]
pub struct SignInRequest {
    pub server_url: String,
    pub token: String,
}

/// The bridge also sends `cross_language`, the webview's own mark: the shell has no use for it and
/// sends it nowhere.
#[derive(Deserialize)]
pub struct StartRequest {
    pub sources: Vec<AudioSource>,
}

/// No `Debug`: a line holds what was said.
pub enum UiEvent {
    Capture(CaptureState),
    Line(Box<TranscriptLinePayload>),
    Error(ErrorBody),
    CallDetected(DetectedCall),
    CallEnded,
    /// The person's own stop: from the panel, the tray or a sign-out.
    StoppedByPerson,
}

/// The `ignis://` events of `apps/desktop/src/tauri-bridge.ts`.
pub mod names {
    pub const CAPTURE: &str = "ignis://capture-state";
    pub const LINE: &str = "ignis://transcript-line";
    pub const ERROR: &str = "ignis://error";
    pub const CALL_DETECTED: &str = "ignis://call-detected";
    pub const CALL_ENDED: &str = "ignis://call-ended";
    pub const STOPPED_BY_PERSON: &str = "ignis://stopped-by-person";
}

/// A failure as the webview gets it. The message stays empty: the UI has its own text per code.
pub fn error(code: &str) -> ErrorBody {
    ErrorBody {
        code: code.to_owned(),
        message: String::new(),
    }
}
