//! The shapes of `packages/ui/src/bridge.ts`, between the webview and this shell. Field names are
//! the bridge's. Not wire contracts, except the payloads taken from `ignis-contracts`.

use ignis_contracts::{
    AudioSource, CardClearedPayload, CardShownEvent, ErrorBody, FeedbackVerdict, LearningState,
    SuggestionShownEvent, TranscriptLinePayload,
};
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
    /// A practice with Ignis, not a meeting.
    pub practice: bool,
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
    pub say_asked_words: bool,
    /// The person says they are sharing their screen: no card is drawn (D-135).
    pub screen_sharing: bool,
    /// The server address may be left empty at sign-in.
    pub finds_server: bool,
}

/// The height the card window needs, in CSS pixels; 0 hides it.
#[derive(Deserialize)]
pub struct CardsRequest {
    pub height: f64,
}

#[derive(Deserialize)]
pub struct ScreenSharingRequest {
    pub on: bool,
}

#[derive(Deserialize)]
pub struct EarRequest {
    pub on: bool,
}

/// No `Debug`: it holds the token.
#[derive(Deserialize)]
pub struct SignInRequest {
    /// Empty: the shell finds the server (D-095).
    pub server_url: String,
    pub token: String,
    /// Sent with an empty `server_url`, to find it.
    #[serde(default)]
    pub email: Option<String>,
}

/// No `Debug`: it holds an address.
#[derive(Deserialize)]
pub struct SignInLinkRequest {
    pub server_url: String,
    pub email: String,
}

/// The bridge also sends `cross_language`, the webview's own mark: the shell has no use for it and
/// sends it nowhere.
#[derive(Deserialize)]
pub struct StartRequest {
    pub sources: Vec<AudioSource>,
}

/// `card.feedback` (13.1) as the webview gives it.
#[derive(Deserialize)]
pub struct FeedbackRequest {
    pub intervention_id: String,
    pub verdict: FeedbackVerdict,
}

#[derive(Default, Deserialize)]
pub struct WordsRequest {
    pub state: Option<LearningState>,
    pub cursor: Option<String>,
}

#[derive(Default, Deserialize)]
pub struct ReportsRequest {
    pub cursor: Option<String>,
}

#[derive(Deserialize)]
pub struct ReportRequest {
    pub report_id: String,
}

/// No `Debug`: a line or a card holds what was said.
pub enum UiEvent {
    /// The whole event: the webview needs `at` beside `expires_at`.
    Card(Box<CardShownEvent>),
    CardCleared(CardClearedPayload),
    Suggestion(Box<SuggestionShownEvent>),
    Capture(CaptureState),
    /// In a practice: Ignis started or stopped speaking.
    Speaking(bool),
    /// The screen sharing switch changed.
    ScreenSharing(bool),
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
    pub const CARD: &str = "ignis://card-shown";
    pub const CARD_CLEARED: &str = "ignis://card-cleared";
    pub const SUGGESTION: &str = "ignis://suggestion-shown";
    pub const SPEAKING: &str = "ignis://speaking";
    pub const SCREEN_SHARING: &str = "ignis://screen-sharing";
}

/// A failure as the webview gets it. The message stays empty: the UI has its own text per code.
pub fn error(code: &str) -> ErrorBody {
    ErrorBody {
        code: code.to_owned(),
        message: String::new(),
    }
}
