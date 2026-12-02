use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use super::format::{frames, mix, Buffer, Format};
use crate::AudioSink;

/// Buffers made ahead for the audio callback, which must not allocate. [`Gate::refill`] makes
/// up for those used: enough for 64 callbacks between two refills.
pub(super) const SPARE: usize = 64;
/// Frames one of them holds; a longer callback takes several.
pub(super) const SPARE_FRAMES: usize = 8_192;

struct Open {
    sink: AudioSink,
    format: Format,
    live: bool,
    spare: Receiver<Vec<f32>>,
}

/// What stands between the audio callback and the sink. Nothing passes before [`Gate::play`] or
/// once [`Gate::shut`] has returned.
pub(crate) struct Gate {
    open: Mutex<Option<Open>>,
    /// Where spare buffers go; outside the lock, so that refilling never costs a delivery.
    refill: SyncSender<Vec<f32>>,
    /// Whether any sample since `play` was not exactly zero.
    heard: AtomicBool,
}

impl Gate {
    pub(crate) fn new(sink: AudioSink, format: Format) -> Self {
        let (refill, spare) = sync_channel(SPARE);
        let gate = Self {
            open: Mutex::new(Some(Open {
                sink,
                format,
                live: false,
                spare,
            })),
            refill,
            heard: AtomicBool::new(false),
        };
        gate.refill();
        gate
    }

    /// Tops up the spare buffers. Allocates: never from the audio callback.
    pub(crate) fn refill(&self) {
        let spare = || Vec::with_capacity(SPARE_FRAMES);
        while self.refill.try_send(spare()).is_ok() {}
    }

    fn lock(&self) -> MutexGuard<'_, Option<Open>> {
        self.open.lock().unwrap_or_else(PoisonError::into_inner)
    }

    #[cfg(test)]
    pub(super) fn spare_count(&self) -> usize {
        self.lock().as_ref().unwrap().spare.try_iter().count()
    }

    pub(crate) fn play(&self) {
        if let Some(open) = self.lock().as_mut() {
            open.live = true;
        }
    }

    /// Waits for a delivery in progress, then lets go of the sink.
    pub(crate) fn shut(&self) {
        self.lock().take();
    }

    pub(crate) fn set_format(&self, format: Format) {
        if let Some(open) = self.lock().as_mut() {
            open.format = format;
        }
    }

    /// From the audio callback: never waits and never allocates (audio that meets a stop, a
    /// format change, or no spare buffer is dropped).
    pub(crate) fn deliver<'a>(&self, buffers: impl Iterator<Item = Buffer<'a>> + Clone) {
        let Ok(guard) = self.open.try_lock() else {
            return;
        };
        let Some(open) = guard.as_ref().filter(|open| open.live) else {
            return;
        };
        let total = frames(open.format.sample, buffers.clone());
        for from in (0..total).step_by(SPARE_FRAMES) {
            let Ok(mut mono) = open.spare.try_recv() else {
                return;
            };
            // Within the capacity.
            mono.resize((total - from).min(SPARE_FRAMES), 0.0);
            mix(open.format.sample, buffers.clone(), from, &mut mono);
            if !self.heard.load(Ordering::Relaxed) && mono.iter().any(|sample| *sample != 0.0) {
                self.heard.store(true, Ordering::Relaxed);
            }
            if let Some(unsent) = open.sink.try_push(open.format.sample_rate, mono) {
                // Kept, not freed here. It was just taken out, so there is room unless a
                // refill took its place.
                let _ = self.refill.try_send(unsent);
            }
        }
    }

    pub(crate) fn heard(&self) -> bool {
        self.heard.load(Ordering::Relaxed)
    }

    pub(crate) fn lost(&self) {
        if let Some(open) = self.lock().as_ref().filter(|open| open.live) {
            open.sink.lost();
        }
    }

    pub(crate) fn silent(&self) {
        if let Some(open) = self.lock().as_ref().filter(|open| open.live) {
            open.sink.silent();
        }
    }
}

/// How long a call app may play, with nothing but zeros reaching the tap, before the permission
/// is doubted.
pub(super) const SILENT_AFTER: Duration = Duration::from_secs(15);

/// macOS has no public way to ask whether system audio recording is allowed: a refused tap runs
/// and delivers nothing but zeros. Says once that this may be so.
#[derive(Default)]
pub(crate) struct SilenceWatch {
    silent_while_playing: Duration,
    done: bool,
}

impl SilenceWatch {
    /// `elapsed` since the last tick; `playing`: a call app is playing now; `heard`: something
    /// other than zero has arrived since the start.
    pub(crate) fn tick(&mut self, elapsed: Duration, playing: bool, heard: bool) -> bool {
        if self.done || heard {
            self.done = true;
            return false;
        }
        if playing {
            self.silent_while_playing = self.silent_while_playing.saturating_add(elapsed);
        }
        self.done = self.silent_while_playing >= SILENT_AFTER;
        self.done
    }
}
