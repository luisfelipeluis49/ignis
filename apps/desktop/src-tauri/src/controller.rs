//! What the shell does, without Tauri: the guarantees of `IgnisBridge` (packages/ui/src/bridge.ts)
//! over the capture library. Every method that starts or stops blocks: call them off the UI thread.
//!
//! Events are handed to the [`Sink`] while the state is locked, so their order is the order of the
//! changes. A sink must therefore only queue them.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread;

use ignis_capture::platform::{output_choice, CallApp, CallEvent, CaptureError, SourceKind};
use ignis_capture::{
    check_server_url, domain_of, ConnectionState, Directory, Event, FetchError, Lookup,
    SessionConfig, StartError, StopCause, StopReason, Token, Verb, Warning,
};
use ignis_contracts::{
    AudioSource, AuthToken, Digest, ErrorBody, MagicLinkExchangeRequest, MagicLinkRequest, Me,
    MeUpdateRequest, NextMeeting, Report, ReportsPage, ServerEvent, SessionMode,
    SharedTranscriptConsent, WordsPage,
};
use serde::de::DeserializeOwned;
use serde::Serialize;

use crate::engine::{Attempt, Engine, Running};
use crate::settings::Settings;
use crate::ui::{
    error, CapturePhase, CaptureState, CaptureWarning, DetectedCall, EarRequest, FeedbackRequest,
    ReportRequest, ReportsRequest, ShellStatus, SignInLinkRequest, SignInRequest, StartRequest,
    UiEvent, WordsRequest,
};
use crate::vault::{Credentials, Vault};

pub trait Sink: Send + Sync {
    /// Must not block and must not call back into the controller.
    fn emit(&self, event: UiEvent);
}

struct Session {
    id: u64,
    attempt: Arc<dyn Attempt>,
    running: Option<Arc<dyn Running>>,
    /// Set by whoever stops it first; that one, or the pending start, finishes it.
    stopping: Option<StopReason>,
    /// A practice (F11): no call starts or ends it, and the server ending it is its normal end.
    practice: bool,
    /// The output device the system audio is taken from; `None` is the default one.
    output_device: Option<String>,
}

/// The addresses fixed when the app was built.
#[derive(Default)]
pub struct Servers {
    /// Where a person who types no address signs in.
    pub builtin: Option<String>,
    /// Names another region's server for an email domain (D-095). Used only beside `builtin`.
    pub directory: Option<Directory>,
}

impl Servers {
    /// From the build's `IGNIS_CLIENT_*` variables; a value that cannot be used is none.
    pub fn new(
        builtin: Option<&str>,
        directory: Option<&str>,
        host_suffixes: Option<&str>,
    ) -> Self {
        Self {
            builtin: builtin.and_then(|url| check_server_url(url).ok()),
            directory: directory
                .zip(host_suffixes)
                .and_then(|(url, suffixes)| Directory::new(url, suffixes)),
        }
    }
}

/// A sign-in link this run asked for: its server is the one that makes the code to paste.
struct Linked {
    email: String,
    server_url: String,
}

#[derive(Default)]
struct State {
    /// `None` until the keychain has been read.
    credentials: Option<Option<Credentials>>,
    call: Option<CallApp>,
    capture: CaptureState,
    /// For the running or the next session only: it is off again when a session ends.
    screen_sharing: bool,
    session: Option<Session>,
    sessions_begun: u64,
    linked: Option<Linked>,
}

impl State {
    fn current(&mut self, id: u64) -> Option<&mut Session> {
        self.session.as_mut().filter(|session| session.id == id)
    }
}

pub struct Controller {
    state: Mutex<State>,
    /// Signalled when a session has ended.
    ended: Condvar,
    engine: Box<dyn Engine>,
    vault: Box<dyn Vault>,
    sink: Box<dyn Sink>,
    version: String,
    settings: Box<dyn Settings>,
    servers: Servers,
    /// "Say asked words in my ear", shared with the running session.
    ear: Arc<AtomicBool>,
}

fn detected(app: &CallApp) -> DetectedCall {
    DetectedCall {
        app: Some(app.kind.name().to_owned()),
    }
}

/// Whether anything changed.
fn set_warning(capture: &mut CaptureState, warning: CaptureWarning, on: bool) -> bool {
    let had = capture.warnings.contains(&warning);
    if on && !had {
        capture.warnings.push(warning);
    } else if !on {
        capture.warnings.retain(|other| *other != warning);
    }
    had != on
}

/// The bridge's error codes (`KNOWN_ERROR_CODES`) for a failed start.
fn start_error(failure: &StartError) -> ErrorBody {
    error(match failure {
        StartError::Capture(SourceKind::Mic, CaptureError::PermissionDenied) => "microphone_denied",
        StartError::Capture(SourceKind::System, CaptureError::PermissionDenied) => {
            "system_audio_denied"
        }
        StartError::Capture(..) | StartError::Output(_) => "device_error",
        StartError::Unauthorized => "unauthorized",
        StartError::TooManySessions => "too_many_sessions",
        StartError::Server(code) => match code.as_str() {
            "unreachable" | "connect_timeout" | "start_timeout" | "socket_closed"
            | "send_failed" => "server_unreachable",
            "session_lost" => "not_found",
            other if other.starts_with("http_5") => "server_unreachable",
            other => other,
        },
        StartError::InvalidConfig(_) | StartError::Pipeline(_) | StartError::Cancelled => {
            "internal"
        }
    })
}

/// What to tell the person when a session ends that they did not stop.
fn end_error(cause: StopCause) -> Option<ErrorBody> {
    Some(error(match cause {
        StopCause::Requested(_) => return None,
        StopCause::ServerStopped => "session_stopped",
        StopCause::Replaced => "replaced",
        StopCause::SessionLost => "not_found",
        StopCause::Unauthorized => "unauthorized",
        StopCause::ConnectionLost => "server_unreachable",
    }))
}

impl Controller {
    pub fn new(
        engine: Box<dyn Engine>,
        vault: Box<dyn Vault>,
        sink: Box<dyn Sink>,
        version: impl Into<String>,
        settings: Box<dyn Settings>,
        servers: Servers,
    ) -> Arc<Self> {
        let ear = Arc::new(AtomicBool::new(settings.say_asked_words()));
        Arc::new(Self {
            servers,
            settings,
            ear,
            state: Mutex::new(State::default()),
            ended: Condvar::new(),
            engine,
            vault,
            sink,
            version: version.into(),
        })
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The state, with the keychain read once. A keychain that cannot be read counts as signed
    /// out and is tried again next time.
    fn with_credentials(&self) -> MutexGuard<'_, State> {
        if self.lock().credentials.is_none() {
            // Outside the lock: the system may ask the person to unlock the keychain.
            if let Ok(loaded) = self.vault.load() {
                self.lock().credentials.get_or_insert(loaded);
            }
        }
        self.lock()
    }

    fn emit_capture(&self, state: &State) {
        self.sink.emit(UiEvent::Capture(state.capture.clone()));
    }

    pub fn status(&self) -> ShellStatus {
        let state = self.with_credentials();
        let credentials = state.credentials.as_ref().and_then(Option::as_ref);
        ShellStatus {
            signed_in: credentials.is_some(),
            server_url: credentials.map(|c| c.server_url.clone()),
            capture: state.capture.clone(),
            call: state.call.as_ref().map(detected),
            say_asked_words: self.ear.load(Ordering::SeqCst),
            screen_sharing: state.screen_sharing,
            finds_server: self.servers.builtin.is_some(),
        }
    }

    /// The person's switch. It holds from now, also in a running meeting.
    pub fn set_say_asked_words(&self, request: EarRequest) -> Result<(), ErrorBody> {
        // Off takes effect whether or not it can be kept.
        if !request.on {
            self.ear.store(false, Ordering::SeqCst);
        }
        self.settings
            .set_say_asked_words(request.on)
            .map_err(|_| error("internal"))?;
        self.ear.store(request.on, Ordering::SeqCst);
        Ok(())
    }

    /// The person's "I'm sharing my screen" switch (D-135), from the panel or the tray.
    pub fn set_screen_sharing(&self, on: bool) {
        let mut state = self.lock();
        self.switch_screen_sharing(&mut state, on);
    }

    pub fn screen_sharing(&self) -> bool {
        self.lock().screen_sharing
    }

    fn switch_screen_sharing(&self, state: &mut State, on: bool) {
        if state.screen_sharing != on {
            state.screen_sharing = on;
            self.sink.emit(UiEvent::ScreenSharing(on));
        }
    }

    /// Whether the phase is anything but idle: the "Ignis on" indicator must show.
    pub fn is_on(&self) -> bool {
        self.lock().session.is_some()
    }

    pub fn sign_in(&self, request: SignInRequest) -> Result<(), ErrorBody> {
        let typed = request.server_url.trim();
        let server_url = if typed.is_empty() {
            self.server_for_code(request.email.as_deref().unwrap_or_default().trim())?
        } else {
            typed.to_owned()
        };
        let mut credentials = Credentials {
            server_url,
            token: request.token.trim().to_owned(),
        };
        // The capture library's rule, so that a bad address is refused before the token is kept.
        if check_server_url(&credentials.server_url).is_err() {
            return Err(error("server_unreachable"));
        }
        if credentials.token.is_empty() {
            return Err(error("unauthorized"));
        }
        // The code of the sign-in email is not a session token: it is exchanged for one (D-044).
        if is_emailed_code(&credentials.token) {
            let body = json(&MagicLinkExchangeRequest {
                token: credentials.token.clone(),
            })?;
            let reply = self
                .engine
                .send(
                    &credentials.server_url,
                    None,
                    Verb::Post,
                    &["auth", "magic-link", "exchange"],
                    body,
                )
                .map_err(fetch_error)?;
            let session: AuthToken = parse(&reply)?;
            credentials.token = session.token;
        }
        // A session of an earlier sign-in does not outlive it.
        self.stop(StopReason::User);
        self.vault
            .save(&credentials)
            .map_err(|_| error("internal"))?;
        let mut state = self.lock();
        state.credentials = Some(Some(credentials));
        state.linked = None;
        Ok(())
    }

    /// Asks for a sign-in email (D-036). The reply says nothing about the address.
    pub fn request_sign_in_link(&self, request: SignInLinkRequest) -> Result<(), ErrorBody> {
        let email = request.email.trim().to_owned();
        let typed = request.server_url.trim();
        let server_url = if typed.is_empty() {
            self.server_for_link(&email)?
        } else {
            typed.to_owned()
        };
        if check_server_url(&server_url).is_err() {
            return Err(error("server_unreachable"));
        }
        let body = json(&MagicLinkRequest {
            email: email.clone(),
        })?;
        let path = ["auth", "magic-link"];
        self.engine
            .send(&server_url, None, Verb::Post, &path, body)
            .map_err(fetch_error)?;
        self.lock().linked = Some(Linked { email, server_url });
        Ok(())
    }

    fn builtin(&self) -> Result<String, ErrorBody> {
        let builtin = self.servers.builtin.clone();
        builtin.ok_or_else(|| error("server_needed"))
    }

    fn look_up(&self, email: &str) -> Option<Lookup> {
        let directory = self.servers.directory.as_ref()?;
        Some(self.engine.look_up(directory, domain_of(email)?))
    }

    /// Where to ask for a sign-in email: the directory's answer, else the built-in server.
    fn server_for_link(&self, email: &str) -> Result<String, ErrorBody> {
        let builtin = self.builtin()?;
        Ok(match self.look_up(email) {
            Some(Lookup::Found(url)) => url,
            _ => builtin,
        })
    }

    /// Where a pasted code goes when no address is typed. A code must not reach a server other
    /// than the one that made it, so nothing is guessed when the directory cannot be asked.
    fn server_for_code(&self, email: &str) -> Result<String, ErrorBody> {
        if let Some(linked) = &self.lock().linked {
            if email.is_empty() || email.eq_ignore_ascii_case(&linked.email) {
                return Ok(linked.server_url.clone());
            }
        }
        let builtin = self.builtin()?;
        if self.servers.directory.is_none() {
            return Ok(builtin);
        }
        match self.look_up(email) {
            Some(Lookup::Found(url)) => Ok(url),
            Some(Lookup::Unlisted) => Ok(builtin),
            Some(Lookup::Unavailable) => Err(error("server_unreachable")),
            None => Err(error("server_needed")),
        }
    }

    /// The person's own profile (D-036). Held nowhere here.
    pub fn me(&self) -> Result<Me, ErrorBody> {
        self.read(&["me"], &[])
    }

    /// Whether the person shares their words as text (D-069), for the chat notice (D-087).
    pub fn shared_transcript_consent(&self) -> Result<SharedTranscriptConsent, ErrorBody> {
        self.read(&["me", "consents", "shared_transcript"], &[])
    }

    pub fn update_me(&self, request: MeUpdateRequest) -> Result<Me, ErrorBody> {
        let body = json(&request)?;
        let Some(asked) = self.signed_in_as() else {
            return Err(error("unauthorized"));
        };
        let reply = self.engine.send(
            &asked.server_url,
            Some(&asked.token),
            Verb::Patch,
            &["me"],
            body,
        );
        self.answered(&asked, reply)
    }

    /// Stops capture, forgets the local token, then revokes it on the server best-effort.
    pub fn sign_out(&self) -> Result<(), ErrorBody> {
        // Out of reach first, so that no start can slip in while the session stops.
        let before = self.lock().credentials.replace(None);
        self.lock().linked = None;
        self.stop(StopReason::User);
        if self.vault.delete().is_err() {
            self.lock().credentials = before;
            return Err(error("internal"));
        }
        if let Some(Some(creds)) = before {
            let _ = self.engine.send(
                &creds.server_url,
                Some(&creds.token),
                Verb::Post,
                &["auth", "sign-out"],
                Vec::new(),
            );
        }
        Ok(())
    }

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

    /// The person's own words, newest first (13.5, D-012). Held nowhere here.
    pub fn words(&self, request: WordsRequest) -> Result<WordsPage, ErrorBody> {
        let state = request
            .state
            .and_then(|state| serde_json::to_value(state).ok());
        let mut query = Vec::new();
        if let Some(state) = state.as_ref().and_then(|value| value.as_str()) {
            query.push(("state", state));
        }
        if let Some(cursor) = &request.cursor {
            query.push(("cursor", cursor.as_str()));
        }
        self.read(&["me", "words"], &query)
    }

    pub fn reports(&self, request: ReportsRequest) -> Result<ReportsPage, ErrorBody> {
        let query: Vec<_> = request
            .cursor
            .iter()
            .map(|cursor| ("cursor", cursor.as_str()))
            .collect();
        self.read(&["me", "reports"], &query)
    }

    pub fn report(&self, request: ReportRequest) -> Result<Report, ErrorBody> {
        let id = request.report_id.as_str();
        // An id is one path segment; `.` and `..` would name another path.
        let plain = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
        if id.is_empty() || !id.chars().all(plain) {
            return Err(error("not_found"));
        }
        self.read(&["me", "reports", id], &[])
    }

    /// When the person's next meeting starts (D-136): a time only.
    pub fn next_meeting(&self) -> Result<NextMeeting, ErrorBody> {
        self.read(&["me", "next-meeting"], &[])
    }

    /// This week's digest.
    pub fn digest(&self) -> Result<Digest, ErrorBody> {
        self.read(&["me", "digest"], &[])
    }

    fn signed_in_as(&self) -> Option<Credentials> {
        self.with_credentials().credentials.clone().flatten()
    }

    /// A read with the token, which stays on this side. A reply that arrives after a sign-out, or
    /// after another sign-in, is not handed on.
    fn read<T: DeserializeOwned>(
        &self,
        segments: &[&str],
        query: &[(&str, &str)],
    ) -> Result<T, ErrorBody> {
        let Some(asked) = self.signed_in_as() else {
            return Err(error("unauthorized"));
        };
        let reply = self
            .engine
            .fetch(&asked.server_url, &asked.token, segments, query);
        self.answered(&asked, reply)
    }

    /// What came back for the sign-in that asked, if it is still the one.
    fn answered<T: DeserializeOwned>(
        &self,
        asked: &Credentials,
        reply: Result<Vec<u8>, FetchError>,
    ) -> Result<T, ErrorBody> {
        if self
            .signed_in_as()
            .is_none_or(|now| now.token != asked.token)
        {
            return Err(error("unauthorized"));
        }
        parse(&reply.map_err(fetch_error)?)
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
    fn finish(&self, id: u64) {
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
    fn end(&self, id: u64, failure: Option<ErrorBody>) {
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

    /// True when there is nothing more to hear from this session. Never logs an event: it may
    /// hold what was said.
    fn on_session_event(&self, id: u64, event: Event) -> bool {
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

/// The email carries 32 random bytes in base64url, without a dot; a session token has one.
fn is_emailed_code(code: &str) -> bool {
    code.len() == 43
        && code
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn json<T: Serialize>(body: &T) -> Result<Vec<u8>, ErrorBody> {
    serde_json::to_vec(body).map_err(|_| error("internal"))
}

fn parse<T: DeserializeOwned>(reply: &[u8]) -> Result<T, ErrorBody> {
    serde_json::from_slice(reply).map_err(|_| error("internal"))
}

fn fetch_error(failure: FetchError) -> ErrorBody {
    error(match failure {
        FetchError::Unauthorized => "unauthorized",
        FetchError::Forbidden => "forbidden",
        FetchError::NotFound => "not_found",
        FetchError::RateLimited => "rate_limited",
        FetchError::Unreachable => "server_unreachable",
        FetchError::Rejected => "internal",
    })
}

#[cfg(test)]
mod tests;
