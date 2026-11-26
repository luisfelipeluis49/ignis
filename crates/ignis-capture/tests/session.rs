//! F1 and the socket client against a fake gateway, with fake sources and a detector that always
//! hears speech, so that audio is flowing whenever it is allowed to.

mod fake_server;

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::Receiver;
use std::sync::Arc;
use std::thread::sleep;
use std::time::{Duration, Instant};

use fake_server::{Entry, FakeServer, Plan, Script, SPOKEN_PACKETS, TOKEN};
use ignis_capture::contracts::{FeedbackVerdict, FrameSource, ServerEvent, SessionMode};
use ignis_capture::platform::{
    AudioSink, AudioSource, CaptureError, FakeOutput, FakeOutputProbe, FakeProbe, FakeSource,
    SourceKind,
};
use ignis_capture::{
    start_with, ConnectionState, Event, PassThrough, Processing, SessionConfig, SessionHandle,
    StartError, StopCause, StopReason, Stopper, Token, Vad, Warning, VAD_WINDOW,
};

struct AlwaysSpeech;

impl Vad for AlwaysSpeech {
    fn probability(&mut self, _window: &[f32; VAD_WINDOW]) -> f32 {
        1.0
    }
}

fn processing() -> Processing {
    Processing {
        vad: Box::new(|| Ok(Box::new(AlwaysSpeech) as Box<dyn Vad>)),
        echo: Box::new(PassThrough),
        output: Box::new(FakeOutput::new().0),
    }
}

/// Speech while the flag is up.
struct Switched(Arc<AtomicBool>);

impl Vad for Switched {
    fn probability(&mut self, _window: &[f32; VAD_WINDOW]) -> f32 {
        if self.0.load(Ordering::SeqCst) {
            1.0
        } else {
            0.0
        }
    }
}

fn voiced(talking: &Arc<AtomicBool>, output: FakeOutput) -> Processing {
    let talking = talking.clone();
    Processing {
        vad: Box::new(move || Ok(Box::new(Switched(talking.clone())) as Box<dyn Vad>)),
        echo: Box::new(PassThrough),
        output: Box::new(output),
    }
}

fn speaking(reason: &'static str) -> FakeServer {
    FakeServer::start(Script {
        speak: Some(reason),
        ..Script::default()
    })
}

fn practice(url: &str) -> SessionConfig {
    let mut config = config(url);
    config.mode = SessionMode::Practice;
    config
}

fn start_one(
    config: SessionConfig,
    talking: &Arc<AtomicBool>,
    output: FakeOutput,
) -> (SessionHandle, Receiver<Event>, FakeProbe) {
    let (mic, probe) = source(SourceKind::Mic);
    let processing = voiced(talking, output);
    let (handle, events) = start_with(config, vec![mic], &Stopper::new(), processing).unwrap();
    (handle, events, probe)
}

/// One 20 ms packet at 16 kHz.
const PACKET: usize = 320;
const LINE: usize = SPOKEN_PACKETS as usize * PACKET;

fn texts(log: &[Entry], kind: &'static str) -> usize {
    log.iter().filter(|e| text_of(kind)(e)).count()
}

#[test]
fn a_practice_takes_the_microphone_only_and_plays_ignis() {
    let server = speaking("practice");
    let (output, heard): (FakeOutput, FakeOutputProbe) = FakeOutput::playing();
    let talking = Arc::new(AtomicBool::new(false));
    let (handle, _events, mic) = start_one(practice(&server.url), &talking, output);
    wait_for("the line to be played", || heard.played() == LINE);
    talking.store(true, Ordering::SeqCst);
    wait_for("audio up", || !audio_on(&server.log(), 1).is_empty());
    handle.stop(StopReason::User);
    assert!(!heard.is_open(), "the output is still held");
    assert_released(&[mic]);
    sleep(Duration::from_millis(100));

    let log = server.log();
    assert_eq!(posts(&log), ["/v1/me/practice", "/v1/sessions/ses_1/stop"]);
    let start = position(&log, text_of("session.start"));
    let stop = position(&log, text_of("session.stop"));
    assert_eq!(audio_bytes(&log[..start]), 0, "audio before session.start");
    assert_eq!(audio_bytes(&log[stop..]), 0, "audio after session.stop");
    assert!(audio_on(&log, 1).iter().all(|f| f.0 == FrameSource::Mic));
    let Entry::Text(_, message) = &log[start] else {
        unreachable!()
    };
    assert_eq!(message["mode"], "practice");
    assert_eq!(message["profile"], "team");
    assert_eq!(message["sources"], serde_json::json!(["mic"]));
    assert_eq!(
        message["meeting_hint"],
        serde_json::json!({ "calendar_event_id": null, "join_code": null })
    );
    // The line was over for this client only when it was heard: no interrupt was due before.
    assert_eq!(heard.opens(), 1);
}

#[test]
fn a_practice_refuses_system_audio() {
    let server = speaking("practice");
    let (started, probes) = run(practice(&server.url));
    assert!(matches!(started, Err(StartError::InvalidConfig(_))));
    assert_eq!(probes[0].opens() + probes[1].opens(), 0);
    assert!(posts(&server.log()).is_empty());
}

#[test]
fn talking_over_ignis_drops_what_is_buffered_and_sends_one_interrupt() {
    let server = speaking("practice");
    // Holds what it is given: the line is still being said.
    let (output, heard) = FakeOutput::new();
    let talking = Arc::new(AtomicBool::new(false));
    let (handle, _events, _) = start_one(practice(&server.url), &talking, output);
    wait_for("the line to be buffered", || heard.pending() == LINE);
    assert_eq!(texts(&server.log(), "interrupt"), 0);

    talking.store(true, Ordering::SeqCst);
    wait_for("the interrupt", || texts(&server.log(), "interrupt") == 1);
    // The frames still on their way are not played, and talking on says nothing more.
    sleep(Duration::from_millis(600));
    assert_eq!(heard.pending(), 0);
    assert_eq!(heard.played(), 0);
    assert!(heard.cleared() >= 1);
    assert_eq!(texts(&server.log(), "interrupt"), 1);
    handle.stop(StopReason::User);
}

#[test]
fn an_asked_word_is_played_only_with_the_switch_on() {
    let talking = Arc::new(AtomicBool::new(false));
    for (reason, ear, expected) in [
        ("asked_word", false, 0),
        ("asked_word", true, LINE),
        // A meeting plays asked words and nothing else.
        ("practice", true, 0),
        ("interpreter", true, 0),
    ] {
        let server = speaking(reason);
        let (output, heard) = FakeOutput::playing();
        let config = config(&server.url);
        config.ear.store(ear, Ordering::SeqCst);
        let (handle, _events, _) = start_one(config, &talking, output);
        sleep(Duration::from_millis(400));
        assert_eq!(heard.played(), expected, "{reason}, switch {ear}");
        assert_eq!(heard.opens(), usize::from(expected > 0), "{reason}, {ear}");
        handle.stop(StopReason::User);
        assert!(!heard.is_open());
    }
}

#[test]
fn a_practice_the_server_ends_stops_capture_and_the_voice() {
    let server = FakeServer::start(Script {
        speak: Some("practice"),
        sockets: [Plan::Stopped(5)].into(),
        ..Script::default()
    });
    let (output, heard) = FakeOutput::new();
    let talking = Arc::new(AtomicBool::new(false));
    let (_handle, events, mic) = start_one(practice(&server.url), &talking, output);
    wait_for("the line to be buffered", || heard.pending() == LINE);
    talking.store(true, Ordering::SeqCst);
    let (_, cause) = until_stopped(&events);
    assert_eq!(cause, StopCause::ServerStopped);
    assert!(!heard.is_open());
    assert_released(&[mic]);
}

fn source(kind: SourceKind) -> (Box<dyn AudioSource>, FakeProbe) {
    let tone = (0..4_800).map(|i| (i as f32 * 0.06).sin() * 0.4).collect();
    let source = FakeSource::new(kind, 48_000, tone).looping();
    let probe = source.probe();
    (Box::new(source), probe)
}

fn config(url: &str) -> SessionConfig {
    let mut config = SessionConfig::new(url, Token::new(TOKEN), "1.0.0");
    config.timing.first_retry = Duration::from_millis(50);
    config.timing.max_retry = Duration::from_millis(100);
    config.timing.start_ack = Duration::from_secs(3);
    config
}

type Started = Result<(SessionHandle, Receiver<Event>), StartError>;

fn run(config: SessionConfig) -> (Started, [FakeProbe; 2]) {
    let (mic, mic_probe) = source(SourceKind::Mic);
    let (system, system_probe) = source(SourceKind::System);
    (
        start_with(config, vec![mic, system], &Stopper::new(), processing()),
        [mic_probe, system_probe],
    )
}

fn wait_for(what: &str, condition: impl Fn() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while !condition() {
        assert!(Instant::now() < deadline, "timed out waiting for {what}");
        sleep(Duration::from_millis(5));
    }
}

/// Every event up to and including `Stopped`.
fn until_stopped(events: &Receiver<Event>) -> (Vec<Event>, StopCause) {
    let mut seen = Vec::new();
    loop {
        let event = events
            .recv_timeout(Duration::from_secs(10))
            .expect("a Stopped event");
        if let Event::Stopped(cause) = event {
            return (seen, cause);
        }
        seen.push(event);
    }
}

fn audio_on(log: &[Entry], socket: usize) -> Vec<(FrameSource, u32)> {
    log.iter()
        .filter_map(|e| match e {
            Entry::Audio {
                socket: n,
                source,
                sequence,
                ..
            } if *n == socket => Some((*source, *sequence)),
            _ => None,
        })
        .collect()
}

fn audio_bytes(log: &[Entry]) -> usize {
    log.iter()
        .filter_map(|e| match e {
            Entry::Audio { bytes, .. } => Some(*bytes),
            _ => None,
        })
        .sum()
}

fn position(log: &[Entry], wanted: impl Fn(&Entry) -> bool) -> usize {
    log.iter().position(wanted).expect("an entry of the log")
}

fn text_of(kind: &'static str) -> impl Fn(&Entry) -> bool {
    move |e| matches!(e, Entry::Text(_, value) if value["type"] == kind)
}

fn posts(log: &[Entry]) -> Vec<&str> {
    log.iter()
        .filter_map(|e| match e {
            Entry::Post(path) => Some(path.as_str()),
            _ => None,
        })
        .collect()
}

fn sockets(log: &[Entry]) -> usize {
    log.iter().filter(|e| matches!(e, Entry::Socket(_))).count()
}

fn assert_released(probes: &[FakeProbe]) {
    for probe in probes {
        assert!(!probe.is_open(), "the device is still held");
        assert_eq!(probe.closes(), probe.opens());
    }
    let before: Vec<usize> = probes.iter().map(FakeProbe::chunks).collect();
    sleep(Duration::from_millis(60));
    let after: Vec<usize> = probes.iter().map(FakeProbe::chunks).collect();
    assert_eq!(before, after, "a released source is still producing");
}

#[test]
fn no_audio_leaves_before_session_start_or_after_session_stop() {
    let played_before_active = Arc::new(AtomicUsize::new(usize::MAX));
    let (mic, mic_probe) = source(SourceKind::Mic);
    let (system, system_probe) = source(SourceKind::System);
    let seen = played_before_active.clone();
    let probes = [mic_probe.clone(), system_probe.clone()];
    let server = FakeServer::start(Script {
        ack_delay: Duration::from_millis(400),
        before_active: Some(Box::new(move || {
            seen.store(mic_probe.plays() + system_probe.plays(), Ordering::SeqCst);
        })),
        ..Script::default()
    });
    assert_eq!(probes[0].opens(), 0, "a device was opened before start");

    let (handle, events) = start_with(
        config(&server.url),
        vec![mic, system],
        &Stopper::new(),
        processing(),
    )
    .unwrap();
    assert_eq!(played_before_active.load(Ordering::SeqCst), 0);
    assert_eq!(handle.session_id(), "ses_1");
    assert!(handle.is_capturing());
    sleep(Duration::from_millis(600));
    handle.stop(StopReason::User);
    handle.stop(StopReason::User);
    assert!(!handle.is_capturing());
    assert_released(&probes);
    sleep(Duration::from_millis(200));

    let log = server.log();
    let start = position(&log, text_of("session.start"));
    let active = position(&log, |e| matches!(e, Entry::Active(_)));
    let stop = position(&log, text_of("session.stop"));
    assert_eq!(audio_bytes(&log[..start]), 0, "audio before session.start");
    assert_eq!(audio_bytes(&log[..active]), 0, "audio before active");
    assert_eq!(audio_bytes(&log[stop..]), 0, "audio after session.stop");
    assert!(log[stop..].iter().all(|e| !text_of("vad")(e)));
    let audio = audio_on(&log, 1);
    for wanted in [FrameSource::Mic, FrameSource::System] {
        let numbers: Vec<u32> = audio
            .iter()
            .filter(|(source, _)| *source == wanted)
            .map(|(_, n)| *n)
            .collect();
        assert!(numbers.len() > 15, "{wanted:?}: {} frames", numbers.len());
        let expected: Vec<u32> = (0..numbers.len() as u32).collect();
        assert_eq!(numbers, expected, "{wanted:?}");
    }
    let Entry::Text(_, message) = &log[start] else {
        unreachable!()
    };
    assert_eq!(message["sources"], serde_json::json!(["mic", "system"]));
    assert_eq!(message["mode"], "meeting");
    assert_eq!(message["client"]["kind"], "desktop");
    let first_vad = position(&log, text_of("vad"));
    assert!(first_vad > active);
    let Entry::Text(_, message) = &log[stop] else {
        unreachable!()
    };
    assert_eq!(message["reason"], "user");
    assert_eq!(posts(&log), ["/v1/sessions", "/v1/sessions/ses_1/stop"]);
    assert!(
        position(&log, |e| *e
            == Entry::Post("/v1/sessions/ses_1/stop".into()))
            > stop
    );
    assert_eq!(sockets(&log), 1);

    let (seen, cause) = until_stopped(&events);
    assert_eq!(cause, StopCause::Requested(StopReason::User));
    let lines = seen
        .iter()
        .filter(
            |e| matches!(e, Event::Server(s) if matches!(**s, ServerEvent::TranscriptLineEvent(_))),
        )
        .count();
    assert_eq!(lines, 1, "a repeated seq was applied again");
    assert!(seen
        .iter()
        .any(|e| matches!(e, Event::Warning(Warning::NoEchoCancellation))));
    assert!(!seen
        .iter()
        .any(|e| matches!(e, Event::Server(s) if matches!(**s, ServerEvent::ServerErrorEvent(_)))));
}

#[test]
fn dropping_the_handle_stops() {
    let server = FakeServer::start(Script::default());
    let (started, probes) = run(config(&server.url));
    let (handle, events) = started.unwrap();
    sleep(Duration::from_millis(100));
    drop(handle);
    assert_released(&probes);
    assert_eq!(
        until_stopped(&events).1,
        StopCause::Requested(StopReason::AppClosing)
    );
    let log = server.log();
    let stop = position(&log, text_of("session.stop"));
    assert_eq!(audio_bytes(&log[stop..]), 0);
}

/// Per source: numbers on the new socket continue from the old one. Frames written into the dead
/// socket may be missing; the outage itself must use no numbers.
fn check_continuity(plan: Plan, outage: Duration, allowed_gap: u32) {
    let server = FakeServer::start(Script {
        sockets: [plan, Plan::Refuse(503)].into(),
        ..Script::default()
    });
    let mut config = config(&server.url);
    // The refused attempt in between makes the outage last two waits.
    config.timing.first_retry = outage / 2;
    config.timing.max_retry = outage / 2;
    let (started, _probes) = run(config);
    let (handle, events) = started.unwrap();
    wait_for("audio on the new socket", || {
        audio_on(&server.log(), 3).len() > 40
    });
    handle.stop(StopReason::User);
    let log = server.log();

    let on_new: Vec<&Entry> = log
        .iter()
        .skip(position(&log, |e| *e == Entry::Socket(3)))
        .collect();
    assert!(
        matches!(on_new[1], Entry::Text(3, v) if v["type"] == "session.start"),
        "a new socket must begin with session.start"
    );
    let active = position(&log, |e| *e == Entry::Active(3));
    assert!(audio_on(&log[..active], 3).is_empty());

    for source in [FrameSource::Mic, FrameSource::System] {
        let of = |socket| -> Vec<u32> {
            audio_on(&log, socket)
                .into_iter()
                .filter(|(s, _)| *s == source)
                .map(|(_, n)| n)
                .collect()
        };
        let (old, new) = (of(1), of(3));
        let all: Vec<u32> = old.iter().chain(&new).copied().collect();
        assert!(all.windows(2).all(|w| w[1] > w[0]), "{source:?}: {all:?}");
        let gap = new[0] - old.last().unwrap() - 1;
        assert!(gap <= allowed_gap, "{source:?}: gap of {gap}");
        assert!(new.windows(2).all(|w| w[1] == w[0] + 1), "{source:?}");
    }
    let (seen, _) = until_stopped(&events);
    let connection: Vec<ConnectionState> = seen
        .iter()
        .filter_map(|e| match e {
            Event::Connection(state) => Some(*state),
            _ => None,
        })
        .collect();
    assert_eq!(
        connection,
        [ConnectionState::Reconnecting, ConnectionState::Connected]
    );
    assert_eq!(posts(&log).len(), 2, "the session is created once");
}

#[test]
fn sequences_continue_after_a_cut_connection() {
    // 600 ms of outage is 30 frames a source: they must not be numbered.
    check_continuity(Plan::Cut(30), Duration::from_millis(600), 8);
}

#[test]
fn sequences_continue_after_a_server_restart_close() {
    check_continuity(Plan::Close(30, 1012), Duration::from_millis(600), 8);
}

#[test]
fn stop_while_disconnected_stops_trying_and_releases() {
    let server = FakeServer::start(Script {
        sockets: std::iter::once(Plan::Cut(10))
            .chain(std::iter::repeat_n(Plan::Refuse(503), 1000))
            .collect(),
        ..Script::default()
    });
    let (started, probes) = run(config(&server.url));
    let (handle, events) = started.unwrap();
    wait_for("a refused retry", || sockets(&server.log()) >= 3);
    handle.stop(StopReason::CallEnded);
    assert_released(&probes);
    let tried = sockets(&server.log());
    sleep(Duration::from_millis(400));
    assert_eq!(sockets(&server.log()), tried);
    assert_eq!(
        posts(&server.log()),
        ["/v1/sessions", "/v1/sessions/ses_1/stop"]
    );
    assert_eq!(
        until_stopped(&events).1,
        StopCause::Requested(StopReason::CallEnded)
    );
}

/// The session ends by the server's doing: devices released, no further socket, no more audio.
fn ends_by_itself(plans: Vec<Plan>, expected: StopCause, expected_sockets: usize) {
    let server = FakeServer::start(Script {
        sockets: plans.into(),
        ..Script::default()
    });
    let (started, probes) = run(config(&server.url));
    let (handle, events) = started.unwrap();
    assert_eq!(until_stopped(&events).1, expected);
    assert!(!handle.is_capturing());
    assert_released(&probes);
    sleep(Duration::from_millis(250));
    assert_eq!(sockets(&server.log()), expected_sockets);
    handle.stop(StopReason::User);
}

#[test]
fn a_stop_on_the_server_releases_the_devices() {
    ends_by_itself(vec![Plan::Stopped(10)], StopCause::ServerStopped, 1);
}

#[test]
fn a_replaced_socket_is_not_fought_over() {
    ends_by_itself(vec![Plan::Close(10, 4001)], StopCause::Replaced, 1);
}

#[test]
fn a_forgotten_session_ends() {
    ends_by_itself(
        vec![Plan::Cut(10), Plan::Refuse(404)],
        StopCause::SessionLost,
        2,
    );
    ends_by_itself(vec![Plan::Close(10, 1000)], StopCause::SessionLost, 1);
    ends_by_itself(
        vec![Plan::Cut(10), Plan::Refuse(409)],
        StopCause::ServerStopped,
        2,
    );
}

#[test]
fn the_session_ends_when_the_socket_cannot_be_had_back() {
    let server = FakeServer::start(Script {
        sockets: std::iter::once(Plan::Cut(10))
            .chain(std::iter::repeat_n(Plan::Refuse(503), 1000))
            .collect(),
        ..Script::default()
    });
    let mut config = config(&server.url);
    config.timing.reconnect_window = Duration::from_millis(500);
    let (started, probes) = run(config);
    let (_handle, events) = started.unwrap();
    assert_eq!(until_stopped(&events).1, StopCause::ConnectionLost);
    assert_released(&probes);
}

fn fails_to_start(script: Script, expected: StartError, posts_expected: &[&str]) {
    let server = FakeServer::start(script);
    let (started, probes) = run(config(&server.url));
    assert_eq!(started.err(), Some(expected));
    for probe in &probes {
        assert_eq!(probe.plays(), 0, "captured without a session");
    }
    assert_released(&probes);
    let log = server.log();
    assert_eq!(audio_bytes(&log), 0);
    assert_eq!(posts(&log), posts_expected);
}

#[test]
fn a_refused_token_captures_nothing() {
    fails_to_start(
        Script {
            refuse_create: Some(401),
            ..Script::default()
        },
        StartError::Unauthorized,
        &["/v1/sessions"],
    );
    fails_to_start(
        Script {
            refuse_create: Some(429),
            ..Script::default()
        },
        StartError::TooManySessions,
        &["/v1/sessions"],
    );
}

#[test]
fn a_refused_session_start_captures_nothing() {
    fails_to_start(
        Script {
            sockets: [Plan::FailStart("asr_unavailable")].into(),
            ..Script::default()
        },
        StartError::Server("asr_unavailable".into()),
        &["/v1/sessions", "/v1/sessions/ses_1/stop"],
    );
}

#[test]
fn no_server_no_capture() {
    let (started, probes) = run(config("http://127.0.0.1:1"));
    assert_eq!(
        started.err(),
        Some(StartError::Server("unreachable".into()))
    );
    assert_eq!(probes[0].plays(), 0);
    assert_released(&probes);
}

/// A source whose device cannot be opened.
struct Broken(SourceKind);

impl AudioSource for Broken {
    fn kind(&self) -> SourceKind {
        self.0
    }
    fn open(&mut self, _sink: AudioSink) -> Result<(), CaptureError> {
        Err(CaptureError::NoDevice)
    }
    fn play(&mut self) -> Result<(), CaptureError> {
        unreachable!("never opened")
    }
    fn close(&mut self) {}
}

#[test]
fn without_system_audio_the_session_runs_on_the_microphone() {
    let server = FakeServer::start(Script::default());
    let (mic, _) = source(SourceKind::Mic);
    let sources = vec![
        mic,
        Box::new(Broken(SourceKind::System)) as Box<dyn AudioSource>,
    ];
    let (handle, events) =
        start_with(config(&server.url), sources, &Stopper::new(), processing()).unwrap();
    wait_for("audio", || !audio_on(&server.log(), 1).is_empty());
    handle.stop(StopReason::User);
    let log = server.log();
    let Entry::Text(_, message) = &log[position(&log, text_of("session.start"))] else {
        unreachable!()
    };
    assert_eq!(message["sources"], serde_json::json!(["mic"]));
    assert!(until_stopped(&events)
        .0
        .iter()
        .any(|e| matches!(e, Event::Warning(Warning::SystemAudioUnavailable(_)))));
}

#[test]
fn without_a_microphone_nothing_starts() {
    let server = FakeServer::start(Script::default());
    let (system, probe) = source(SourceKind::System);
    let sources = vec![
        system,
        Box::new(Broken(SourceKind::Mic)) as Box<dyn AudioSource>,
    ];
    let started = start_with(config(&server.url), sources, &Stopper::new(), processing());
    assert_eq!(
        started.err(),
        Some(StartError::Capture(SourceKind::Mic, CaptureError::NoDevice))
    );
    assert!(!probe.is_open());
    assert!(server.log().is_empty());
}

#[test]
fn a_stop_while_the_start_is_pending_captures_nothing() {
    let server = FakeServer::start(Script {
        ack_delay: Duration::from_secs(5),
        ..Script::default()
    });
    let (mic, probe) = source(SourceKind::Mic);
    let stopper = Stopper::new();
    let pending = {
        let (stopper, config) = (stopper.clone(), config(&server.url));
        std::thread::spawn(move || {
            start_with(config, vec![mic], &stopper, processing()).map(|_| ())
        })
    };
    wait_for("session.start", || {
        server.log().iter().any(text_of("session.start"))
    });
    let asked = Instant::now();
    stopper.stop(StopReason::User);
    assert!(!probe.is_open(), "the device is released at once");
    assert_eq!(pending.join().unwrap(), Err(StartError::Cancelled));
    assert!(asked.elapsed() < Duration::from_secs(2));
    assert_eq!(probe.plays(), 0);
    let log = server.log();
    assert_eq!(audio_bytes(&log), 0);
    assert_eq!(posts(&log), ["/v1/sessions", "/v1/sessions/ses_1/stop"]);
}

/// A device on which the person's stop lands just as capture begins, and is slow to release.
struct StoppedWhilePlaying(Box<dyn AudioSource>, Stopper);

impl AudioSource for StoppedWhilePlaying {
    fn kind(&self) -> SourceKind {
        self.0.kind()
    }

    fn open(&mut self, sink: AudioSink) -> Result<(), CaptureError> {
        self.0.open(sink)
    }

    fn play(&mut self) -> Result<(), CaptureError> {
        let stopper = self.1.clone();
        std::thread::spawn(move || stopper.stop(StopReason::User));
        sleep(Duration::from_millis(100));
        self.0.play()
    }

    fn close(&mut self) {
        sleep(Duration::from_millis(200));
        self.0.close();
    }
}

#[test]
fn a_start_cancelled_late_says_who_cancelled_it() {
    let server = FakeServer::start(Script::default());
    let (mic, probe) = source(SourceKind::Mic);
    let stopper = Stopper::new();
    let sources: Vec<Box<dyn AudioSource>> =
        vec![Box::new(StoppedWhilePlaying(mic, stopper.clone()))];
    let started = start_with(config(&server.url), sources, &stopper, processing());
    assert_eq!(started.err(), Some(StartError::Cancelled));
    wait_for("the release", || !probe.is_open());
    let log = server.log();
    let Entry::Text(_, message) = &log[position(&log, text_of("session.stop"))] else {
        unreachable!()
    };
    assert_eq!(message["reason"], "user");
}

#[test]
fn a_stop_before_the_start_opens_nothing() {
    let server = FakeServer::start(Script::default());
    let (mic, probe) = source(SourceKind::Mic);
    let stopper = Stopper::new();
    stopper.stop(StopReason::CallEnded);
    let started = start_with(config(&server.url), vec![mic], &stopper, processing());
    assert_eq!(started.err(), Some(StartError::Cancelled));
    assert_eq!(probe.opens(), 0);
    assert!(server.log().is_empty());
}

#[test]
fn a_stopper_stops_the_running_session() {
    let server = FakeServer::start(Script::default());
    let (mic, probe) = source(SourceKind::Mic);
    let stopper = Stopper::new();
    let (_handle, events) =
        start_with(config(&server.url), vec![mic], &stopper, processing()).unwrap();
    stopper.stop(StopReason::User);
    assert!(!probe.is_open());
    assert_eq!(
        until_stopped(&events).1,
        StopCause::Requested(StopReason::User)
    );
}

#[test]
fn a_card_arrives_and_its_feedback_goes_on_the_session_socket() {
    let server = FakeServer::start(Script::default());
    let (started, _probes) = run(config(&server.url));
    let (handle, events) = started.unwrap();
    loop {
        let event = events
            .recv_timeout(Duration::from_secs(10))
            .expect("a card.shown");
        if let Event::Server(event) = event {
            if let ServerEvent::CardShownEvent(shown) = *event {
                assert_eq!(shown.payload.intervention_id, "int_1");
                break;
            }
        }
    }
    assert!(handle.feedback("int_1".into(), FeedbackVerdict::Helpful));
    wait_for("the feedback", || {
        server.log().iter().any(text_of("card.feedback"))
    });
    handle.stop(StopReason::User);
    assert!(!handle.feedback("int_1".into(), FeedbackVerdict::Wrong));
    let sent: Vec<_> = server
        .log()
        .into_iter()
        .filter_map(|e| match e {
            Entry::Text(_, value) if value["type"] == "card.feedback" => Some(value),
            _ => None,
        })
        .collect();
    assert_eq!(
        sent,
        [serde_json::json!({
            "type": "card.feedback", "intervention_id": "int_1", "verdict": "helpful",
        })]
    );
}

#[test]
fn a_room_session_sends_the_room_source_and_directions_and_plays_every_line() {
    let server = FakeServer::start(Script {
        speak: Some("greeting"),
        room: true,
        ..Script::default()
    });
    let (output, heard) = FakeOutput::playing();
    let (room, probe) = source(SourceKind::Room);
    let talking = Arc::new(AtomicBool::new(true));
    let mut config = SessionConfig::room(&server.url, Token::new(TOKEN), "1.0.0");
    config.timing = self::config(&server.url).timing;
    let (handle, _events) = start_with(
        config,
        vec![room],
        &Stopper::new(),
        voiced(&talking, output),
    )
    .unwrap();
    wait_for("the greeting to be played", || heard.played() == LINE);
    assert!(handle.doa(212.0, 0.5, 10));
    wait_for("a direction", || texts(&server.log(), "doa") == 1);
    // Neither of those waits for the audio thread: a stop now could beat the first frame.
    wait_for("audio up", || !audio_on(&server.log(), 1).is_empty());
    handle.stop(StopReason::User);
    assert!(!handle.doa(212.0, 0.5, 20), "a direction after the stop");
    assert_released(&[probe]);
    sleep(Duration::from_millis(100));

    let log = server.log();
    assert_eq!(posts(&log), ["/v1/sessions", "/v1/sessions/ses_1/stop"]);
    let start = position(&log, text_of("session.start"));
    let stop = position(&log, text_of("session.stop"));
    assert_eq!(audio_bytes(&log[..start]), 0);
    assert_eq!(audio_bytes(&log[stop..]), 0);
    assert!(!audio_on(&log, 1).is_empty());
    assert!(audio_on(&log, 1).iter().all(|f| f.0 == FrameSource::Room));
    assert_eq!(texts(&log, "doa"), 1);
    let Entry::Text(_, message) = &log[start] else {
        unreachable!()
    };
    assert_eq!(message["sources"], serde_json::json!(["room"]));
    assert_eq!(message["client"]["kind"], "room");
    // The room's profile, as the server said it.
    assert_eq!(message["profile"], "boardroom");
}

#[test]
fn the_room_source_belongs_to_a_room_alone() {
    let server = FakeServer::start(Script::default());
    let (room, probe) = source(SourceKind::Room);
    let result = start_with(
        config(&server.url),
        vec![room],
        &Stopper::new(),
        processing(),
    );
    assert!(matches!(result, Err(StartError::InvalidConfig(_))));
    assert_eq!(probe.opens(), 0);
}
