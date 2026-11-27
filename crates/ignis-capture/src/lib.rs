//! The audio library of the desktop app and the room device (milestone M1): microphone and system audio, echo cancellation,
//! voice activity detection, Opus, and the stream socket of `AGENTS.md` 13.1. No Tauri and no
//! webview: the shell calls [`start`] with a [`Stopper`], reads [`Event`]s and calls
//! [`SessionHandle::stop`] (or [`Stopper::stop`] while the start is still pending).
//!
//! Privacy rules this crate keeps (6.3, 8.2): devices are opened only by `start` and released by
//! `stop`; no audio leaves before the server accepts the session or after a stop; nothing is
//! written to disk and nothing is logged.

mod config;
mod directory;
mod driver;
mod echo;
mod net;
mod pipeline;
mod resample;
mod session;
mod vad;
mod voice;

pub use config::*;
pub use directory::{domain_of, Directory, Lookup};
pub use echo::*;
pub use net::{check_server_url, fetch, send, FetchError, Verb};
pub use pipeline::{Output, Pipeline, OPUS_FRAME};
pub use resample::{To16k, SAMPLE_RATE};
pub use session::{
    desktop_sources, start, start_with, ConnectionState, Event, Processing, SessionHandle,
    StartError, StopCause, StopReason, Stopper, Warning,
};
pub use vad::{SileroVad, Vad, VAD_WINDOW};

pub use ignis_capture_platform as platform;
pub use ignis_contracts as contracts;
