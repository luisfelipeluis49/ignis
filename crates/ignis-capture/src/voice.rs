//! Ignis's voice on this machine (7.8, 7.11, D-033): the down frames of a practice, or an asked
//! word when the person switched "say asked words in my ear" on. Opus is decoded here and played
//! by the Rust core; nothing is stored.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use ignis_capture_platform::{AudioOutput, CaptureError, ReferenceSink};
use ignis_contracts::{ServerEvent, SpeakingReason, FRAME_SAMPLE_RATE_HZ};
use opus::{Channels, Decoder};

/// The longest Opus packet (120 ms) at 16 kHz.
const MAX_DECODED: usize = 1_920;
/// Audio waiting to be played is never more than this (10 s).
const MAX_PENDING: usize = 160_000;

/// Whose lines are played.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Plays {
    /// A practice's lines.
    Practice,
    /// An asked word, while "in my ear" is on.
    Ear,
    /// Everything said to a room: asked words, translations, the greeting (7.11).
    Room,
}

pub(crate) struct Voice {
    output: Box<dyn AudioOutput>,
    reference: ReferenceSink,
    plays: Plays,
    /// "Say asked words in my ear". May change while the session runs.
    ear: Arc<AtomicBool>,
    decoder: Option<Decoder>,
    open: bool,
    closed: bool,
    /// A line this person wants to hear has been announced and not ended.
    line: bool,
    /// Talked over: what is still on its way is not played.
    dropping: bool,
}

impl Voice {
    pub(crate) fn new(
        output: Box<dyn AudioOutput>,
        reference: ReferenceSink,
        plays: Plays,
        ear: Arc<AtomicBool>,
    ) -> Self {
        Self {
            output,
            reference,
            plays,
            ear,
            decoder: None,
            open: false,
            closed: false,
            line: false,
            dropping: false,
        }
    }

    fn wanted(&self, reason: SpeakingReason) -> bool {
        match self.plays {
            Plays::Practice => reason == SpeakingReason::Practice,
            Plays::Ear => reason == SpeakingReason::AskedWord && self.ear.load(Ordering::SeqCst),
            Plays::Room => reason != SpeakingReason::Practice,
        }
    }

    pub(crate) fn open(&mut self) -> Result<(), CaptureError> {
        if !self.open && !self.closed {
            self.output.open(self.reference.clone())?;
            self.open = true;
        }
        Ok(())
    }

    pub(crate) fn event(&mut self, event: &ServerEvent) {
        match event {
            ServerEvent::IgnisSpeakingEvent(speaking) => {
                self.line = !self.closed && self.wanted(speaking.payload.reason);
                self.dropping = false;
            }
            ServerEvent::IgnisSpeakingEndedEvent(ended) => {
                if ended.payload.interrupted {
                    self.output.clear();
                }
                self.line = false;
            }
            _ => {}
        }
    }

    /// One down frame's Opus packet. Played only inside a line the person wants.
    pub(crate) fn packet(&mut self, packet: &[u8]) -> Result<(), CaptureError> {
        if self.closed || !self.line || self.dropping {
            return Ok(());
        }
        // Switched off while the word was being said.
        if self.plays == Plays::Ear && !self.ear.load(Ordering::SeqCst) {
            self.line = false;
            self.output.clear();
            return Ok(());
        }
        if self.decoder.is_none() {
            self.decoder = Decoder::new(FRAME_SAMPLE_RATE_HZ, Channels::Mono).ok();
        }
        let Some(decoder) = &mut self.decoder else {
            return Ok(());
        };
        let mut samples = [0.0f32; MAX_DECODED];
        let Ok(length) = decoder.decode_float(packet, &mut samples, false) else {
            return Ok(());
        };
        if let Err(error) = self.open() {
            self.line = false;
            return Err(error);
        }
        if self.output.pending() < MAX_PENDING {
            self.output.play(&samples[..length]);
        }
        Ok(())
    }

    /// The person is talking. True when that cut Ignis off: the server is to be told.
    pub(crate) fn talked_over(&mut self) -> bool {
        if self.closed || !(self.line || self.output.pending() > 0) {
            return false;
        }
        self.output.clear();
        self.line = false;
        self.dropping = true;
        true
    }

    /// A new socket, or none: what was being said is over.
    pub(crate) fn reset(&mut self) {
        self.line = false;
        self.dropping = false;
        self.output.clear();
    }

    pub(crate) fn pending(&self) -> usize {
        if self.closed {
            0
        } else {
            self.output.pending()
        }
    }

    /// For good: nothing is played afterwards.
    pub(crate) fn close(&mut self) {
        self.closed = true;
        self.line = false;
        self.output.close();
    }
}
