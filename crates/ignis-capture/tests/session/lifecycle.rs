use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread::sleep;
use std::time::{Duration, Instant};

use ignis_capture::contracts::{FrameSource, ServerEvent};
use ignis_capture::platform::{AudioSink, AudioSource, CaptureError, SourceKind};
use ignis_capture::{start_with, Event, StartError, StopCause, StopReason, Stopper, Warning};

use crate::fake_server::{Entry, FakeServer, Plan, Script};
use crate::support::{
    assert_released, audio_bytes, audio_on, config, position, posts, processing, run, sockets,
    source, text_of, until_stopped, wait_for,
};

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
