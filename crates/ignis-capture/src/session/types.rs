use std::fmt;

use ignis_capture_platform::{
    AudioOutput, AudioSource, CaptureError, DeviceOutput, MicSource, SourceKind, SystemSource,
};
use ignis_contracts::ServerEvent;

use crate::echo::{default_echo_canceller, EchoCanceller};
use crate::net::Failure;
use crate::vad::{SileroVad, Vad};

/// Why the shell stops a session. Sent as `session.stop`'s `reason`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StopReason {
    User,
    CallEnded,
    AppClosing,
}

impl StopReason {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::User => "user",
            Self::CallEnded => "call_ended",
            Self::AppClosing => "app_closing",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StopCause {
    Requested(StopReason),
    /// Stopped on the server.
    ServerStopped,
    /// Another client took over this session.
    Replaced,
    /// The server no longer knows the session.
    SessionLost,
    /// The token was refused.
    Unauthorized,
    /// No socket could be had back in time.
    ConnectionLost,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ConnectionState {
    Connected,
    /// Audio is being discarded until the socket is back.
    Reconnecting,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Warning {
    /// The session runs without the other side of the call.
    SystemAudioUnavailable(CaptureError),
    /// The microphone is sent as it is: the person should use headphones.
    NoEchoCancellation,
    /// A device went away or failed; that source is silent from now on.
    CaptureLost(SourceKind),
    /// The system audio is nothing but silence although a call app is playing: the permission to
    /// record it may be refused (macOS only). Capture goes on.
    SystemAudioSilent,
    /// Ignis's voice cannot be played: there is no output device.
    OutputUnavailable,
}

/// Everything the shell hears from a session. `Stopped` is the last one: until then the session
/// is on, and the badge must show.
#[derive(Debug)]
pub enum Event {
    /// A server event of the contract (13.2). It may hold what was said: do not log it.
    Server(Box<ServerEvent>),
    Connection(ConnectionState),
    Warning(Warning),
    Stopped(StopCause),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StartError {
    /// Stopped through the [`super::Stopper`] before the start finished.
    Cancelled,
    InvalidConfig(String),
    Capture(SourceKind, CaptureError),
    /// A practice needs an output device, and there is none to open.
    Output(CaptureError),
    /// The voice activity detector or the encoder could not be set up.
    Pipeline(String),
    Unauthorized,
    TooManySessions,
    /// The server could not be reached or refused; the code says how.
    Server(String),
}

impl fmt::Display for StartError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Cancelled => f.write_str("stopped before the start finished"),
            Self::InvalidConfig(why) => write!(f, "invalid settings: {why}"),
            Self::Capture(kind, error) => write!(f, "cannot capture {kind}: {error}"),
            Self::Output(error) => write!(f, "cannot play audio: {error}"),
            Self::Pipeline(why) => write!(f, "audio processing failed to start: {why}"),
            Self::Unauthorized => f.write_str("the token was refused"),
            Self::TooManySessions => f.write_str("too many open sessions"),
            Self::Server(code) => write!(f, "the server is not available ({code})"),
        }
    }
}

impl std::error::Error for StartError {}

impl From<Failure> for StartError {
    fn from(failure: Failure) -> Self {
        match failure {
            Failure::Unauthorized => Self::Unauthorized,
            Failure::TooManySessions => Self::TooManySessions,
            Failure::SessionLost => Self::Server("session_lost".into()),
            Failure::Stopped => Self::Server("session_stopped".into()),
            Failure::Replaced => Self::Server("replaced".into()),
            Failure::Retry(code) => Self::Server(code),
        }
    }
}

/// The processing of the audio, replaceable in tests.
pub struct Processing {
    /// Makes one detector per source.
    pub vad: Box<dyn FnMut() -> Result<Box<dyn Vad>, String>>,
    pub echo: Box<dyn EchoCanceller>,
    /// Where Ignis's voice is played. Opened for a practice, or for the first asked word.
    pub output: Box<dyn AudioOutput>,
}

impl Default for Processing {
    /// Silero VAD, and WebRTC echo cancellation where it is built.
    fn default() -> Self {
        Self {
            vad: Box::new(|| Ok(Box::new(SileroVad::new()?) as Box<dyn Vad>)),
            echo: default_echo_canceller(),
            output: Box::new(DeviceOutput::new()),
        }
    }
}

/// The microphone and the system audio of this machine. `output_device` is the one the call app
/// plays on, if known (`output_choice`). Nothing is opened until [`super::start`].
pub fn desktop_sources(output_device: Option<String>) -> Vec<Box<dyn AudioSource>> {
    vec![
        Box::new(MicSource::new()),
        Box::new(SystemSource::new(output_device)),
    ]
}
