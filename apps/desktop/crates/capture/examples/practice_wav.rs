//! A practice against a running stack, without devices: a WAV file is the microphone and a fake
//! output stands for the speakers. Used by `apps/desktop/check/practice-smoke.sh`.
//!
//!   IGNIS_TOKEN=... practice_wav <server> <mic.wav> [--hold]
//!
//! With `--hold` the output never plays what it is given, so Ignis is still speaking when the file
//! talks. Prints one line of counts: never the token, never text.

use std::process::ExitCode;
use std::sync::mpsc::Receiver;
use std::time::{Duration, Instant};

use ignis_capture::contracts::{ServerEvent, SessionMode};
use ignis_capture::platform::{FakeOutput, FakeOutputProbe, FakeSource, SourceKind};
use ignis_capture::{start_with, Event, Processing, SessionConfig, StopReason, Stopper, Token};

#[derive(Default)]
struct Seen {
    lines: usize,
    interrupted: usize,
    errors: Vec<String>,
}

fn watch(events: &Receiver<Event>, heard: &FakeOutputProbe, hold: bool, seen: &mut Seen) {
    if !hold {
        heard.drain();
    }
    match events.recv_timeout(Duration::from_millis(20)) {
        Ok(Event::Server(event)) => match *event {
            ServerEvent::IgnisSpeakingEvent(_) => seen.lines += 1,
            ServerEvent::IgnisSpeakingEndedEvent(ended) if ended.payload.interrupted => {
                seen.interrupted += 1;
            }
            ServerEvent::ServerErrorEvent(error) => seen.errors.push(error.payload.code),
            _ => {}
        },
        Ok(Event::Warning(warning)) => eprintln!("warning: {warning:?}"),
        _ => {}
    }
}

fn run() -> Result<(), String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [server, wav, rest @ ..] = args.as_slice() else {
        return Err("usage: practice_wav <server> <mic.wav> [--hold]".into());
    };
    let hold = rest.iter().any(|arg| arg == "--hold");
    let token = std::env::var("IGNIS_TOKEN").map_err(|_| "IGNIS_TOKEN is not set")?;

    let mut reader = hound::WavReader::open(wav).map_err(|e| e.to_string())?;
    let rate = reader.spec().sample_rate;
    let samples: Vec<f32> = reader
        .samples::<i16>()
        .map(|s| s.map(|s| f32::from(s) / 32_768.0))
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    let mic = FakeSource::new(SourceKind::Mic, rate, samples);
    let probe = mic.probe();
    let (output, heard) = FakeOutput::new();

    let mut config = SessionConfig::new(server, Token::new(token), env!("CARGO_PKG_VERSION"));
    config.mode = SessionMode::Practice;
    let processing = Processing {
        output: Box::new(output),
        ..Processing::default()
    };
    let (handle, events) = start_with(config, vec![Box::new(mic)], &Stopper::new(), processing)
        .map_err(|e| e.to_string())?;

    let mut seen = Seen::default();
    let limit = Instant::now() + Duration::from_secs(60);
    while !probe.finished() && Instant::now() < limit {
        watch(&events, &heard, hold, &mut seen);
    }
    let tail = Instant::now() + Duration::from_secs(5);
    while Instant::now() < tail {
        watch(&events, &heard, hold, &mut seen);
    }
    let cleared = heard.cleared();
    handle.stop(StopReason::User);
    println!(
        "lines={} interrupted={} played={} cleared={} output_open={} mic_open={} errors={}",
        seen.lines,
        seen.interrupted,
        heard.played(),
        cleared,
        heard.is_open(),
        probe.is_open(),
        seen.errors.join(",")
    );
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
