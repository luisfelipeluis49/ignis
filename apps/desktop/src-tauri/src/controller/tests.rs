//! The bridge's guarantees against fakes: no devices, server or keychain. The capture library's
//! own tests prove that no audio leaves outside a session.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::time::{Duration, Instant};

use ignis_capture::contracts::FeedbackVerdict;
use ignis_capture::platform::{CallAppKind, SourceKind};
use ignis_capture::Event;
use serde_json::{json, Value};

use super::*;
use crate::engine::Started;
use crate::settings::{Marker, Settings};
use crate::ui::names;
use crate::vault::VaultError;

const TOKEN: &str = "secret-token";

/// What happened, in order, across the fakes.
#[derive(Clone, Default)]
struct Log(Arc<Mutex<Vec<String>>>);

impl Log {
    fn push(&self, entry: impl Into<String>) {
        self.0.lock().unwrap().push(entry.into());
    }

    fn all(&self) -> Vec<String> {
        self.0.lock().unwrap().clone()
    }

    fn wait_for(&self, entry: &str) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while !self.all().iter().any(|e| e == entry) {
            assert!(
                Instant::now() < deadline,
                "no {entry:?} in {:?}",
                self.all()
            );
            thread::sleep(Duration::from_millis(2));
        }
    }

    fn position(&self, entry: &str) -> usize {
        let all = self.all();
        all.iter()
            .position(|e| e == entry)
            .unwrap_or_else(|| panic!("no {entry:?} in {all:?}"))
    }

    fn clear(&self) {
        self.0.lock().unwrap().clear();
    }
}

fn words(values: &[impl serde::Serialize]) -> String {
    values
        .iter()
        .map(|v| {
            serde_json::to_value(v)
                .unwrap()
                .as_str()
                .unwrap()
                .to_owned()
        })
        .collect::<Vec<_>>()
        .join(",")
}

struct LogSink(Log);

impl Sink for LogSink {
    fn emit(&self, event: UiEvent) {
        self.0.push(match event {
            UiEvent::Capture(c) => format!(
                "capture{} {} [{}] [{}]",
                if c.practice { " practice" } else { "" },
                words(&[c.phase]),
                words(&c.sources),
                words(&c.warnings)
            ),
            UiEvent::Line(line) => format!("line {}", line.segment_id),
            UiEvent::Error(failure) => format!("error {}", failure.code),
            UiEvent::CallDetected(call) => format!("call detected {}", call.app.unwrap()),
            UiEvent::CallEnded => "call ended".into(),
            UiEvent::StoppedByPerson => "stopped by person".into(),
            UiEvent::Card(card) => format!("card {}", card.payload.intervention_id),
            UiEvent::CardCleared(cleared) => format!("card cleared {}", cleared.intervention_id),
            UiEvent::Suggestion(s) => format!("suggestion {}", s.payload.intervention_id),
            UiEvent::Speaking(speaking) => format!("speaking {speaking}"),
            UiEvent::ScreenSharing(on) => format!("screen sharing {on}"),
        });
    }
}

#[derive(Clone, Default)]
struct MemoryVault {
    log: Log,
    stored: Arc<Mutex<Option<Credentials>>>,
    broken: Arc<AtomicBool>,
}

impl MemoryVault {
    fn check(&self) -> Result<(), VaultError> {
        if self.broken.load(Ordering::SeqCst) {
            Err(VaultError)
        } else {
            Ok(())
        }
    }
}

impl Vault for MemoryVault {
    fn load(&self) -> Result<Option<Credentials>, VaultError> {
        self.check()?;
        Ok(self.stored.lock().unwrap().clone())
    }

    fn save(&self, credentials: &Credentials) -> Result<(), VaultError> {
        self.check()?;
        *self.stored.lock().unwrap() = Some(credentials.clone());
        Ok(())
    }

    fn delete(&self) -> Result<(), VaultError> {
        self.check()?;
        self.log.push("token deleted");
        *self.stored.lock().unwrap() = None;
        Ok(())
    }
}

enum Plan {
    Succeed,
    /// Succeeds, having already said these.
    Warn(Vec<Warning>),
    Fail(StartError),
    /// Pending until cancelled.
    Hang,
    /// Pending until cancelled, and then succeeds anyway: the stop came too late for the library.
    HangThenSucceed,
}

#[derive(Default)]
struct Script {
    /// The settings of the last start: what the capture library was given.
    config: Mutex<Option<SessionConfig>>,
    /// What the next reads answer, in order.
    replies: Mutex<Vec<Result<Vec<u8>, FetchError>>>,
    /// Signs out while a read is in flight.
    sign_out_during_read: Mutex<Option<Arc<Controller>>>,
    /// Optional scripted reply for POST /auth/sign-out.
    sign_out_reply: Mutex<Option<Result<Vec<u8>, FetchError>>>,
    /// What the directory answers next.
    lookups: Mutex<Vec<Lookup>>,
    plan: Mutex<Option<Plan>>,
    events: Mutex<Option<Sender<Event>>>,
}

struct FakeEngine {
    log: Log,
    script: Arc<Script>,
}

struct FakeAttempt {
    log: Log,
    script: Arc<Script>,
    cancelled: (Mutex<Sender<()>>, Mutex<Receiver<()>>),
}

struct FakeRunning(Log);

impl Running for FakeRunning {
    fn stop(&self, reason: StopReason) {
        thread::sleep(Duration::from_millis(20));
        self.0.push(format!("stopped {}", reason.as_str()));
    }

    fn feedback(&self, intervention_id: String, verdict: FeedbackVerdict) -> bool {
        let verdict = words(&[verdict]);
        self.0.push(format!("feedback {intervention_id} {verdict}"));
        true
    }
}

impl Engine for FakeEngine {
    fn attempt(&self) -> Arc<dyn Attempt> {
        let (cancel, cancelled) = channel();
        Arc::new(FakeAttempt {
            log: self.log.clone(),
            script: self.script.clone(),
            cancelled: (Mutex::new(cancel), Mutex::new(cancelled)),
        })
    }

    fn default_output_device(&self) -> Option<String> {
        Some("speakers".into())
    }

    fn look_up(&self, _: &Directory, domain: &str) -> Lookup {
        self.log.push(format!("look up {domain}"));
        self.script.lookups.lock().unwrap().remove(0)
    }

    fn fetch(
        &self,
        server_url: &str,
        token: &str,
        segments: &[&str],
        query: &[(&str, &str)],
    ) -> Result<Vec<u8>, FetchError> {
        assert_eq!((server_url, token), ("https://api.example.test", TOKEN));
        let query: Vec<_> = query.iter().map(|(k, v)| format!("{k}={v}")).collect();
        self.log
            .push(format!("get {} {}", segments.join("/"), query.join("&")));
        let signing_out = self.script.sign_out_during_read.lock().unwrap().take();
        if let Some(controller) = signing_out {
            controller.sign_out().unwrap();
        }
        self.script.replies.lock().unwrap().remove(0)
    }

    fn send(
        &self,
        server_url: &str,
        token: Option<&str>,
        verb: Verb,
        segments: &[&str],
        json: Vec<u8>,
    ) -> Result<Vec<u8>, FetchError> {
        self.log.push(format!(
            "{verb:?} {server_url} {} token={} {}",
            segments.join("/"),
            token.unwrap_or("none"),
            String::from_utf8(json).unwrap()
        ));
        if segments == ["auth", "sign-out"] {
            return self
                .script
                .sign_out_reply
                .lock()
                .unwrap()
                .take()
                .unwrap_or_else(|| Ok(Vec::new()));
        }
        self.script.replies.lock().unwrap().remove(0)
    }
}

impl Attempt for FakeAttempt {
    fn start(
        &self,
        config: SessionConfig,
        sources: &[SourceKind],
        output_device: Option<String>,
    ) -> Result<Started, StartError> {
        let practice = config.mode == SessionMode::Practice;
        *self.script.config.lock().unwrap() = Some(config);
        self.log.push(format!(
            "start{} [{}] on {}",
            if practice { " practice" } else { "" },
            words(sources),
            output_device.as_deref().unwrap_or("default")
        ));
        let plan = self.script.plan.lock().unwrap().take();
        let mut warnings = Vec::new();
        match plan.unwrap_or(Plan::Succeed) {
            Plan::Succeed => {}
            Plan::Warn(list) => warnings = list,
            Plan::Fail(failure) => return Err(failure),
            Plan::Hang => {
                self.cancelled.1.lock().unwrap().recv().unwrap();
                return Err(StartError::Cancelled);
            }
            Plan::HangThenSucceed => self.cancelled.1.lock().unwrap().recv().unwrap(),
        }
        let (send, events) = channel();
        for warning in warnings {
            send.send(Event::Warning(warning)).unwrap();
        }
        *self.script.events.lock().unwrap() = Some(send);
        Ok((Arc::new(FakeRunning(self.log.clone())), events))
    }

    fn cancel(&self, reason: StopReason) {
        self.log.push(format!("cancel {}", reason.as_str()));
        let _ = self.cancelled.0.lock().unwrap().send(());
    }
}

#[derive(Clone, Default)]
struct MemoryEar(Arc<AtomicBool>);

impl Settings for MemoryEar {
    fn say_asked_words(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }

    fn set_say_asked_words(&self, on: bool) -> std::io::Result<()> {
        self.0.store(on, Ordering::SeqCst);
        Ok(())
    }
}

struct Rig {
    ear: MemoryEar,
    controller: Arc<Controller>,
    log: Log,
    script: Arc<Script>,
    vault: MemoryVault,
}

impl Rig {
    fn signed_out() -> Self {
        Self::built_with(Servers::default())
    }

    fn built_with(servers: Servers) -> Self {
        let log = Log::default();
        let script = Arc::new(Script::default());
        let vault = MemoryVault {
            log: log.clone(),
            ..MemoryVault::default()
        };
        let ear = MemoryEar::default();
        let controller = Controller::new(
            Box::new(FakeEngine {
                log: log.clone(),
                script: script.clone(),
            }),
            Box::new(vault.clone()),
            Box::new(LogSink(log.clone())),
            "0.1.0",
            Box::new(ear.clone()),
            servers,
        );
        Self {
            ear,
            controller,
            log,
            script,
            vault,
        }
    }

    fn new() -> Self {
        let rig = Self::signed_out();
        rig.controller
            .sign_in(sign_in_request("https://api.example.test"))
            .unwrap();
        rig
    }

    fn plan(&self, plan: Plan) {
        *self.script.plan.lock().unwrap() = Some(plan);
    }

    fn start(&self, sources: &[AudioSource]) -> Result<(), String> {
        self.controller
            .start(StartRequest {
                sources: sources.to_vec(),
            })
            .map_err(|failure| failure.code)
    }

    fn start_both(&self) {
        self.start(&[AudioSource::Mic, AudioSource::System])
            .unwrap();
    }

    fn say(&self, event: Event) {
        let events = self.script.events.lock().unwrap();
        events.as_ref().unwrap().send(event).unwrap();
    }

    fn phase(&self) -> CapturePhase {
        self.controller.status().capture.phase
    }
}

fn sign_in_request(url: &str) -> SignInRequest {
    SignInRequest {
        server_url: url.into(),
        token: format!(" {TOKEN}\n"),
        email: None,
    }
}

fn zoom(output: Option<&str>) -> CallApp {
    CallApp {
        kind: CallAppKind::Zoom,
        process_id: 1,
        output_device: output.map(str::to_owned),
    }
}

fn server_event(value: Value) -> Event {
    Event::Server(Box::new(serde_json::from_value(value).unwrap()))
}

fn line_event() -> Event {
    server_event(
        serde_json::from_str(include_str!(
            "../../../../../packages/contracts/examples/events/transcript.line.json"
        ))
        .unwrap(),
    )
}

fn example(json: &str) -> Event {
    server_event(serde_json::from_str(json).unwrap())
}

#[test]
fn cards_reach_the_webview_and_feedback_goes_only_to_a_running_session() {
    let rig = Rig::new();
    let feedback = || {
        rig.controller
            .feedback(FeedbackRequest {
                intervention_id: "int_015".into(),
                verdict: FeedbackVerdict::Dismissed,
            })
            .map_err(|failure| failure.code)
    };
    assert_eq!(feedback(), Err("not_ready".into()));

    rig.start_both();
    rig.say(example(include_str!(
        "../../../../../packages/contracts/examples/events/card.shown.json"
    )));
    rig.say(example(include_str!(
        "../../../../../packages/contracts/examples/events/suggestion.shown.json"
    )));
    rig.say(example(include_str!(
        "../../../../../packages/contracts/examples/events/card.cleared.json"
    )));
    rig.log.wait_for("card cleared int_015");
    assert!(rig.log.position("card int_015") < rig.log.position("suggestion int_016"));
    assert_eq!(feedback(), Ok(()));
    rig.log.wait_for("feedback int_015 dismissed");

    rig.controller.stop(StopReason::User);
    assert_eq!(feedback(), Err("not_ready".into()));
}

const ACTIVE_BOTH: &str = "capture active [mic,system] []";
const STARTING_BOTH: &str = "capture starting [mic,system] []";
const STOPPING_BOTH: &str = "capture stopping [mic,system] []";
const IDLE: &str = "capture idle [] []";

#[test]
fn starting_is_said_before_any_device_opens_and_idle_only_after_the_release() {
    let rig = Rig::new();
    rig.start_both();
    assert_eq!(
        rig.log.all(),
        [STARTING_BOTH, "start [mic,system] on default", ACTIVE_BOTH]
    );
    assert!(rig.controller.is_on());

    rig.log.clear();
    rig.controller.stop(StopReason::User);
    assert_eq!(
        rig.log.all(),
        [
            "stopped by person",
            STOPPING_BOTH,
            "cancel user",
            "stopped user",
            IDLE
        ]
    );
    assert!(!rig.controller.is_on());
}

#[test]
fn stop_does_nothing_when_idle_and_a_second_start_is_refused() {
    let rig = Rig::new();
    rig.controller.stop(StopReason::User);
    assert_eq!(rig.log.all(), Vec::<String>::new());

    rig.start_both();
    assert_eq!(rig.start(&[AudioSource::Mic]), Err("not_ready".into()));
    assert_eq!(rig.phase(), CapturePhase::Active);
}

#[test]
fn two_stops_at_once_both_return_only_when_it_is_over() {
    let rig = Rig::new();
    rig.start_both();
    let others: Vec<_> = (0..3)
        .map(|_| {
            let controller = rig.controller.clone();
            let log = rig.log.clone();
            thread::spawn(move || {
                controller.stop(StopReason::User);
                assert!(log.all().iter().any(|e| e == IDLE));
            })
        })
        .collect();
    for other in others {
        other.join().unwrap();
    }
    assert_eq!(rig.log.all().iter().filter(|e| *e == IDLE).count(), 1);
    assert_eq!(
        rig.log
            .all()
            .iter()
            .filter(|e| *e == "stopped user")
            .count(),
        1
    );
}

#[test]
fn stop_while_starting_cancels_and_the_start_does_not_fail() {
    for plan in [Plan::Hang, Plan::HangThenSucceed] {
        let succeeds = matches!(plan, Plan::HangThenSucceed);
        let rig = Rig::new();
        rig.plan(plan);
        let controller = rig.controller.clone();
        let starting = thread::spawn(move || {
            controller.start(StartRequest {
                sources: vec![AudioSource::Mic],
            })
        });
        rig.log.wait_for("start [mic] on default");
        rig.controller.stop(StopReason::User);
        assert_eq!(rig.phase(), CapturePhase::Idle);
        assert!(starting.join().unwrap().is_ok());
        let log = rig.log.all();
        assert!(!log.iter().any(|e| e.starts_with("capture active")));
        assert!(!log.iter().any(|e| e.starts_with("error")));
        if succeeds {
            assert!(rig.log.position("stopped user") < rig.log.position(IDLE));
        }
    }
}

#[test]
fn nothing_but_start_ever_starts() {
    let rig = Rig::new();
    rig.controller
        .on_call(CallEvent::Started(zoom(Some("speakers"))));
    rig.controller
        .on_call(CallEvent::OutputChanged(zoom(Some("headset"))));
    let status = rig.controller.status();
    assert_eq!(
        status.call,
        Some(DetectedCall {
            app: Some("Zoom".into())
        })
    );
    assert_eq!(status.capture.phase, CapturePhase::Idle);
    rig.controller.on_call(CallEvent::Ended);
    assert_eq!(rig.log.all(), ["call detected Zoom", "call ended"]);
    assert!(rig.controller.status().call.is_none());
}

#[test]
fn a_call_end_stops_capture_and_then_says_so() {
    let rig = Rig::new();
    rig.controller
        .on_call(CallEvent::Started(zoom(Some("speakers"))));
    rig.start_both();
    rig.log.clear();
    rig.controller.on_call(CallEvent::Ended);
    assert_eq!(
        rig.log.all(),
        [
            STOPPING_BOTH,
            "cancel call_ended",
            "stopped call_ended",
            IDLE,
            "call ended"
        ]
    );
}

/// The tray's Stop is `stop(User)` too. A call end alone never says it (the test above).
#[test]
fn the_persons_stop_is_said_once_and_before_the_call_end() {
    let rig = Rig::new();
    rig.controller.on_call(CallEvent::Started(zoom(None)));
    rig.start_both();
    rig.controller.stop(StopReason::User);
    rig.controller.stop(StopReason::User);
    rig.controller.on_call(CallEvent::Ended);
    let said = rig.log.all();
    assert_eq!(said.iter().filter(|e| *e == "stopped by person").count(), 1);
    assert!(rig.log.position("stopped by person") < rig.log.position("call ended"));
}

#[test]
fn a_call_end_while_starting_stops_it_too() {
    let rig = Rig::new();
    rig.controller.on_call(CallEvent::Started(zoom(None)));
    rig.plan(Plan::Hang);
    let controller = rig.controller.clone();
    let starting = thread::spawn(move || {
        controller.start(StartRequest {
            sources: vec![AudioSource::Mic],
        })
    });
    rig.log.wait_for("start [mic] on default");
    rig.controller.on_call(CallEvent::Ended);
    assert!(starting.join().unwrap().is_ok());
    assert!(rig.log.position(IDLE) < rig.log.position("call ended"));
}

#[test]
fn the_system_audio_follows_the_call_or_warns() {
    // Followed.
    let rig = Rig::new();
    rig.controller
        .on_call(CallEvent::Started(zoom(Some("headset"))));
    rig.start_both();
    rig.log.wait_for("start [mic,system] on headset");
    assert!(rig.controller.status().capture.warnings.is_empty());
    // It moves, and comes back.
    rig.controller
        .on_call(CallEvent::OutputChanged(zoom(Some("speakers"))));
    assert_eq!(
        rig.controller.status().capture.warnings,
        [CaptureWarning::OutputDeviceMismatch]
    );
    rig.controller
        .on_call(CallEvent::OutputChanged(zoom(Some("headset"))));
    assert!(rig.controller.status().capture.warnings.is_empty());

    // The operating system does not say where the call plays.
    let rig = Rig::new();
    rig.controller.on_call(CallEvent::Started(zoom(None)));
    rig.start_both();
    assert_eq!(
        rig.controller.status().capture.warnings,
        [CaptureWarning::OutputDeviceMismatch]
    );

    // Microphone only: there is no other side to miss.
    let rig = Rig::new();
    rig.controller.on_call(CallEvent::Started(zoom(None)));
    rig.start(&[AudioSource::Mic]).unwrap();
    assert!(rig.controller.status().capture.warnings.is_empty());

    // Captured from the default device, which the call then leaves.
    let rig = Rig::new();
    rig.start_both();
    rig.controller
        .on_call(CallEvent::Started(zoom(Some("speakers"))));
    assert!(rig.controller.status().capture.warnings.is_empty());
    rig.controller
        .on_call(CallEvent::OutputChanged(zoom(Some("headset"))));
    assert_eq!(
        rig.controller.status().capture.warnings,
        [CaptureWarning::OutputDeviceMismatch]
    );
}

#[test]
fn what_the_session_says_reaches_the_webview() {
    let rig = Rig::new();
    rig.plan(Plan::Warn(vec![
        Warning::NoEchoCancellation,
        Warning::SystemAudioUnavailable(CaptureError::PermissionDenied),
    ]));
    rig.start_both();
    rig.log
        .wait_for("capture active [mic] [use_headphones,system_audio_unavailable]");
    rig.log.wait_for("error system_audio_denied");

    rig.say(Event::Connection(ConnectionState::Reconnecting));
    rig.log
        .wait_for("capture active [mic] [use_headphones,system_audio_unavailable,reconnecting]");
    rig.log.clear();
    rig.say(Event::Connection(ConnectionState::Connected));
    rig.log
        .wait_for("capture active [mic] [use_headphones,system_audio_unavailable]");

    rig.say(line_event());
    rig.say(server_event(json!({
        "v": "1.0", "event_id": "evt_1", "seq": 3, "type": "error", "session_id": "ses_1",
        "at": "2026-11-24T16:00:04.700Z",
        "payload": { "code": "asr_unavailable", "message": "x" }
    })));
    rig.say(Event::Warning(Warning::CaptureLost(SourceKind::Mic)));
    rig.log.wait_for("error asr_unavailable");
    rig.log.wait_for("error device_error");
    assert!(rig.log.all().iter().any(|e| e.starts_with("line seg_")));
    // None of this stopped it.
    assert_eq!(rig.phase(), CapturePhase::Active);
}

#[test]
fn silent_system_audio_says_how_to_allow_it_and_keeps_capturing() {
    let rig = Rig::new();
    rig.start_both();
    rig.say(Event::Warning(Warning::SystemAudioSilent));
    rig.log.wait_for("error system_audio_denied");
    // The badge stays truthful: system audio is still being captured.
    let capture = rig.controller.status().capture;
    assert_eq!(capture.phase, CapturePhase::Active);
    assert_eq!(capture.sources, [AudioSource::Mic, AudioSource::System]);
    assert!(!capture
        .warnings
        .contains(&CaptureWarning::SystemAudioUnavailable));
}

#[test]
fn a_session_that_ends_by_itself_goes_idle_and_says_why() {
    for (cause, code) in [
        (StopCause::ConnectionLost, "server_unreachable"),
        (StopCause::Unauthorized, "unauthorized"),
        (StopCause::SessionLost, "not_found"),
        (StopCause::ServerStopped, "session_stopped"),
        (StopCause::Replaced, "replaced"),
    ] {
        let rig = Rig::new();
        rig.start_both();
        rig.say(Event::Stopped(cause));
        let error = format!("error {code}");
        rig.log.wait_for(&error);
        assert!(rig.log.position(IDLE) < rig.log.position(&error));
        assert_eq!(rig.phase(), CapturePhase::Idle);
        // And the next start works.
        rig.start_both();
    }
}

#[test]
fn a_failed_start_goes_idle_with_a_code_the_ui_knows() {
    let server = |code: &str| StartError::Server(code.into());
    for (failure, code) in [
        (
            StartError::Capture(SourceKind::Mic, CaptureError::PermissionDenied),
            "microphone_denied",
        ),
        (
            StartError::Capture(SourceKind::System, CaptureError::PermissionDenied),
            "system_audio_denied",
        ),
        (
            StartError::Capture(SourceKind::Mic, CaptureError::NoDevice),
            "device_error",
        ),
        (StartError::Unauthorized, "unauthorized"),
        (StartError::TooManySessions, "too_many_sessions"),
        (server("unreachable"), "server_unreachable"),
        (server("connect_timeout"), "server_unreachable"),
        (server("start_timeout"), "server_unreachable"),
        (server("http_503"), "server_unreachable"),
        (server("asr_unavailable"), "asr_unavailable"),
        (StartError::Pipeline("x".into()), "internal"),
    ] {
        let rig = Rig::new();
        rig.plan(Plan::Fail(failure));
        assert_eq!(rig.start(&[AudioSource::Mic]), Err(code.into()));
        assert_eq!(rig.phase(), CapturePhase::Idle);
        assert_eq!(rig.log.all().last().unwrap(), IDLE);
    }
}

#[test]
fn start_needs_a_sign_in_and_the_microphone() {
    let rig = Rig::signed_out();
    assert_eq!(rig.start(&[AudioSource::Mic]), Err("unauthorized".into()));
    assert!(rig.log.all().is_empty());
    let rig = Rig::new();
    assert_eq!(rig.start(&[AudioSource::System]), Err("internal".into()));
    assert!(rig.log.all().is_empty());
}

#[test]
fn sign_in_keeps_the_token_in_the_vault_and_refuses_a_weak_server() {
    let rig = Rig::signed_out();
    for bad in [
        "http://api.example.test",
        "http://localhost.example.test",
        "ws://localhost",
        "api.example.test",
        "",
    ] {
        assert!(
            rig.controller.sign_in(sign_in_request(bad)).is_err(),
            "{bad}"
        );
        assert!(rig.vault.stored.lock().unwrap().is_none());
    }
    for good in [
        "http://127.0.0.1:8080",
        "http://localhost:8080",
        "https://x.test",
    ] {
        rig.controller.sign_in(sign_in_request(good)).unwrap();
    }
    assert_eq!(
        rig.vault.stored.lock().unwrap().as_ref().unwrap().token,
        TOKEN
    );
    let status = serde_json::to_string(&rig.controller.status()).unwrap();
    assert!(status.contains("\"signed_in\":true") && status.contains("https://x.test"));
    assert!(!status.contains(TOKEN));
}

#[test]
fn the_code_of_the_sign_in_email_is_exchanged_for_a_session_token() {
    let rig = Rig::signed_out();
    // The shape of 32 random bytes in base64url.
    let code = "a".repeat(40) + "-_9";
    let request = || SignInRequest {
        server_url: "https://x.test".into(),
        token: format!(" {code}\n"),
        email: None,
    };
    let replies = &rig.script.replies;
    replies.lock().unwrap().push(Err(FetchError::Unauthorized));
    let refused = rig.controller.sign_in(request()).unwrap_err();
    assert_eq!(refused.code, "unauthorized");
    assert!(rig.vault.stored.lock().unwrap().is_none());

    replies.lock().unwrap().push(Ok(
        br#"{"token":"body.mac","expires_at":"2026-11-27T00:00:00.000Z"}"#.to_vec(),
    ));
    rig.controller.sign_in(request()).unwrap();
    assert_eq!(
        rig.vault.stored.lock().unwrap().as_ref().unwrap().token,
        "body.mac"
    );
    assert_eq!(
        rig.log.all().last().unwrap(),
        &format!(
            "Post https://x.test auth/magic-link/exchange token=none {{\"token\":\"{code}\"}}"
        )
    );
}

#[test]
fn a_sign_in_link_and_the_profile_go_through_the_shell() {
    let rig = Rig::signed_out();
    let replies = &rig.script.replies;
    let link = |url: &str| SignInLinkRequest {
        server_url: url.into(),
        email: " ana@example.test ".into(),
    };
    assert!(rig
        .controller
        .request_sign_in_link(link("http://api.example.test"))
        .is_err());
    assert!(rig.log.all().is_empty());
    replies.lock().unwrap().push(Ok(b"{}".to_vec()));
    rig.controller
        .request_sign_in_link(link("https://x.test"))
        .unwrap();
    assert_eq!(
        rig.log.all().last().unwrap(),
        "Post https://x.test auth/magic-link token=none {\"email\":\"ana@example.test\"}"
    );
    replies.lock().unwrap().push(Err(FetchError::RateLimited));
    let slow_down = rig
        .controller
        .request_sign_in_link(link("https://x.test"))
        .unwrap_err();
    assert_eq!(slow_down.code, "rate_limited");

    let signed_out = rig.controller.update_me(MeUpdateRequest::default());
    assert_eq!(signed_out.unwrap_err().code, "unauthorized");
    rig.controller
        .sign_in(sign_in_request("https://x.test"))
        .unwrap();
    replies.lock().unwrap().push(Err(FetchError::Forbidden));
    let change = MeUpdateRequest {
        display_name: Some("Ana".into()),
        ..Default::default()
    };
    assert_eq!(
        rig.controller.update_me(change).unwrap_err().code,
        "forbidden"
    );
    assert_eq!(
        rig.log.all().last().unwrap(),
        &format!("Patch https://x.test me token={TOKEN} {{\"display_name\":\"Ana\"}}")
    );
}

#[test]
fn reads_whether_the_person_shares_their_words() {
    let rig = Rig::signed_out();
    let signed_out = rig.controller.shared_transcript_consent();
    assert_eq!(signed_out.unwrap_err().code, "unauthorized");
}

#[test]
fn without_a_keychain_signing_in_fails() {
    let rig = Rig::signed_out();
    rig.vault.broken.store(true, Ordering::SeqCst);
    assert!(!rig.controller.status().signed_in);
    let failed = rig.controller.sign_in(sign_in_request("https://x.test"));
    assert_eq!(failed.unwrap_err().code, "internal");
    assert!(!rig.controller.status().signed_in);
}

#[test]
fn sign_out_stops_and_then_forgets_the_token() {
    let rig = Rig::new();
    rig.start_both();
    rig.controller.sign_out().unwrap();
    assert!(rig.log.position(IDLE) < rig.log.position("token deleted"));
    assert!(
        rig.log.position("token deleted")
            < rig
                .log
                .position(&format!("Post https://api.example.test auth/sign-out token={TOKEN} "))
    );
    assert!(rig.vault.stored.lock().unwrap().is_none());
    assert!(!rig.controller.status().signed_in);
    assert_eq!(rig.start(&[AudioSource::Mic]), Err("unauthorized".into()));

    let offline = Rig::new();
    *offline.script.sign_out_reply.lock().unwrap() = Some(Err(FetchError::Unreachable));
    offline.controller.sign_out().unwrap();
    assert!(!offline.controller.status().signed_in);
}

#[test]
fn a_token_that_cannot_be_deleted_is_reported() {
    let rig = Rig::new();
    rig.vault.broken.store(true, Ordering::SeqCst);
    assert_eq!(rig.controller.sign_out().unwrap_err().code, "internal");
    assert!(rig.controller.status().signed_in);
}

/// The names and shapes must be those of the webview's side of the bridge.
#[test]
fn the_shapes_are_the_bridges() {
    let webview = include_str!("../../../src/tauri-bridge.ts");
    for name in [
        names::CAPTURE,
        names::LINE,
        names::ERROR,
        names::CALL_DETECTED,
        names::CALL_ENDED,
        names::STOPPED_BY_PERSON,
        "sign_in",
        "sign_out",
        "start_session",
        "stop_session",
        "get_status",
        names::SPEAKING,
        "start_practice",
        "set_say_asked_words",
        names::SCREEN_SHARING,
        "set_screen_sharing",
    ] {
        assert!(webview.contains(&format!("\"{name}\"")), "{name}");
    }
    let rig = Rig::new();
    assert_eq!(
        serde_json::to_value(rig.controller.status()).unwrap(),
        json!({
            "signed_in": true,
            "server_url": "https://api.example.test",
            "capture": { "phase": "idle", "sources": [], "warnings": [], "practice": false },
            "call": null,
            "say_asked_words": false,
            "screen_sharing": false,
            "finds_server": false
        })
    );
    // As the webview sends it.
    let request: StartRequest =
        serde_json::from_value(json!({ "cross_language": true, "sources": ["mic", "system"] }))
            .unwrap();
    assert_eq!(request.sources, [AudioSource::Mic, AudioSource::System]);
}

const WORDS: &str = include_str!("../../../../../packages/contracts/examples/words-page.json");
const REPORTS: &str = include_str!("../../../../../packages/contracts/examples/reports-page.json");
const REPORT: &str = include_str!("../../../../../packages/contracts/examples/report.json");
const DIGEST: &str = include_str!("../../../../../packages/contracts/examples/digest.json");

fn reply(rig: &Rig, body: &str) {
    let mut replies = rig.script.replies.lock().unwrap();
    replies.push(Ok(body.as_bytes().to_vec()));
}

fn code<T>(result: Result<T, ErrorBody>) -> String {
    result.err().expect("a failure").code
}

#[test]
fn own_data_is_read_with_the_token_and_passed_on_in_the_contract_shapes() {
    let rig = Rig::new();
    for body in [WORDS, REPORTS, REPORT, DIGEST] {
        reply(&rig, body);
    }
    let words = rig.controller.words(WordsRequest {
        state: Some(serde_json::from_value(json!("USED_INDEPENDENTLY")).unwrap()),
        cursor: Some("cur&1".into()),
    });
    assert_eq!(words.unwrap().items.len(), 1);
    let reports = rig.controller.reports(ReportsRequest::default()).unwrap();
    assert_eq!(reports.items.len(), 1);
    let report = rig.controller.report(ReportRequest {
        report_id: "rep_001".into(),
    });
    let sent = serde_json::to_value(report.unwrap()).unwrap();
    assert_eq!(sent, serde_json::from_str::<Value>(REPORT).unwrap());
    assert_eq!(rig.controller.digest().unwrap().meetings, 3);
    for expected in [
        "get me/words state=USED_INDEPENDENTLY&cursor=cur&1",
        "get me/reports ",
        "get me/reports/rep_001 ",
        "get me/digest ",
    ] {
        rig.log.position(expected);
    }
}

#[test]
fn a_failed_or_refused_read_gives_a_code_and_nothing_else() {
    let rig = Rig::new();
    for (failure, expected) in [
        (FetchError::Unauthorized, "unauthorized"),
        (FetchError::Forbidden, "forbidden"),
        (FetchError::NotFound, "not_found"),
        (FetchError::Unreachable, "server_unreachable"),
        (FetchError::Rejected, "internal"),
    ] {
        rig.script.replies.lock().unwrap().push(Err(failure));
        assert_eq!(code(rig.controller.digest()), expected);
    }
    reply(&rig, r#"{"week":1}"#);
    assert_eq!(code(rig.controller.digest()), "internal");
    for bad in ["", "..", ".", "a/b", "a?b=1"] {
        let request = ReportRequest {
            report_id: bad.into(),
        };
        assert_eq!(code(rig.controller.report(request)), "not_found");
    }
    assert_eq!(code(Rig::signed_out().controller.digest()), "unauthorized");
}

#[test]
fn a_reply_that_arrives_after_a_sign_out_is_dropped() {
    let rig = Rig::new();
    reply(&rig, DIGEST);
    *rig.script.sign_out_during_read.lock().unwrap() = Some(rig.controller.clone());
    assert_eq!(code(rig.controller.digest()), "unauthorized");
}

fn speaking(kind: &str, payload: Value) -> Event {
    server_event(json!({
        "v": "1.0", "event_id": "evt_1", "seq": 1, "type": kind, "session_id": "ses_1",
        "at": "2026-11-26T10:00:00.000Z", "payload": payload,
    }))
}

const PRACTISING: &str = "capture practice active [mic] []";

#[test]
fn a_practice_is_the_microphone_only_says_when_ignis_speaks_and_ends_without_an_error() {
    let rig = Rig::new();
    rig.controller.start_practice().unwrap();
    assert_eq!(
        rig.log.all(),
        [
            "capture practice starting [mic] []",
            "start practice [mic] on default",
            PRACTISING
        ]
    );
    rig.say(speaking(
        "ignis.speaking",
        json!({ "text": "Hi", "language": "en", "reason": "practice" }),
    ));
    rig.say(speaking(
        "ignis.speaking.ended",
        json!({ "reason": "practice", "interrupted": false }),
    ));
    rig.say(Event::Stopped(StopCause::ServerStopped));
    rig.log.wait_for(IDLE);
    assert!(rig.log.position("speaking true") < rig.log.position("speaking false"));
    assert!(!rig.log.all().iter().any(|e| e.starts_with("error")));

    // Again at once.
    rig.controller.start_practice().unwrap();
    assert_eq!(rig.phase(), CapturePhase::Active);
    rig.controller.stop(StopReason::User);
    assert_eq!(rig.phase(), CapturePhase::Idle);
}

#[test]
fn a_call_that_ends_does_not_end_a_practice() {
    let rig = Rig::new();
    rig.controller.on_call(CallEvent::Started(zoom(None)));
    rig.controller.start_practice().unwrap();
    rig.controller.on_call(CallEvent::Ended);
    assert_eq!(rig.phase(), CapturePhase::Active);
}

#[test]
fn the_screen_sharing_switch_is_off_again_when_the_session_ends() {
    let rig = Rig::new();
    rig.start_both();
    rig.controller.set_screen_sharing(true);
    rig.controller.set_screen_sharing(true);
    assert!(rig.controller.status().screen_sharing);
    rig.controller.stop(StopReason::User);
    assert!(!rig.controller.status().screen_sharing);
    assert!(rig.log.position("screen sharing true") < rig.log.position("screen sharing false"));
}

#[test]
fn asked_words_are_said_only_once_switched_on_also_during_a_meeting() {
    let rig = Rig::new();
    assert!(!rig.controller.status().say_asked_words);
    rig.start_both();
    let config = rig.script.config.lock().unwrap();
    let heard = config.as_ref().unwrap().ear.clone();
    drop(config);
    assert!(!heard.load(Ordering::SeqCst));
    for on in [true, false, true] {
        rig.controller
            .set_say_asked_words(EarRequest { on })
            .unwrap();
        assert_eq!(heard.load(Ordering::SeqCst), on);
        assert_eq!(rig.ear.say_asked_words(), on);
        assert_eq!(rig.controller.status().say_asked_words, on);
    }
}

#[test]
fn the_switch_is_kept_between_runs_and_off_by_default() {
    let dir = std::env::temp_dir().join(format!("ignis-ear-{}", std::process::id()));
    let settings = Marker(Some(dir.clone()));
    assert!(!settings.say_asked_words());
    settings.set_say_asked_words(false).unwrap();
    settings.set_say_asked_words(true).unwrap();
    assert!(Marker(Some(dir.clone())).say_asked_words());
    settings.set_say_asked_words(false).unwrap();
    assert!(!settings.say_asked_words());
    std::fs::remove_dir_all(dir).unwrap();
    assert!(!Marker(None).say_asked_words());
    assert!(Marker(None).set_say_asked_words(true).is_err());
}

const BUILTIN: &str = "https://api.builtin.test";
const FOUND: &str = "https://api.us.ignis.test";

fn with_directory(lookups: Vec<Lookup>) -> Rig {
    let rig = Rig::built_with(Servers::new(
        Some(BUILTIN),
        Some("https://directory.ignis.test"),
        Some("ignis.test"),
    ));
    *rig.script.lookups.lock().unwrap() = lookups;
    rig
}

fn ask_link(rig: &Rig, server_url: &str) -> Result<(), String> {
    rig.script.replies.lock().unwrap().push(Ok(Vec::new()));
    rig.controller
        .request_sign_in_link(SignInLinkRequest {
            server_url: server_url.into(),
            email: "ana@acme.com".into(),
        })
        .map_err(|failure| failure.code)
}

fn paste(rig: &Rig, email: Option<&str>) -> Result<(), String> {
    rig.controller
        .sign_in(SignInRequest {
            email: email.map(str::to_owned),
            ..sign_in_request("")
        })
        .map_err(|failure| failure.code)
}

fn server_of(rig: &Rig) -> Option<String> {
    rig.controller.status().server_url
}

fn link_to(server: &str) -> String {
    format!(r#"Post {server} auth/magic-link token=none {{"email":"ana@acme.com"}}"#)
}

#[test]
fn the_directory_names_the_server_of_the_link_and_of_its_code() {
    let rig = with_directory(vec![Lookup::Found(FOUND.into())]);
    assert!(rig.controller.status().finds_server);
    ask_link(&rig, "").unwrap();
    assert_eq!(rig.log.all(), ["look up acme.com".into(), link_to(FOUND)]);
    // The code goes where the link was asked, without asking the directory again.
    paste(&rig, None).unwrap();
    assert_eq!(server_of(&rig).as_deref(), Some(FOUND));
}

#[test]
fn without_an_answer_the_link_goes_to_the_built_in_server() {
    for lookup in [Lookup::Unlisted, Lookup::Unavailable] {
        let rig = with_directory(vec![lookup]);
        ask_link(&rig, "").unwrap();
        assert!(rig.log.all().contains(&link_to(BUILTIN)));
    }
}

#[test]
fn a_typed_address_is_not_looked_up() {
    let rig = with_directory(Vec::new());
    ask_link(&rig, "https://x.test").unwrap();
    assert_eq!(rig.log.all(), [link_to("https://x.test")]);
}

#[test]
fn a_code_goes_nowhere_that_is_only_a_guess() {
    let rig = with_directory(vec![Lookup::Unavailable]);
    assert_eq!(paste(&rig, None), Err("server_needed".into()));
    assert_eq!(
        paste(&rig, Some("ana@acme.com")),
        Err("server_unreachable".into())
    );
    assert_eq!(server_of(&rig), None);

    for (lookup, server) in [
        (Lookup::Found(FOUND.into()), FOUND),
        (Lookup::Unlisted, BUILTIN),
    ] {
        let rig = with_directory(vec![lookup]);
        paste(&rig, Some("ana@acme.com")).unwrap();
        assert_eq!(server_of(&rig).as_deref(), Some(server));
    }
}

#[test]
fn without_a_directory_the_built_in_server_is_used() {
    let rig = Rig::built_with(Servers::new(Some(BUILTIN), None, None));
    ask_link(&rig, "").unwrap();
    paste(&rig, None).unwrap();
    assert_eq!(rig.log.all()[0], link_to(BUILTIN));
    assert_eq!(server_of(&rig).as_deref(), Some(BUILTIN));

    // A directory without a suffix list is none.
    let servers = Servers::new(Some(BUILTIN), Some("https://d.ignis.test"), None);
    assert!(servers.directory.is_none());
}

#[test]
fn without_a_built_in_server_the_address_must_be_typed() {
    let rig = Rig::signed_out();
    assert!(!rig.controller.status().finds_server);
    assert_eq!(ask_link(&rig, ""), Err("server_needed".into()));
    assert_eq!(
        paste(&rig, Some("ana@acme.com")),
        Err("server_needed".into())
    );
}
