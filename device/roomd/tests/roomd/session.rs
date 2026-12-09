use std::sync::atomic::Ordering;
use std::thread::sleep;
use std::time::Duration;

use ignis_capture::contracts::FrameSource;
use ignis_roomd::fake;
use ignis_roomd::light::{AMBER, GREEN, OFF, WAITING};
use ignis_roomd::service::Room;

use crate::fake_server::{Entry, FakeServer, Plan, Script};
use crate::rig::{auth, settings, state_dir, tone, Rig};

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
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    while !room.is_paired() {
        assert!(std::time::Instant::now() < deadline);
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
