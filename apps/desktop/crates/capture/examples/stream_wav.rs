//! Streams WAV files through the real pipeline (Silero VAD, echo cancellation, Opus) to a running
//! gateway and prints the `transcript.line` events as JSON, one per line, on stdout. Everything
//! else goes to stderr. A developer tool: it prints what the gateway heard.
//!
//! IGNIS_TOKEN=<dev token> cargo run -p ignis-capture --example stream_wav -- \
//!     --server http://127.0.0.1:8080 speech.wav [--system other.wav] [--wait 3]

use std::process::ExitCode;
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

use ignis_capture::contracts::ServerEvent;
use ignis_capture::platform::{AudioSource, FakeProbe, FakeSource, SourceKind};
use ignis_capture::{start, Event, SessionConfig, StopReason, Stopper, Token};

const USAGE: &str = "usage: stream_wav [--server URL] [--token T | IGNIS_TOKEN] \
                     [--system other.wav] [--wait SECONDS] speech.wav";
/// Silence after each file, so that the detector closes the last sentence.
const TAIL_SECONDS: usize = 2;

struct Args {
    server: String,
    token: String,
    mic: String,
    system: Option<String>,
    wait: u64,
}

fn args() -> Result<Args, String> {
    let mut server =
        std::env::var("IGNIS_API_URL").unwrap_or_else(|_| "http://127.0.0.1:8080".into());
    let mut token = std::env::var("IGNIS_TOKEN").ok();
    let (mut mic, mut system, mut wait) = (None, None, 3);
    let mut given = std::env::args().skip(1);
    while let Some(arg) = given.next() {
        let mut value = || given.next().ok_or_else(|| USAGE.to_owned());
        match arg.as_str() {
            "--server" => server = value()?,
            "--token" => token = Some(value()?),
            "--system" => system = Some(value()?),
            "--wait" => wait = value()?.parse().map_err(|_| USAGE.to_owned())?,
            _ if mic.is_none() && !arg.starts_with('-') => mic = Some(arg),
            _ => return Err(USAGE.into()),
        }
    }
    Ok(Args {
        server,
        token: token.ok_or(USAGE)?,
        mic: mic.ok_or(USAGE)?,
        system,
        wait,
    })
}

/// A WAV file as a fake source, mixed down to mono.
fn source(kind: SourceKind, path: &str) -> Result<(FakeSource, FakeProbe), String> {
    let mut reader = hound::WavReader::open(path).map_err(|e| format!("{path}: {e}"))?;
    let spec = reader.spec();
    let samples: Result<Vec<f32>, hound::Error> = match spec.sample_format {
        hound::SampleFormat::Float => reader.samples::<f32>().collect(),
        hound::SampleFormat::Int => {
            let scale = (1u64 << (spec.bits_per_sample - 1)) as f32;
            reader
                .samples::<i32>()
                .map(|s| s.map(|s| s as f32 / scale))
                .collect()
        }
    };
    let channels = usize::from(spec.channels.max(1));
    let mut mono: Vec<f32> = samples
        .map_err(|e| format!("{path}: {e}"))?
        .chunks_exact(channels)
        .map(|frame| frame.iter().sum::<f32>() / channels as f32)
        .collect();
    mono.resize(mono.len() + spec.sample_rate as usize * TAIL_SECONDS, 0.0);
    let source = FakeSource::new(kind, spec.sample_rate, mono);
    let probe = source.probe();
    Ok((source, probe))
}

/// Prints what arrives for `limit`; true when the session ended.
fn print_for(events: &Receiver<Event>, limit: Duration) -> bool {
    let deadline = Instant::now() + limit;
    loop {
        match events.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(Event::Server(event)) => match &*event {
                ServerEvent::TranscriptLineEvent(line) => {
                    if let Ok(json) = serde_json::to_string(line) {
                        println!("{json}");
                    }
                }
                ServerEvent::ServerErrorEvent(error) => {
                    eprintln!("server error: {}", error.payload.code);
                }
                ServerEvent::SessionStateEvent(state) => {
                    eprintln!("session {}", state.payload.status);
                }
                _ => {}
            },
            Ok(Event::Warning(warning)) => eprintln!("warning: {warning:?}"),
            Ok(Event::Connection(state)) => eprintln!("connection: {state:?}"),
            Ok(Event::Stopped(cause)) => {
                eprintln!("stopped: {cause:?}");
                return true;
            }
            Err(RecvTimeoutError::Timeout) => return false,
            Err(RecvTimeoutError::Disconnected) => return true,
        }
    }
}

fn run() -> Result<(), String> {
    let args = args()?;
    let (mic, mic_probe) = source(SourceKind::Mic, &args.mic)?;
    let mut sources: Vec<Box<dyn AudioSource>> = vec![Box::new(mic)];
    let mut probes = vec![mic_probe];
    if let Some(path) = &args.system {
        let (system, probe) = source(SourceKind::System, path)?;
        sources.push(Box::new(system));
        probes.push(probe);
    }
    let config = SessionConfig::new(
        args.server,
        Token::new(args.token),
        env!("CARGO_PKG_VERSION"),
    );
    let (handle, events) = start(config, sources, &Stopper::new()).map_err(|e| e.to_string())?;
    eprintln!("session_id: {}", handle.session_id());

    while !probes.iter().all(FakeProbe::finished) {
        if print_for(&events, Duration::from_millis(200)) {
            return Err("the session ended before the files did".into());
        }
    }
    eprintln!("audio sent; waiting {} s for results", args.wait);
    print_for(&events, Duration::from_secs(args.wait));
    handle.stop(StopReason::User);
    print_for(&events, Duration::from_secs(1));
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    }
}
