use std::fmt;
use std::sync::mpsc::{sync_channel, Receiver, SyncSender, TrySendError};

use crate::SourceKind;

/// Chunks the queue between the audio callbacks and the pipeline can hold (about 2 to 5 seconds).
const QUEUE_CHUNKS: usize = 512;

/// What a source delivers. Audio is mono, at the source's own sample rate.
pub enum SourceMessage {
    Audio {
        kind: SourceKind,
        sample_rate: u32,
        samples: Vec<f32>,
    },
    /// What Ignis itself is playing, at 16 kHz mono: the echo canceller's reference.
    Played(Vec<f32>),
    /// The device went away or its stream failed.
    Lost(SourceKind),
    /// The source runs but only silence arrives while there should be sound: the operating
    /// system may be refusing access. Capture goes on.
    Silent(SourceKind),
}

/// The queue every source of one session writes into. Memory only.
pub fn source_queue() -> (SyncSender<SourceMessage>, Receiver<SourceMessage>) {
    sync_channel(QUEUE_CHUNKS)
}

/// A source's way into the pipeline. Never blocks: when the queue is full the chunk is dropped.
#[derive(Clone)]
pub struct AudioSink {
    kind: SourceKind,
    queue: SyncSender<SourceMessage>,
}

impl AudioSink {
    pub fn new(kind: SourceKind, queue: SyncSender<SourceMessage>) -> Self {
        Self { kind, queue }
    }

    pub fn push(&self, sample_rate: u32, samples: Vec<f32>) {
        self.try_push(sample_rate, samples);
    }

    /// [`AudioSink::push`] that hands back a chunk it did not queue, so that an audio callback
    /// need not free it. Does not allocate.
    pub(crate) fn try_push(&self, sample_rate: u32, samples: Vec<f32>) -> Option<Vec<f32>> {
        if samples.is_empty() {
            return Some(samples);
        }
        let message = SourceMessage::Audio {
            kind: self.kind,
            sample_rate,
            samples,
        };
        match self.queue.try_send(message) {
            Err(
                TrySendError::Full(SourceMessage::Audio { samples, .. })
                | TrySendError::Disconnected(SourceMessage::Audio { samples, .. }),
            ) => Some(samples),
            _ => None,
        }
    }

    pub fn lost(&self) {
        let _ = self.queue.try_send(SourceMessage::Lost(self.kind));
    }

    pub fn silent(&self) {
        let _ = self.queue.try_send(SourceMessage::Silent(self.kind));
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CaptureError {
    /// No such device (no microphone, no output device).
    NoDevice,
    /// The user or the operating system refused access.
    PermissionDenied,
    /// This source cannot be captured on this system.
    Unsupported(&'static str),
    /// Anything else the audio backend reported. Carries no audio.
    Backend(String),
}

impl fmt::Display for CaptureError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NoDevice => f.write_str("no audio device"),
            Self::PermissionDenied => f.write_str("audio capture permission denied"),
            Self::Unsupported(why) => write!(f, "capture not supported: {why}"),
            Self::Backend(what) => write!(f, "audio backend error: {what}"),
        }
    }
}

impl std::error::Error for CaptureError {}

/// One thing that can be captured (10.4). The session calls `open`, then `play` once the server
/// has accepted the session, then `close`. Nothing may reach the sink before `play` or after
/// `close` returns, and `close` releases the device.
pub trait AudioSource: Send {
    fn kind(&self) -> SourceKind;

    /// Opens the device without capturing.
    fn open(&mut self, sink: AudioSink) -> Result<(), CaptureError>;

    /// Starts capturing into the sink given to `open`.
    fn play(&mut self) -> Result<(), CaptureError>;

    /// Stops and releases the device. Safe to call at any time, more than once.
    fn close(&mut self);
}
