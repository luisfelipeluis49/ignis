//! `ignis-roomd`. No adapter for the real array, ring, button or sense line exists yet, so the
//! only way to run it is `--fake`: commands on standard input (button, hold, release, mute, unmute, wake, quit)
//! stand for the hardware, and the array hears silence.

use std::io::BufRead;
use std::process::ExitCode;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use ignis_roomd::auth::{Auth, AuthTiming};
use ignis_roomd::config::{identity, Config};
use ignis_roomd::fake::{self, Controls};
use ignis_roomd::notify::Notify;
use ignis_roomd::service::{Room, Settings};

const TICK: Duration = Duration::from_millis(20);
/// Well inside the unit's WatchdogSec. Sent by the main loop only: a loop that hangs is restarted.
const WATCHDOG: Duration = Duration::from_secs(5);

fn commands(controls: Controls, quit: Arc<AtomicBool>) {
    thread::spawn(move || {
        for line in std::io::stdin().lock().lines().map_while(Result::ok) {
            match line.trim() {
                "button" => controls.press(),
                "hold" => controls.hold(),
                "release" => controls.release(),
                "mute" => controls.mute.store(true, Ordering::SeqCst),
                "unmute" => controls.mute.store(false, Ordering::SeqCst),
                "wake" => controls.wake.store(true, Ordering::SeqCst),
                "quit" => quit.store(true, Ordering::SeqCst),
                _ => eprintln!("ignis-roomd: button, hold, release, mute, unmute, wake or quit"),
            }
        }
    });
}

/// Sets the flag on SIGTERM or SIGINT, so that the array is released and the server told.
fn on_signal(quit: Arc<AtomicBool>) -> std::io::Result<()> {
    use tokio::signal::unix::{signal, SignalKind};
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    let (mut term, mut int) = {
        let _entered = runtime.enter();
        (
            signal(SignalKind::terminate())?,
            signal(SignalKind::interrupt())?,
        )
    };
    thread::spawn(move || {
        runtime.block_on(async {
            tokio::select! {
                _ = term.recv() => {}
                _ = int.recv() => {}
            }
        });
        quit.store(true, Ordering::SeqCst);
    });
    Ok(())
}

fn run() -> Result<(), String> {
    if std::env::args().skip(1).collect::<Vec<_>>() != ["--fake"] {
        return Err("no hardware adapters in this build yet; run with --fake".into());
    }
    let config = Config::from_env(|name| std::env::var(name).ok())?;
    let identity = identity(&config.identity)?;
    let (hardware, controls) = fake::hardware(config.ring_leds, vec![0.0; 16_000], false);
    let auth = Auth::new(
        config.server_url.clone(),
        identity,
        config.token_file,
        AuthTiming::default(),
    );
    let quit = Arc::new(AtomicBool::new(false));
    on_signal(quit.clone()).map_err(|e| e.to_string())?;
    commands(controls, quit.clone());
    let mut room = Room::new(Settings::new(config.server_url), auth, hardware);
    let notify = Notify::new(std::env::var("NOTIFY_SOCKET").ok());
    notify.send("READY=1");
    let mut told = Instant::now();
    while !quit.load(Ordering::SeqCst) {
        room.tick();
        if told.elapsed() >= WATCHDOG {
            notify.send("WATCHDOG=1");
            told = Instant::now();
        }
        thread::sleep(TICK);
    }
    notify.send("STOPPING=1");
    room.shutdown();
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("ignis-roomd: {error}");
            ExitCode::FAILURE
        }
    }
}
