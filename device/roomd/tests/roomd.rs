//! The service against the capture library's fake gateway, with fake hardware. The array always
//! has sound, so audio flows whenever it is allowed to. The only files written are the tests' own
//! token and identity files, in directories named `ignis-roomd-test-*`.

#[path = "../../../crates/ignis-capture/tests/fake_server/mod.rs"]
#[allow(dead_code)]
mod fake_server;

use std::collections::VecDeque;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::sleep;
use std::time::{Duration, Instant};

use fake_server::{Entry, FakeServer, Plan, Script, TOKEN};
use ignis_capture::contracts::{DeviceTokenRequest, FrameSource};
use ignis_capture::{Vad, VAD_WINDOW};
use ignis_roomd::auth::{Auth, AuthTiming};
use ignis_roomd::fake::{self, Controls};
use ignis_roomd::light::{AMBER, GREEN, KNOCK, OFF, WAITING};
use ignis_roomd::service::{Room, Settings};
use serde_json::Value;

/// Anything that is not silence is a voice.
struct Loud;

impl Vad for Loud {
    fn probability(&mut self, window: &[f32; VAD_WINDOW]) -> f32 {
        if window.iter().any(|s| s.abs() > 0.01) {
            1.0
        } else {
            0.0
        }
    }
}

fn tone() -> Vec<f32> {
    (0..16_000).map(|i| (i as f32 * 0.17).sin() * 0.2).collect()
}

fn state_dir() -> PathBuf {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!(
        "ignis-roomd-test-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::SeqCst)
    ));
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn settings(url: &str) -> Settings {
    let mut settings = Settings::new(url.into());
    settings.vad = Arc::new(|| Ok(Box::new(Loud) as Box<dyn Vad>));
    settings.timing.first_retry = Duration::from_millis(300);
    settings.timing.request = Duration::from_secs(2);
    settings
}

fn auth(url: &str, dir: &std::path::Path) -> Auth {
    let identity = DeviceTokenRequest {
        serial: "IGN-ROOM-TEST".into(),
        secret: "not-a-real-secret".into(),
    };
    let timing = AuthTiming {
        retry: Duration::from_millis(100),
        ..AuthTiming::default()
    };
    Auth::new(url.into(), identity, dir.join("token"), timing)
}

struct Rig {
    server: FakeServer,
    room: Room,
    controls: Controls,
    dir: PathBuf,
}

impl Rig {
    fn new(script: Script, leds: usize, pcm: Vec<f32>, wake: bool) -> Self {
        let server = FakeServer::start(Script {
            room: true,
            ..script
        });
        let dir = state_dir();
        let (hardware, controls) = fake::hardware(leds, pcm, wake);
        let room = Room::new(settings(&server.url), auth(&server.url, &dir), hardware);
        *controls.direction.lock().unwrap() = Some(212.0);
        let mut rig = Self {
            server,
            room,
            controls,
            dir,
        };
        rig.run_until("paired", |rig| rig.room.is_paired());
        rig
    }

    fn plain() -> Self {
        Self::new(Script::default(), 12, tone(), false)
    }

    fn run_until(&mut self, what: &str, done: impl Fn(&Self) -> bool) {
        let deadline = Instant::now() + Duration::from_secs(10);
        while !done(self) {
            assert!(Instant::now() < deadline, "timed out: {what}");
            self.room.tick();
            sleep(Duration::from_millis(5));
        }
    }

    fn run_for(&mut self, time: Duration) {
        let end = Instant::now() + time;
        while Instant::now() < end {
            self.room.tick();
            sleep(Duration::from_millis(5));
        }
    }

    fn audio(&self) -> usize {
        self.server
            .log()
            .iter()
            .filter(|e| matches!(e, Entry::Audio { .. }))
            .count()
    }

    fn texts(&self, kind: &str) -> Vec<Value> {
        self.server
            .log()
            .into_iter()
            .filter_map(|e| match e {
                Entry::Text(_, value) if value["type"] == kind => Some(value),
                _ => None,
            })
            .collect()
    }

    fn sessions_created(&self) -> usize {
        posts(&self.server, "/v1/sessions")
    }

    fn listen(&mut self) {
        self.controls.press();
        self.run_until("audio", |rig| rig.audio() > 5);
    }

    /// After a stop: the server has been told and no audio followed `session.stop`.
    fn assert_stopped(&mut self) {
        assert!(!self.controls.array_open(), "the array is still held");
        self.run_until("session.stop", |rig| !rig.texts("session.stop").is_empty());
        self.run_for(Duration::from_millis(150));
        let log = self.server.log();
        let stop = log
            .iter()
            .position(|e| matches!(e, Entry::Text(_, v) if v["type"] == "session.stop"))
            .unwrap();
        assert!(
            !log[stop..].iter().any(|e| matches!(e, Entry::Audio { .. })),
            "audio after session.stop"
        );
    }
}

fn posts(server: &FakeServer, path: &str) -> usize {
    server
        .log()
        .iter()
        .filter(|e| **e == Entry::Post(path.into()))
        .count()
}

#[test]
fn while_phones_wait_the_ring_pulses_and_the_button_lets_them_in() {
    let knocks: Arc<Mutex<VecDeque<u64>>> = Arc::default();
    let script = Script {
        knocks: knocks.clone(),
        ..Script::default()
    };
    let mut rig = Rig::new(script, 12, tone(), false);
    rig.listen();

    knocks.lock().unwrap().push_back(2);
    rig.run_until("white", |rig| rig.controls.colour() == Some(KNOCK));
    rig.run_until("green", |rig| rig.controls.colour() == Some(GREEN));
    rig.run_until("white again", |rig| rig.controls.colour() == Some(KNOCK));
    rig.controls.press();
    rig.run_until("join.accept", |rig| !rig.texts("join.accept").is_empty());
    rig.run_for(Duration::from_millis(600));
    assert_eq!(rig.controls.colour(), Some(GREEN));
    assert!(
        rig.texts("session.stop").is_empty(),
        "the press also stopped"
    );
    assert!(rig.controls.array_open());

    // The phones gave up: the next press stops, and admits nobody.
    knocks.lock().unwrap().push_back(1);
    rig.run_until("white", |rig| rig.controls.colour() == Some(KNOCK));
    knocks.lock().unwrap().push_back(0);
    rig.run_for(Duration::from_millis(100));
    for _ in 0..10 {
        assert_eq!(rig.controls.colour(), Some(GREEN));
        rig.run_for(Duration::from_millis(50));
    }
    rig.controls.press();
    rig.run_until("idle", |rig| rig.room.is_idle());
    rig.assert_stopped();
    assert_eq!(rig.texts("join.accept").len(), 1);
    assert_eq!(rig.controls.colour(), Some(OFF));
}

#[test]
fn while_phones_wait_holding_the_button_stops_and_admits_nobody() {
    let knocks: Arc<Mutex<VecDeque<u64>>> = Arc::default();
    let script = Script {
        knocks: knocks.clone(),
        ..Script::default()
    };
    let mut rig = Rig::new(script, 12, tone(), false);
    rig.listen();
    knocks.lock().unwrap().push_back(1);
    rig.run_until("white", |rig| rig.controls.colour() == Some(KNOCK));

    let held = Instant::now();
    rig.controls.hold();
    rig.run_for(Duration::from_millis(1500));
    assert!(!rig.room.is_idle(), "stopped before two seconds");
    assert!(
        rig.texts("join.accept").is_empty(),
        "admitted on the way down"
    );
    rig.run_until("idle", |rig| rig.room.is_idle());
    assert!(held.elapsed() >= Duration::from_secs(2));
    // Letting go does nothing more.
    rig.controls.release();
    rig.run_for(Duration::from_millis(200));
    rig.assert_stopped();
    assert!(rig.texts("join.accept").is_empty());
    assert_eq!(rig.sessions_created(), 1);
}

#[test]
fn a_release_after_the_phones_gave_up_does_nothing() {
    let knocks: Arc<Mutex<VecDeque<u64>>> = Arc::default();
    let script = Script {
        knocks: knocks.clone(),
        ..Script::default()
    };
    let mut rig = Rig::new(script, 12, tone(), false);
    rig.listen();
    knocks.lock().unwrap().push_back(1);
    rig.run_until("white", |rig| rig.controls.colour() == Some(KNOCK));
    rig.controls.hold();
    rig.run_for(Duration::from_millis(50));
    knocks.lock().unwrap().push_back(0);
    rig.run_for(Duration::from_millis(100));
    rig.controls.release();
    rig.run_for(Duration::from_millis(200));
    assert!(!rig.room.is_idle());
    assert!(rig.texts("join.accept").is_empty());
    assert_eq!(rig.controls.colour(), Some(GREEN));
}

#[test]
fn nothing_happens_until_the_button_and_the_button_ends_it() {
    let mut rig = Rig::plain();
    rig.run_for(Duration::from_millis(200));
    assert_eq!(rig.sessions_created(), 0);
    assert_eq!(rig.controls.array_plays(), 0);
    assert_eq!(rig.controls.colour(), Some(OFF));

    rig.listen();
    assert_eq!(rig.controls.colour(), Some(GREEN));
    assert!(rig
        .controls
        .ring
        .lock()
        .unwrap()
        .iter()
        .all(|f| f.len() == 12));
    rig.run_until("directions", |rig| rig.texts("doa").len() >= 3);
    let doa = &rig.texts("doa")[0];
    assert_eq!(doa["angle_deg"], 212.0);
    assert!(doa["energy"].as_f64().unwrap() > 0.05);
    let log = rig.server.log();
    let active = log.iter().position(|e| *e == Entry::Active(1)).unwrap();
    assert!(
        !log[..active]
            .iter()
            .any(|e| matches!(e, Entry::Audio { .. })),
        "audio before the session was active"
    );
    assert!(log
        .iter()
        .all(|e| !matches!(e, Entry::Audio { source, .. } if *source != FrameSource::Room)));
    let start = &rig.texts("session.start")[0];
    assert_eq!(start["sources"], serde_json::json!(["room"]));
    assert_eq!(start["client"]["kind"], "room");

    rig.controls.press();
    rig.run_until("idle", |rig| rig.room.is_idle());
    assert_eq!(rig.controls.colour(), Some(OFF));
    rig.assert_stopped();
}

#[test]
fn a_muted_room_reads_and_sends_nothing() {
    let mut rig = Rig::new(Script::default(), 24, tone(), true);
    rig.controls.mute.store(true, Ordering::SeqCst);
    rig.run_for(Duration::from_millis(100));
    let plays = rig.controls.array_plays();
    let heard = rig.controls.wake_heard.load(Ordering::SeqCst);
    assert!(!rig.controls.array_open());
    rig.controls.press();
    rig.controls.wake.store(true, Ordering::SeqCst);
    rig.run_for(Duration::from_millis(300));
    assert_eq!(rig.controls.array_plays(), plays);
    assert_eq!(rig.controls.wake_heard.load(Ordering::SeqCst), heard);
    assert_eq!(rig.sessions_created(), 0);
    assert_eq!(rig.controls.colour(), Some(AMBER));
    // The press made while muted is not kept.
    rig.controls.wake.store(false, Ordering::SeqCst);
    rig.controls.mute.store(false, Ordering::SeqCst);
    rig.run_for(Duration::from_millis(200));
    assert_eq!(rig.sessions_created(), 0);
    assert_eq!(rig.controls.colour(), Some(WAITING));
    assert!(rig
        .controls
        .ring
        .lock()
        .unwrap()
        .iter()
        .all(|f| f.len() == 24));
}

#[test]
fn the_mute_switch_stops_a_session_and_unmuting_starts_nothing() {
    for fault in [false, true] {
        let mut rig = Rig::plain();
        rig.listen();
        let switch = if fault {
            &rig.controls.mute_fault
        } else {
            &rig.controls.mute
        }
        .clone();
        switch.store(true, Ordering::SeqCst);
        rig.room.tick();
        assert!(!rig.controls.array_open());
        assert_eq!(rig.controls.colour(), Some(AMBER));
        rig.assert_stopped();
        switch.store(false, Ordering::SeqCst);
        rig.run_for(Duration::from_millis(200));
        assert_eq!(rig.sessions_created(), 1);
        assert_eq!(rig.controls.colour(), Some(OFF));
    }
}

#[test]
fn a_press_or_the_switch_while_starting_captures_nothing() {
    for mute in [false, true] {
        let script = Script {
            ack_delay: Duration::from_millis(500),
            ..Script::default()
        };
        let mut rig = Rig::new(script, 12, tone(), false);
        rig.controls.press();
        rig.run_until("session.start", |rig| {
            !rig.texts("session.start").is_empty()
        });
        if mute {
            rig.controls.mute.store(true, Ordering::SeqCst);
        } else {
            rig.controls.press();
        }
        rig.run_until("idle", |rig| rig.room.is_idle());
        rig.run_for(Duration::from_millis(700));
        assert_eq!(rig.controls.array_plays(), 0);
        assert_eq!(rig.audio(), 0);
        assert!(!rig.controls.array_open());
    }
}

#[test]
fn a_stop_by_the_server_is_final() {
    // A spoken "Ignis, stop" can only reach the device as this state.
    let script = Script {
        sockets: [Plan::Stopped(10)].into(),
        ..Script::default()
    };
    let mut rig = Rig::new(script, 12, tone(), false);
    rig.controls.press();
    rig.run_until("audio", |rig| rig.audio() >= 10);
    rig.run_until("idle again", |rig| rig.room.is_idle());
    rig.run_for(Duration::from_millis(300));
    assert_eq!(rig.sessions_created(), 1);
    assert!(!rig.controls.array_open());
    assert_eq!(rig.controls.colour(), Some(OFF));
}

#[test]
fn the_ring_is_amber_while_the_connection_is_away() {
    let script = Script {
        sockets: [Plan::Cut(10)].into(),
        ..Script::default()
    };
    let mut rig = Rig::new(script, 12, tone(), false);
    rig.controls.press();
    rig.run_until("paused", |rig| rig.controls.colour() == Some(AMBER));
    rig.run_until("back", |rig| rig.controls.colour() == Some(GREEN));
    rig.room.shutdown();
    assert_eq!(rig.controls.colour(), Some(OFF));
    rig.assert_stopped();
}

#[test]
fn a_lost_array_ends_the_session() {
    let mut rig = Rig::plain();
    rig.listen();
    rig.controls.lose_array();
    rig.run_until("idle", |rig| rig.room.is_idle());
    assert_eq!(rig.controls.colour(), Some(OFF));
    rig.assert_stopped();
}

#[test]
fn a_ring_that_cannot_light_keeps_the_array_silent() {
    let mut rig = Rig::plain();
    rig.run_for(Duration::from_millis(50));
    rig.controls.ring_fault.store(true, Ordering::SeqCst);
    rig.controls.press();
    rig.run_until("a start", |rig| rig.sessions_created() == 1);
    rig.run_until("idle", |rig| rig.room.is_idle());
    assert_eq!(rig.controls.array_plays(), 0);
    assert_eq!(rig.audio(), 0);
}

#[test]
fn the_wake_phrase_is_listened_for_here_and_starts_a_session() {
    let mut rig = Rig::new(Script::default(), 12, tone(), true);
    rig.run_until("listening locally", |rig| {
        rig.controls.wake_heard.load(Ordering::SeqCst) > 1_000
    });
    assert_eq!(rig.sessions_created(), 0);
    assert_eq!(rig.audio(), 0);
    assert_eq!(rig.controls.colour(), Some(WAITING));
    rig.controls.wake.store(true, Ordering::SeqCst);
    rig.run_until("audio", |rig| rig.audio() > 5);
    assert_eq!(rig.controls.colour(), Some(GREEN));
    // After the session the room waits again.
    rig.controls.press();
    rig.run_until("waiting again", |rig| {
        rig.room.is_idle() && rig.controls.colour() == Some(WAITING)
    });
    assert!(rig.controls.array_open());
    // Muted is not waiting.
    rig.controls.mute.store(true, Ordering::SeqCst);
    rig.room.tick();
    assert_eq!(rig.controls.colour(), Some(AMBER));
    assert!(!rig.controls.array_open());
    rig.room.shutdown();
    assert!(!rig.controls.array_open());
}

#[test]
fn a_ring_that_cannot_show_waiting_keeps_the_wake_phrase_unheard() {
    let server = FakeServer::start(Script {
        room: true,
        ..Script::default()
    });
    let dir = state_dir();
    let (hardware, controls) = fake::hardware(12, tone(), true);
    controls.ring_fault.store(true, Ordering::SeqCst);
    let mut room = Room::new(settings(&server.url), auth(&server.url, &dir), hardware);
    let deadline = Instant::now() + Duration::from_secs(5);
    while !room.is_paired() {
        assert!(Instant::now() < deadline);
        room.tick();
        sleep(Duration::from_millis(5));
    }
    for _ in 0..20 {
        room.tick();
        sleep(Duration::from_millis(5));
    }
    assert_eq!(controls.array_plays(), 0);
    assert_eq!(controls.wake_heard.load(Ordering::SeqCst), 0);
    assert!(!controls.array_open());
}

#[test]
fn silence_sends_no_audio_and_no_direction_and_ignis_is_heard() {
    let script = Script {
        speak: Some("greeting"),
        ..Script::default()
    };
    let mut rig = Rig::new(script, 12, vec![0.0; 16_000], false);
    rig.controls.press();
    rig.run_until("the greeting", |rig| {
        rig.controls
            .speakers
            .lock()
            .unwrap()
            .iter()
            .any(|s| s.played() > 0)
    });
    rig.run_for(Duration::from_millis(400));
    assert_eq!(rig.audio(), 0);
    assert!(rig.texts("doa").is_empty());
}

#[test]
fn the_device_polls_until_paired_and_keeps_its_token_to_itself() {
    let server = FakeServer::start(Script {
        room: true,
        tokens: [404, 404, 200].into(),
        ..Script::default()
    });
    let dir = state_dir();
    let (hardware, controls) = fake::hardware(1, tone(), true);
    let mut room = Room::new(settings(&server.url), auth(&server.url, &dir), hardware);
    controls.press();
    let deadline = Instant::now() + Duration::from_secs(5);
    while !room.is_paired() {
        assert!(Instant::now() < deadline);
        // Not paired: no session, and the array is not even listened to.
        assert_eq!(controls.array_plays(), 0);
        room.tick();
        sleep(Duration::from_millis(5));
    }
    assert!(room.is_idle(), "the earlier press was kept");
    assert_eq!(posts(&server, "/v1/devices/room/token"), 3);
    assert_eq!(posts(&server, "/v1/sessions"), 0);
    let token = dir.join("token");
    assert_eq!(fs::read_to_string(&token).unwrap(), TOKEN);
    let mode = fs::metadata(&token).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o600);
    // A restart uses the kept token without asking.
    assert!(auth(&server.url, &dir).token().is_some());
    assert_eq!(posts(&server, "/v1/devices/room/token"), 3);
}

#[test]
fn a_refused_token_is_forgotten_and_asked_for_again() {
    let script = Script {
        refuse_create: Some(401),
        tokens: [200, 404].into(),
        ..Script::default()
    };
    let mut rig = Rig::new(script, 12, tone(), false);
    rig.controls.press();
    rig.run_until("unpaired", |rig| !rig.room.is_paired());
    assert!(!rig.dir.join("token").exists());
    assert_eq!(rig.controls.array_plays(), 0);
    rig.run_until("paired again", |rig| rig.room.is_paired());
}

#[test]
fn the_identity_file_must_be_private() {
    let dir = state_dir();
    let path = dir.join("identity.json");
    fs::write(&path, r#"{"serial":"s","secret":"x"}"#).unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
    assert!(ignis_roomd::config::identity(&path).is_err());
    fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
    assert_eq!(ignis_roomd::config::identity(&path).unwrap().serial, "s");
}
