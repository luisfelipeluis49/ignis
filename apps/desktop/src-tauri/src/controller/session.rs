use std::sync::{Arc, PoisonError};
use std::thread;

use ignis_capture::platform::output_choice;
use ignis_capture::{SessionConfig, StartError, StopReason, Token};
use ignis_contracts::{AudioSource, ErrorBody, SessionMode};

use super::types::{set_warning, start_error, Session};
use super::Controller;
use crate::ui::{
    error, CapturePhase, CaptureState, CaptureWarning, FeedbackRequest, StartRequest, UiEvent,
};

impl Controller {
    /// Only ever called for the person's own click (F1). Returns once the session is active, has
    /// failed, or was stopped while starting (which is not a failure).
    pub fn start(self: &Arc<Self>, request: StartRequest) -> Result<(), ErrorBody> {
        let mut kinds: Vec<AudioSource> = Vec::new();
        for kind in request.sources {
            if !kinds.contains(&kind) {
                kinds.push(kind);
            }
        }
        if !kinds.contains(&AudioSource::Mic) {
            return Err(error("internal"));
        }

        self.begin(SessionMode::Meeting, kinds)
    }

    /// A practice, on the person's click only: the microphone and nothing else (7.5). Another can
    /// start as soon as one has ended.
    pub fn start_practice(self: &Arc<Self>) -> Result<(), ErrorBody> {
        self.begin(SessionMode::Practice, vec![AudioSource::Mic])
    }

    fn begin(
        self: &Arc<Self>,
        mode: SessionMode,
        kinds: Vec<AudioSource>,
    ) -> Result<(), ErrorBody> {
        let practice = mode == SessionMode::Practice;
        let (id, attempt, config, output_device) = {
            let mut state = self.with_credentials();
            let Some(Some(credentials)) = &state.credentials else {
                return Err(error("unauthorized"));
            };
            let mut config = SessionConfig::new(
                credentials.server_url.clone(),
                Token::new(credentials.token.clone()),
                &self.version,
            );
            config.mode = mode;
            config.ear = self.ear.clone();
            if state.session.is_some() {
                return Err(error("not_ready"));
            }
            let choice = output_choice(state.call.as_ref());
            // With no call detected there is no other device to be missing.
            let mismatch =
                kinds.contains(&AudioSource::System) && state.call.is_some() && choice.warn;
            let attempt = self.engine.attempt();
            state.sessions_begun += 1;
            let id = state.sessions_begun;
            state.session = Some(Session {
                id,
                attempt: attempt.clone(),
                running: None,
                stopping: None,
                practice,
                output_device: choice.device_id.clone(),
            });
            state.capture = CaptureState {
                phase: CapturePhase::Starting,
                sources: kinds.clone(),
                warnings: Vec::new(),
                practice,
            };
            set_warning(
                &mut state.capture,
                CaptureWarning::OutputDeviceMismatch,
                mismatch,
            );
            // Before any device is opened.
            self.emit_capture(&state);
            (id, attempt, config, choice.device_id)
        };

        let (running, events) = match attempt.start(config, &kinds, output_device) {
            Ok(started) => started,
            Err(failure) => {
                let asked_to_stop = self
                    .lock()
                    .current(id)
                    .is_some_and(|session| session.stopping.is_some());
                self.finish(id);
                return if asked_to_stop || failure == StartError::Cancelled {
                    Ok(())
                } else {
                    Err(start_error(&failure))
                };
            }
        };

        let stop_now = match self.lock().current(id) {
            Some(session) => {
                session.running = Some(running.clone());
                session.stopping
            }
            None => Some(StopReason::User),
        };
        if let Some(reason) = stop_now {
            // Asked while pending: whoever asked is waiting for this.
            running.stop(reason);
            self.finish(id);
            return Ok(());
        }

        // What the session has already said (warnings about its devices).
        while let Ok(event) = events.try_recv() {
            if self.on_session_event(id, event) {
                return Ok(());
            }
        }
        {
            let mut state = self.lock();
            if state
                .current(id)
                .is_some_and(|session| session.stopping.is_none())
            {
                state.capture.phase = CapturePhase::Active;
                self.emit_capture(&state);
            }
        }
        let controller = self.clone();
        thread::spawn(move || loop {
            match events.recv() {
                Ok(event) => {
                    if controller.on_session_event(id, event) {
                        return;
                    }
                }
                // The session's threads are gone without saying why.
                Err(_) => return controller.end(id, Some(error("internal"))),
            }
        });
        Ok(())
    }

    /// The person's verdict on a card, for the running session only.
    pub fn feedback(&self, request: FeedbackRequest) -> Result<(), ErrorBody> {
        let running = self
            .lock()
            .session
            .as_ref()
            .filter(|session| session.stopping.is_none())
            .and_then(|session| session.running.clone());
        match running {
            Some(running) if running.feedback(request.intervention_id, request.verdict) => Ok(()),
            _ => Err(error("not_ready")),
        }
    }

    /// Safe at any time. Returns once every device is released and nothing more will be sent.
    pub fn stop(&self, reason: StopReason) {
        let mut state = self.lock();
        let Some(session) = state.session.as_mut() else {
            return;
        };
        let id = session.id;
        if session.stopping.is_none() {
            session.stopping = Some(reason);
            let attempt = session.attempt.clone();
            let running = session.running.clone();
            // Under the lock, so that it is heard before any end of the call.
            if reason == StopReason::User {
                self.sink.emit(UiEvent::StoppedByPerson);
            }
            state.capture.phase = CapturePhase::Stopping;
            self.emit_capture(&state);
            drop(state);
            // Releases the devices at once, also while the start is pending.
            attempt.cancel(reason);
            if let Some(running) = running {
                running.stop(reason);
                self.finish(id);
                return;
            }
            state = self.lock();
        }
        // Someone else finishes it: the pending start, or the stop that came first.
        while state.current(id).is_some() {
            state = self
                .ended
                .wait(state)
                .unwrap_or_else(PoisonError::into_inner);
        }
    }

    /// The session is over: idle.
    pub(super) fn finish(&self, id: u64) {
        let mut state = self.lock();
        if state.current(id).is_some() {
            state.session = None;
            state.capture = CaptureState::default();
            self.emit_capture(&state);
            self.switch_screen_sharing(&mut state, false);
            self.ended.notify_all();
        }
    }

    /// The session ended by itself.
    pub(super) fn end(&self, id: u64, failure: Option<ErrorBody>) {
        let running = {
            let mut state = self.lock();
            let Some(session) = state.current(id) else {
                return;
            };
            if session.stopping.is_some() {
                return;
            }
            session.stopping = Some(StopReason::AppClosing);
            let running = session.running.clone();
            state.capture.phase = CapturePhase::Stopping;
            self.emit_capture(&state);
            running
        };
        if let Some(running) = running {
            // Waits for the session's threads; the reason is not sent for a session that ended.
            running.stop(StopReason::AppClosing);
        }
        self.finish(id);
        if let Some(failure) = failure {
            self.sink.emit(UiEvent::Error(failure));
        }
    }
}
