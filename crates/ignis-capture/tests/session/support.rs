use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Receiver;
use std::sync::Arc;
use std::thread::sleep;
use std::time::{Duration, Instant};

use ignis_capture::contracts::{FrameSource, SessionMode};
use ignis_capture::platform::{AudioSource, FakeOutput, FakeProbe, FakeSource, SourceKind};
use ignis_capture::{
    start_with, Event, PassThrough, Processing, SessionConfig, SessionHandle, StartError,
    StopCause, Stopper, Token, Vad, VAD_WINDOW,
};

use crate::fake_server::{Entry, FakeServer, Script, SPOKEN_PACKETS, TOKEN};

pub(super) struct AlwaysSpeech;

impl Vad for AlwaysSpeech {
    fn probability(&mut self, _window: &[f32; VAD_WINDOW]) -> f32 {
        1.0
    }
}

pub(super) fn processing() -> Processing {
    Processing {
        vad: Box::new(|| Ok(Box::new(AlwaysSpeech) as Box<dyn Vad>)),
        echo: Box::new(PassThrough),
        output: Box::new(FakeOutput::new().0),
    }
}

/// Speech while the flag is up.
pub(super) struct Switched(pub(super) Arc<AtomicBool>);

impl Vad for Switched {
    fn probability(&mut self, _window: &[f32; VAD_WINDOW]) -> f32 {
        if self.0.load(Ordering::SeqCst) {
            1.0
        } else {
            0.0
        }
    }
}

pub(super) fn voiced(talking: &Arc<AtomicBool>, output: FakeOutput) -> Processing {
    let talking = talking.clone();
    Processing {
        vad: Box::new(move || Ok(Box::new(Switched(talking.clone())) as Box<dyn Vad>)),
        echo: Box::new(PassThrough),
        output: Box::new(output),
    }
}

pub(super) fn speaking(reason: &'static str) -> FakeServer {
    FakeServer::start(Script {
        speak: Some(reason),
        ..Script::default()
    })
}

pub(super) fn practice(url: &str) -> SessionConfig {
    let mut config = config(url);
    config.mode = SessionMode::Practice;
    config
}

pub(super) fn start_one(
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
pub(super) const PACKET: usize = 320;
pub(super) const LINE: usize = SPOKEN_PACKETS as usize * PACKET;

pub(super) fn texts(log: &[Entry], kind: &'static str) -> usize {
    log.iter().filter(|e| text_of(kind)(e)).count()
}

pub(super) fn source(kind: SourceKind) -> (Box<dyn AudioSource>, FakeProbe) {
    let tone = (0..4_800).map(|i| (i as f32 * 0.06).sin() * 0.4).collect();
    let source = FakeSource::new(kind, 48_000, tone).looping();
    let probe = source.probe();
    (Box::new(source), probe)
}

pub(super) fn config(url: &str) -> SessionConfig {
    let mut config = SessionConfig::new(url, Token::new(TOKEN), "1.0.0");
    config.timing.first_retry = Duration::from_millis(50);
    config.timing.max_retry = Duration::from_millis(100);
    config.timing.start_ack = Duration::from_secs(3);
    config
}

pub(super) type Started = Result<(SessionHandle, Receiver<Event>), StartError>;

pub(super) fn run(config: SessionConfig) -> (Started, [FakeProbe; 2]) {
    let (mic, mic_probe) = source(SourceKind::Mic);
    let (system, system_probe) = source(SourceKind::System);
    (
        start_with(config, vec![mic, system], &Stopper::new(), processing()),
        [mic_probe, system_probe],
    )
}

pub(super) fn wait_for(what: &str, condition: impl Fn() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while !condition() {
        assert!(Instant::now() < deadline, "timed out waiting for {what}");
        sleep(Duration::from_millis(5));
    }
}

/// Every event up to and including `Stopped`.
pub(super) fn until_stopped(events: &Receiver<Event>) -> (Vec<Event>, StopCause) {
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

pub(super) fn audio_on(log: &[Entry], socket: usize) -> Vec<(FrameSource, u32)> {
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

pub(super) fn audio_bytes(log: &[Entry]) -> usize {
    log.iter()
        .filter_map(|e| match e {
            Entry::Audio { bytes, .. } => Some(*bytes),
            _ => None,
        })
        .sum()
}

pub(super) fn position(log: &[Entry], wanted: impl Fn(&Entry) -> bool) -> usize {
    log.iter().position(wanted).expect("an entry of the log")
}

pub(super) fn text_of(kind: &'static str) -> impl Fn(&Entry) -> bool {
    move |e| matches!(e, Entry::Text(_, value) if value["type"] == kind)
}

pub(super) fn posts(log: &[Entry]) -> Vec<&str> {
    log.iter()
        .filter_map(|e| match e {
            Entry::Post(path) => Some(path.as_str()),
            _ => None,
        })
        .collect()
}

pub(super) fn sockets(log: &[Entry]) -> usize {
    log.iter().filter(|e| matches!(e, Entry::Socket(_))).count()
}

pub(super) fn assert_released(probes: &[FakeProbe]) {
    for probe in probes {
        assert!(!probe.is_open(), "the device is still held");
        assert_eq!(probe.closes(), probe.opens());
    }
    let before: Vec<usize> = probes.iter().map(FakeProbe::chunks).collect();
    sleep(Duration::from_millis(60));
    let after: Vec<usize> = probes.iter().map(FakeProbe::chunks).collect();
    assert_eq!(before, after, "a released source is still producing");
}
