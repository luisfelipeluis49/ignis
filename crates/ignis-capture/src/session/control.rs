use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread::JoinHandle;

use ignis_capture_platform::{AudioSource, CaptureError, SourceKind};
use ignis_contracts::{
    CardFeedbackMessage, CardFeedbackMessageType, DoaMessage, DoaMessageType, FeedbackVerdict,
};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};

use super::types::StopReason;
use crate::voice::Voice;

pub(super) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The devices of a session and the flag that ends their use.
pub(crate) struct Capture {
    pub(super) stopped: AtomicBool,
    pub(super) sources: Mutex<Vec<Box<dyn AudioSource>>>,
    pub(super) voice: Mutex<Voice>,
}

impl Capture {
    pub(crate) fn is_stopped(&self) -> bool {
        self.stopped.load(Ordering::SeqCst)
    }

    pub(crate) fn voice(&self) -> MutexGuard<'_, Voice> {
        lock(&self.voice)
    }

    /// Releases every device. Nothing captured afterwards can exist, nothing still queued is
    /// processed, and nothing more is played.
    pub(crate) fn release(&self) {
        self.release_sources();
        self.voice().close();
    }

    /// Releases what captures. Playback is left to finish.
    pub(crate) fn release_sources(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        for mut source in lock(&self.sources).drain(..) {
            source.close();
        }
    }

    /// Starts the devices, unless the session has already ended.
    pub(super) fn play(&self) -> Result<(), (SourceKind, CaptureError)> {
        let mut sources = lock(&self.sources);
        if self.is_stopped() {
            return Ok(());
        }
        for source in sources.iter_mut() {
            source.play().map_err(|error| (source.kind(), error))?;
        }
        Ok(())
    }
}

/// Stops one session, also while [`super::start`] is still pending. Make a new one for each start.
#[derive(Clone)]
pub struct Stopper(pub(super) Arc<StopState>);

pub(super) struct StopState {
    commands: UnboundedSender<StopReason>,
    /// Taken by the start that uses this stopper.
    pub(super) waiting: Mutex<Option<UnboundedReceiver<StopReason>>>,
    /// Whether a stop was asked for, and the devices to release when it is.
    devices: Mutex<(bool, Option<Arc<Capture>>)>,
}

impl Default for Stopper {
    fn default() -> Self {
        let (commands, waiting) = unbounded_channel();
        Self(Arc::new(StopState {
            commands,
            waiting: Mutex::new(Some(waiting)),
            devices: Mutex::new((false, None)),
        }))
    }
}

impl Stopper {
    pub fn new() -> Self {
        Self::default()
    }

    /// Releases the devices at once and asks the session to stop. Does not wait for the server.
    /// Safe to call at any time, from any thread; nothing captures afterwards. The server is told
    /// the reason of the first call.
    pub fn stop(&self, reason: StopReason) {
        let capture = {
            let mut devices = lock(&self.0.devices);
            // Sent before anyone can see the flag: a start that gives up on seeing it cannot get
            // its own reason in first.
            if !devices.0 {
                devices.0 = true;
                let _ = self.0.commands.send(reason);
            }
            devices.1.take()
        };
        if let Some(capture) = capture {
            capture.release();
        }
    }

    pub(super) fn is_requested(&self) -> bool {
        lock(&self.0.devices).0
    }

    /// Hands over the devices. False, with them released, when a stop came first.
    pub(super) fn hold(&self, capture: &Arc<Capture>) -> bool {
        let mut devices = lock(&self.0.devices);
        if devices.0 {
            capture.release();
        } else {
            devices.1 = Some(capture.clone());
        }
        !devices.0
    }
}

/// A running session. Dropping it stops it.
pub struct SessionHandle {
    pub(super) session_id: String,
    pub(super) stopper: Stopper,
    pub(super) capture: Arc<Capture>,
    pub(super) feedback: UnboundedSender<CardFeedbackMessage>,
    /// For a room session only.
    pub(super) doa: Option<tokio::sync::mpsc::Sender<DoaMessage>>,
    /// For a room session only.
    pub(super) accept: Option<tokio::sync::mpsc::Sender<()>>,
    pub(super) threads: Mutex<Vec<JoinHandle<()>>>,
}

impl SessionHandle {
    pub fn session_id(&self) -> &str {
        &self.session_id
    }

    /// False once capture has ended, for whatever reason.
    pub fn is_capturing(&self) -> bool {
        !self.capture.is_stopped()
    }

    /// Sends `card.feedback` (13.1) on the session's socket. False when the session has ended.
    /// A verdict given while the connection is down, or just before a stop, is dropped.
    pub fn feedback(&self, intervention_id: String, verdict: FeedbackVerdict) -> bool {
        let message = CardFeedbackMessage {
            intervention_id,
            type_: CardFeedbackMessageType::CardFeedback,
            verdict,
        };
        !self.capture.is_stopped() && self.feedback.send(message).is_ok()
    }

    /// Sends `doa` (13.1): where the room's voice comes from and how loud. A room session only.
    /// False when the session has ended; a reading that cannot be sent at once is dropped.
    pub fn doa(&self, angle_deg: f64, energy: f64, at_ms: i64) -> bool {
        let Some(doa) = &self.doa else { return false };
        if self.capture.is_stopped() {
            return false;
        }
        let _ = doa.try_send(DoaMessage {
            angle_deg,
            at_ms,
            energy,
            type_: DoaMessageType::Doa,
        });
        true
    }

    /// Sends `join.accept` (13.1, D-067): the room's button let the waiting phones in. A room
    /// session only. False when it cannot be sent: it is never kept for a later socket.
    pub fn join_accept(&self) -> bool {
        let Some(accept) = &self.accept else {
            return false;
        };
        !self.capture.is_stopped() && accept.try_send(()).is_ok()
    }

    /// Stops: releases the devices at once, sends `session.stop`, calls `POST .../stop` and
    /// returns when that is done (or has timed out). Safe to call more than once.
    pub fn stop(&self, reason: StopReason) {
        self.stopper.stop(reason);
        self.capture.release();
        for thread in lock(&self.threads).drain(..) {
            let _ = thread.join();
        }
    }
}

impl Drop for SessionHandle {
    fn drop(&mut self) {
        self.stop(StopReason::AppClosing);
    }
}
