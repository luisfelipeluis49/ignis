use ignis_capture::platform::{CallEvent, CaptureError, SourceKind};
use ignis_capture::{ConnectionState, Event, StopCause, StopReason, Warning};
use ignis_contracts::{AudioSource, ServerEvent};

use super::types::{end_error, set_warning, State};
use super::{detected, Controller};
use crate::ui::{error, CaptureState, CaptureWarning, UiEvent};

impl Controller {
    /// True when there is nothing more to hear from this session. Never logs an event: it may
    /// hold what was said.
    pub(super) fn on_session_event(&self, id: u64, event: Event) -> bool {
        if let Event::Stopped(cause) = event {
            let practice = self
                .lock()
                .current(id)
                .is_some_and(|session| session.practice);
            // The server ends a practice after its feedback: nothing went wrong.
            let failure = match cause {
                StopCause::ServerStopped if practice => None,
                cause => end_error(cause),
            };
            self.end(id, failure);
            return true;
        }
        let mut state = self.lock();
        let Some(practice) = state.current(id).map(|session| session.practice) else {
            return true;
        };
        match event {
            Event::Server(event) => match *event {
                ServerEvent::TranscriptLineEvent(line) => {
                    self.sink.emit(UiEvent::Line(Box::new(line.payload)));
                }
                ServerEvent::ServerErrorEvent(failure) => {
                    self.sink.emit(UiEvent::Error(error(&failure.payload.code)));
                }
                ServerEvent::CardShownEvent(card) => {
                    self.sink.emit(UiEvent::Card(Box::new(card)));
                }
                ServerEvent::CardClearedEvent(cleared) => {
                    self.sink.emit(UiEvent::CardCleared(cleared.payload));
                }
                ServerEvent::SuggestionShownEvent(suggestion) => {
                    self.sink.emit(UiEvent::Suggestion(Box::new(suggestion)));
                }
                // Only that Ignis is speaking: what it says is heard, not written (7.5).
                ServerEvent::IgnisSpeakingEvent(_) if practice => {
                    self.sink.emit(UiEvent::Speaking(true));
                }
                ServerEvent::IgnisSpeakingEndedEvent(_) if practice => {
                    self.sink.emit(UiEvent::Speaking(false));
                }
                _ => {}
            },
            Event::Connection(connection) => {
                let away = connection == ConnectionState::Reconnecting;
                if set_warning(&mut state.capture, CaptureWarning::Reconnecting, away) {
                    self.emit_capture(&state);
                }
            }
            Event::Warning(warning) => {
                self.apply_warning(&mut state.capture, warning);
                self.emit_capture(&state);
            }
            Event::Stopped(_) => {}
        }
        false
    }

    fn apply_warning(&self, capture: &mut CaptureState, warning: Warning) {
        let lost = match warning {
            Warning::NoEchoCancellation => {
                set_warning(capture, CaptureWarning::UseHeadphones, true);
                return;
            }
            Warning::SystemAudioUnavailable(why) => {
                if why == CaptureError::PermissionDenied {
                    self.sink.emit(UiEvent::Error(error("system_audio_denied")));
                }
                SourceKind::System
            }
            // Only a suspicion, and capture goes on: say how to allow it, change nothing.
            Warning::SystemAudioSilent => {
                self.sink.emit(UiEvent::Error(error("system_audio_denied")));
                return;
            }
            Warning::OutputUnavailable => {
                self.sink.emit(UiEvent::Error(error("device_error")));
                return;
            }
            Warning::CaptureLost(kind) => {
                if kind == SourceKind::Mic {
                    self.sink.emit(UiEvent::Error(error("device_error")));
                }
                kind
            }
        };
        capture.sources.retain(|source| *source != lost);
        if lost == SourceKind::System {
            set_warning(capture, CaptureWarning::SystemAudioUnavailable, true);
            set_warning(capture, CaptureWarning::OutputDeviceMismatch, false);
        }
    }

    /// From the call detector. It offers (F1) and it stops; it never starts.
    pub fn on_call(&self, event: CallEvent) {
        match event {
            CallEvent::Started(app) => {
                let mut state = self.lock();
                self.sink.emit(UiEvent::CallDetected(detected(&app)));
                state.call = Some(app);
                self.check_output(&mut state);
            }
            CallEvent::OutputChanged(app) => {
                let mut state = self.lock();
                state.call = Some(app);
                self.check_output(&mut state);
            }
            CallEvent::Ended => {
                // Capture stops first, then the webview hears that the call ended. A practice
                // belongs to no call and goes on.
                let practice = self
                    .lock()
                    .session
                    .as_ref()
                    .is_some_and(|session| session.practice);
                if !practice {
                    self.stop(StopReason::CallEnded);
                }
                let mut state = self.lock();
                state.call = None;
                self.sink.emit(UiEvent::CallEnded);
            }
        }
    }

    /// Whether the running capture still takes the device the call plays on (10.4).
    fn check_output(&self, state: &mut State) {
        let (Some(session), Some(call)) = (&state.session, &state.call) else {
            return;
        };
        if !state.capture.sources.contains(&AudioSource::System) {
            return;
        }
        let captured = session
            .output_device
            .clone()
            .or_else(|| self.engine.default_output_device());
        let followed = call.output_device.is_some() && call.output_device == captured;
        if set_warning(
            &mut state.capture,
            CaptureWarning::OutputDeviceMismatch,
            !followed,
        ) {
            self.emit_capture(state);
        }
    }
}
