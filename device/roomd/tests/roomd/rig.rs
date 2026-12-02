use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread::sleep;
use std::time::{Duration, Instant};

use ignis_capture::contracts::DeviceTokenRequest;
use ignis_capture::{Vad, VAD_WINDOW};
use ignis_roomd::auth::{Auth, AuthTiming};
use ignis_roomd::fake::{self, Controls};
use ignis_roomd::service::{Room, Settings};
use serde_json::Value;

use crate::fake_server::{Entry, FakeServer, Script};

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

pub(super) fn tone() -> Vec<f32> {
    (0..16_000).map(|i| (i as f32 * 0.17).sin() * 0.2).collect()
}

pub(super) fn state_dir() -> PathBuf {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!(
        "ignis-roomd-test-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::SeqCst)
    ));
    fs::create_dir_all(&dir).unwrap();
    dir
}

pub(super) fn settings(url: &str) -> Settings {
    let mut settings = Settings::new(url.into());
    settings.vad = Arc::new(|| Ok(Box::new(Loud) as Box<dyn Vad>));
    settings.timing.first_retry = Duration::from_millis(300);
    settings.timing.request = Duration::from_secs(2);
    settings
}

pub(super) fn auth(url: &str, dir: &std::path::Path) -> Auth {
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

pub(super) struct Rig {
    pub(super) server: FakeServer,
    pub(super) room: Room,
    pub(super) controls: Controls,
    pub(super) dir: PathBuf,
}

impl Rig {
    pub(super) fn new(script: Script, leds: usize, pcm: Vec<f32>, wake: bool) -> Self {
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

    pub(super) fn plain() -> Self {
        Self::new(Script::default(), 12, tone(), false)
    }

    pub(super) fn run_until(&mut self, what: &str, done: impl Fn(&Self) -> bool) {
        let deadline = Instant::now() + Duration::from_secs(10);
        while !done(self) {
            assert!(Instant::now() < deadline, "timed out: {what}");
            self.room.tick();
            sleep(Duration::from_millis(5));
        }
    }

    pub(super) fn run_for(&mut self, time: Duration) {
        let end = Instant::now() + time;
        while Instant::now() < end {
            self.room.tick();
            sleep(Duration::from_millis(5));
        }
    }

    pub(super) fn audio(&self) -> usize {
        self.server
            .log()
            .iter()
            .filter(|e| matches!(e, Entry::Audio { .. }))
            .count()
    }

    pub(super) fn texts(&self, kind: &str) -> Vec<Value> {
        self.server
            .log()
            .into_iter()
            .filter_map(|e| match e {
                Entry::Text(_, value) if value["type"] == kind => Some(value),
                _ => None,
            })
            .collect()
    }

    pub(super) fn sessions_created(&self) -> usize {
        posts(&self.server, "/v1/sessions")
    }

    pub(super) fn listen(&mut self) {
        self.controls.press();
        self.run_until("audio", |rig| rig.audio() > 5);
    }

    /// After a stop: the server has been told and no audio followed `session.stop`.
    pub(super) fn assert_stopped(&mut self) {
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

pub(super) fn posts(server: &FakeServer, path: &str) -> usize {
    server
        .log()
        .iter()
        .filter(|e| **e == Entry::Post(path.into()))
        .count()
}
