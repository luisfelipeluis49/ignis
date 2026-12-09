use std::sync::atomic::Ordering;

use ignis_capture::platform::CallEvent;
use ignis_capture::{Event, StopCause, StopReason};
use serde_json::{json, Value};

use super::{server_event, zoom, Rig, IDLE};
use crate::settings::{Marker, Settings};
use crate::ui::{CapturePhase, EarRequest};

fn speaking(kind: &str, payload: Value) -> Event {
    server_event(json!({
        "v": "1.0", "event_id": "evt_1", "seq": 1, "type": kind, "session_id": "ses_1",
        "at": "2026-11-26T10:00:00.000Z", "payload": payload,
    }))
}

const PRACTISING: &str = "capture practice active [mic] []";

#[test]
fn a_practice_is_the_microphone_only_says_when_ignis_speaks_and_ends_without_an_error() {
    let rig = Rig::new();
    rig.controller.start_practice().unwrap();
    assert_eq!(
        rig.log.all(),
        [
            "capture practice starting [mic] []",
            "start practice [mic] on default",
            PRACTISING
        ]
    );
    rig.say(speaking(
        "ignis.speaking",
        json!({ "text": "Hi", "language": "en", "reason": "practice" }),
    ));
    rig.say(speaking(
        "ignis.speaking.ended",
        json!({ "reason": "practice", "interrupted": false }),
    ));
    rig.say(Event::Stopped(StopCause::ServerStopped));
    rig.log.wait_for(IDLE);
    assert!(rig.log.position("speaking true") < rig.log.position("speaking false"));
    assert!(!rig.log.all().iter().any(|e| e.starts_with("error")));

    // Again at once.
    rig.controller.start_practice().unwrap();
    assert_eq!(rig.phase(), CapturePhase::Active);
    rig.controller.stop(StopReason::User);
    assert_eq!(rig.phase(), CapturePhase::Idle);
}

#[test]
fn a_call_that_ends_does_not_end_a_practice() {
    let rig = Rig::new();
    rig.controller.on_call(CallEvent::Started(zoom(None)));
    rig.controller.start_practice().unwrap();
    rig.controller.on_call(CallEvent::Ended);
    assert_eq!(rig.phase(), CapturePhase::Active);
}

#[test]
fn the_screen_sharing_switch_is_off_again_when_the_session_ends() {
    let rig = Rig::new();
    rig.start_both();
    rig.controller.set_screen_sharing(true);
    rig.controller.set_screen_sharing(true);
    assert!(rig.controller.status().screen_sharing);
    rig.controller.stop(StopReason::User);
    assert!(!rig.controller.status().screen_sharing);
    assert!(rig.log.position("screen sharing true") < rig.log.position("screen sharing false"));
}

#[test]
fn asked_words_are_said_only_once_switched_on_also_during_a_meeting() {
    let rig = Rig::new();
    assert!(!rig.controller.status().say_asked_words);
    rig.start_both();
    let config = rig.script.config.lock().unwrap();
    let heard = config.as_ref().unwrap().ear.clone();
    drop(config);
    assert!(!heard.load(Ordering::SeqCst));
    for on in [true, false, true] {
        rig.controller
            .set_say_asked_words(EarRequest { on })
            .unwrap();
        assert_eq!(heard.load(Ordering::SeqCst), on);
        assert_eq!(rig.ear.say_asked_words(), on);
        assert_eq!(rig.controller.status().say_asked_words, on);
    }
}

#[test]
fn the_switch_is_kept_between_runs_and_off_by_default() {
    let dir = std::env::temp_dir().join(format!("ignis-ear-{}", std::process::id()));
    let settings = Marker(Some(dir.clone()));
    assert!(!settings.say_asked_words());
    settings.set_say_asked_words(false).unwrap();
    settings.set_say_asked_words(true).unwrap();
    assert!(Marker(Some(dir.clone())).say_asked_words());
    settings.set_say_asked_words(false).unwrap();
    assert!(!settings.say_asked_words());
    std::fs::remove_dir_all(dir).unwrap();
    assert!(!Marker(None).say_asked_words());
    assert!(Marker(None).set_say_asked_words(true).is_err());
}
