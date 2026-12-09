use std::thread;

use ignis_capture::platform::{CallEvent, CaptureError, SourceKind};
use ignis_capture::{ConnectionState, Event, StartError, StopCause, StopReason, Warning};
use ignis_contracts::{AudioSource, FeedbackVerdict};
use serde_json::json;

use super::fakes::Plan;
use super::{example, server_event, zoom, Rig, ACTIVE_BOTH, IDLE, STARTING_BOTH, STOPPING_BOTH};
use crate::ui::{CapturePhase, CaptureWarning, DetectedCall, FeedbackRequest, StartRequest};

fn line_event() -> Event {
    server_event(
        serde_json::from_str(include_str!(
            "../../../../../../packages/contracts/examples/events/transcript.line.json"
        ))
        .unwrap(),
    )
}

#[test]
fn cards_reach_the_webview_and_feedback_goes_only_to_a_running_session() {
    let rig = Rig::new();
    let feedback = || {
        rig.controller
            .feedback(FeedbackRequest {
                intervention_id: "int_015".into(),
                verdict: FeedbackVerdict::Dismissed,
            })
            .map_err(|failure| failure.code)
    };
    assert_eq!(feedback(), Err("not_ready".into()));

    rig.start_both();
    rig.say(example(include_str!(
        "../../../../../../packages/contracts/examples/events/card.shown.json"
    )));
    rig.say(example(include_str!(
        "../../../../../../packages/contracts/examples/events/suggestion.shown.json"
    )));
    rig.say(example(include_str!(
        "../../../../../../packages/contracts/examples/events/card.cleared.json"
    )));
    rig.log.wait_for("card cleared int_015");
    assert!(rig.log.position("card int_015") < rig.log.position("suggestion int_016"));
    assert_eq!(feedback(), Ok(()));
    rig.log.wait_for("feedback int_015 dismissed");

    rig.controller.stop(StopReason::User);
    assert_eq!(feedback(), Err("not_ready".into()));
}

#[test]
fn starting_is_said_before_any_device_opens_and_idle_only_after_the_release() {
    let rig = Rig::new();
    rig.start_both();
    assert_eq!(
        rig.log.all(),
        [STARTING_BOTH, "start [mic,system] on default", ACTIVE_BOTH]
    );
    assert!(rig.controller.is_on());

    rig.log.clear();
    rig.controller.stop(StopReason::User);
    assert_eq!(
        rig.log.all(),
        [
            "stopped by person",
            STOPPING_BOTH,
            "cancel user",
            "stopped user",
            IDLE
        ]
    );
    assert!(!rig.controller.is_on());
}

#[test]
fn stop_does_nothing_when_idle_and_a_second_start_is_refused() {
    let rig = Rig::new();
    rig.controller.stop(StopReason::User);
    assert_eq!(rig.log.all(), Vec::<String>::new());

    rig.start_both();
    assert_eq!(rig.start(&[AudioSource::Mic]), Err("not_ready".into()));
    assert_eq!(rig.phase(), CapturePhase::Active);
}

#[test]
fn two_stops_at_once_both_return_only_when_it_is_over() {
    let rig = Rig::new();
    rig.start_both();
    let others: Vec<_> = (0..3)
        .map(|_| {
            let controller = rig.controller.clone();
            let log = rig.log.clone();
            thread::spawn(move || {
                controller.stop(StopReason::User);
                assert!(log.all().iter().any(|e| e == IDLE));
            })
        })
        .collect();
    for other in others {
        other.join().unwrap();
    }
    assert_eq!(rig.log.all().iter().filter(|e| *e == IDLE).count(), 1);
    assert_eq!(
        rig.log
            .all()
            .iter()
            .filter(|e| *e == "stopped user")
            .count(),
        1
    );
}

#[test]
fn stop_while_starting_cancels_and_the_start_does_not_fail() {
    for plan in [Plan::Hang, Plan::HangThenSucceed] {
        let succeeds = matches!(plan, Plan::HangThenSucceed);
        let rig = Rig::new();
        rig.plan(plan);
        let controller = rig.controller.clone();
        let starting = thread::spawn(move || {
            controller.start(StartRequest {
                sources: vec![AudioSource::Mic],
            })
        });
        rig.log.wait_for("start [mic] on default");
        rig.controller.stop(StopReason::User);
        assert_eq!(rig.phase(), CapturePhase::Idle);
        assert!(starting.join().unwrap().is_ok());
        let log = rig.log.all();
        assert!(!log.iter().any(|e| e.starts_with("capture active")));
        assert!(!log.iter().any(|e| e.starts_with("error")));
        if succeeds {
            assert!(rig.log.position("stopped user") < rig.log.position(IDLE));
        }
    }
}

#[test]
fn nothing_but_start_ever_starts() {
    let rig = Rig::new();
    rig.controller
        .on_call(CallEvent::Started(zoom(Some("speakers"))));
    rig.controller
        .on_call(CallEvent::OutputChanged(zoom(Some("headset"))));
    let status = rig.controller.status();
    assert_eq!(
        status.call,
        Some(DetectedCall {
            app: Some("Zoom".into())
        })
    );
    assert_eq!(status.capture.phase, CapturePhase::Idle);
    rig.controller.on_call(CallEvent::Ended);
    assert_eq!(rig.log.all(), ["call detected Zoom", "call ended"]);
    assert!(rig.controller.status().call.is_none());
}

#[test]
fn a_call_end_stops_capture_and_then_says_so() {
    let rig = Rig::new();
    rig.controller
        .on_call(CallEvent::Started(zoom(Some("speakers"))));
    rig.start_both();
    rig.log.clear();
    rig.controller.on_call(CallEvent::Ended);
    assert_eq!(
        rig.log.all(),
        [
            STOPPING_BOTH,
            "cancel call_ended",
            "stopped call_ended",
            IDLE,
            "call ended"
        ]
    );
}

/// The tray's Stop is `stop(User)` too. A call end alone never says it (the test above).
#[test]
fn the_persons_stop_is_said_once_and_before_the_call_end() {
    let rig = Rig::new();
    rig.controller.on_call(CallEvent::Started(zoom(None)));
    rig.start_both();
    rig.controller.stop(StopReason::User);
    rig.controller.stop(StopReason::User);
    rig.controller.on_call(CallEvent::Ended);
    let said = rig.log.all();
    assert_eq!(said.iter().filter(|e| *e == "stopped by person").count(), 1);
    assert!(rig.log.position("stopped by person") < rig.log.position("call ended"));
}

#[test]
fn a_call_end_while_starting_stops_it_too() {
    let rig = Rig::new();
    rig.controller.on_call(CallEvent::Started(zoom(None)));
    rig.plan(Plan::Hang);
    let controller = rig.controller.clone();
    let starting = thread::spawn(move || {
        controller.start(StartRequest {
            sources: vec![AudioSource::Mic],
        })
    });
    rig.log.wait_for("start [mic] on default");
    rig.controller.on_call(CallEvent::Ended);
    assert!(starting.join().unwrap().is_ok());
    assert!(rig.log.position(IDLE) < rig.log.position("call ended"));
}

#[test]
fn the_system_audio_follows_the_call_or_warns() {
    // Followed.
    let rig = Rig::new();
    rig.controller
        .on_call(CallEvent::Started(zoom(Some("headset"))));
    rig.start_both();
    rig.log.wait_for("start [mic,system] on headset");
    assert!(rig.controller.status().capture.warnings.is_empty());
    // It moves, and comes back.
    rig.controller
        .on_call(CallEvent::OutputChanged(zoom(Some("speakers"))));
    assert_eq!(
        rig.controller.status().capture.warnings,
        [CaptureWarning::OutputDeviceMismatch]
    );
    rig.controller
        .on_call(CallEvent::OutputChanged(zoom(Some("headset"))));
    assert!(rig.controller.status().capture.warnings.is_empty());

    // The operating system does not say where the call plays.
    let rig = Rig::new();
    rig.controller.on_call(CallEvent::Started(zoom(None)));
    rig.start_both();
    assert_eq!(
        rig.controller.status().capture.warnings,
        [CaptureWarning::OutputDeviceMismatch]
    );

    // Microphone only: there is no other side to miss.
    let rig = Rig::new();
    rig.controller.on_call(CallEvent::Started(zoom(None)));
    rig.start(&[AudioSource::Mic]).unwrap();
    assert!(rig.controller.status().capture.warnings.is_empty());

    // Captured from the default device, which the call then leaves.
    let rig = Rig::new();
    rig.start_both();
    rig.controller
        .on_call(CallEvent::Started(zoom(Some("speakers"))));
    assert!(rig.controller.status().capture.warnings.is_empty());
    rig.controller
        .on_call(CallEvent::OutputChanged(zoom(Some("headset"))));
    assert_eq!(
        rig.controller.status().capture.warnings,
        [CaptureWarning::OutputDeviceMismatch]
    );
}

#[test]
fn what_the_session_says_reaches_the_webview() {
    let rig = Rig::new();
    rig.plan(Plan::Warn(vec![
        Warning::NoEchoCancellation,
        Warning::SystemAudioUnavailable(CaptureError::PermissionDenied),
    ]));
    rig.start_both();
    rig.log
        .wait_for("capture active [mic] [use_headphones,system_audio_unavailable]");
    rig.log.wait_for("error system_audio_denied");

    rig.say(Event::Connection(ConnectionState::Reconnecting));
    rig.log
        .wait_for("capture active [mic] [use_headphones,system_audio_unavailable,reconnecting]");
    rig.log.clear();
    rig.say(Event::Connection(ConnectionState::Connected));
    rig.log
        .wait_for("capture active [mic] [use_headphones,system_audio_unavailable]");

    rig.say(line_event());
    rig.say(server_event(json!({
        "v": "1.0", "event_id": "evt_1", "seq": 3, "type": "error", "session_id": "ses_1",
        "at": "2026-11-24T16:00:04.700Z",
        "payload": { "code": "asr_unavailable", "message": "x" }
    })));
    rig.say(Event::Warning(Warning::CaptureLost(SourceKind::Mic)));
    rig.log.wait_for("error asr_unavailable");
    rig.log.wait_for("error device_error");
    assert!(rig.log.all().iter().any(|e| e.starts_with("line seg_")));
    // None of this stopped it.
    assert_eq!(rig.phase(), CapturePhase::Active);
}

#[test]
fn silent_system_audio_says_how_to_allow_it_and_keeps_capturing() {
    let rig = Rig::new();
    rig.start_both();
    rig.say(Event::Warning(Warning::SystemAudioSilent));
    rig.log.wait_for("error system_audio_denied");
    // The badge stays truthful: system audio is still being captured.
    let capture = rig.controller.status().capture;
    assert_eq!(capture.phase, CapturePhase::Active);
    assert_eq!(capture.sources, [AudioSource::Mic, AudioSource::System]);
    assert!(!capture
        .warnings
        .contains(&CaptureWarning::SystemAudioUnavailable));
}

#[test]
fn a_session_that_ends_by_itself_goes_idle_and_says_why() {
    for (cause, code) in [
        (StopCause::ConnectionLost, "server_unreachable"),
        (StopCause::Unauthorized, "unauthorized"),
        (StopCause::SessionLost, "not_found"),
        (StopCause::ServerStopped, "session_stopped"),
        (StopCause::Replaced, "replaced"),
    ] {
        let rig = Rig::new();
        rig.start_both();
        rig.say(Event::Stopped(cause));
        let error = format!("error {code}");
        rig.log.wait_for(&error);
        assert!(rig.log.position(IDLE) < rig.log.position(&error));
        assert_eq!(rig.phase(), CapturePhase::Idle);
        // And the next start works.
        rig.start_both();
    }
}

#[test]
fn a_failed_start_goes_idle_with_a_code_the_ui_knows() {
    let server = |code: &str| StartError::Server(code.into());
    for (failure, code) in [
        (
            StartError::Capture(SourceKind::Mic, CaptureError::PermissionDenied),
            "microphone_denied",
        ),
        (
            StartError::Capture(SourceKind::System, CaptureError::PermissionDenied),
            "system_audio_denied",
        ),
        (
            StartError::Capture(SourceKind::Mic, CaptureError::NoDevice),
            "device_error",
        ),
        (StartError::Unauthorized, "unauthorized"),
        (StartError::TooManySessions, "too_many_sessions"),
        (server("unreachable"), "server_unreachable"),
        (server("connect_timeout"), "server_unreachable"),
        (server("start_timeout"), "server_unreachable"),
        (server("http_503"), "server_unreachable"),
        (server("asr_unavailable"), "asr_unavailable"),
        (StartError::Pipeline("x".into()), "internal"),
    ] {
        let rig = Rig::new();
        rig.plan(Plan::Fail(failure));
        assert_eq!(rig.start(&[AudioSource::Mic]), Err(code.into()));
        assert_eq!(rig.phase(), CapturePhase::Idle);
        assert_eq!(rig.log.all().last().unwrap(), IDLE);
    }
}

#[test]
fn start_needs_a_sign_in_and_the_microphone() {
    let rig = Rig::signed_out();
    assert_eq!(rig.start(&[AudioSource::Mic]), Err("unauthorized".into()));
    assert!(rig.log.all().is_empty());
    let rig = Rig::new();
    assert_eq!(rig.start(&[AudioSource::System]), Err("internal".into()));
    assert!(rig.log.all().is_empty());
}
