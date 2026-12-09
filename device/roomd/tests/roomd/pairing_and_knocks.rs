use std::collections::VecDeque;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::sync::{Arc, Mutex};
use std::thread::sleep;
use std::time::{Duration, Instant};

use ignis_roomd::fake;
use ignis_roomd::light::{GREEN, KNOCK, OFF};
use ignis_roomd::service::Room;

use crate::fake_server::{FakeServer, Script, TOKEN};
use crate::rig::{auth, posts, settings, state_dir, tone, Rig};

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
