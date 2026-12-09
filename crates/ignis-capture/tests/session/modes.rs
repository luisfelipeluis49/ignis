use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::sleep;
use std::time::Duration;

use ignis_capture::contracts::{FeedbackVerdict, FrameSource, ServerEvent};
use ignis_capture::platform::{FakeOutput, FakeOutputProbe, SourceKind};
use ignis_capture::{
    start_with, Event, SessionConfig, StartError, StopCause, StopReason, Stopper, Token,
};

use crate::fake_server::{Entry, FakeServer, Plan, Script, TOKEN};
use crate::support::{
    assert_released, audio_bytes, audio_on, config, position, posts, practice, processing, run,
    source, speaking, start_one, text_of, texts, until_stopped, voiced, wait_for, LINE,
};

#[test]
fn a_practice_takes_the_microphone_only_and_plays_ignis() {
    let server = speaking("practice");
    let (output, heard): (FakeOutput, FakeOutputProbe) = FakeOutput::playing();
    let talking = Arc::new(AtomicBool::new(false));
    let (handle, _events, mic) = start_one(practice(&server.url), &talking, output);
    wait_for("the line to be played", || heard.played() == LINE);
    talking.store(true, Ordering::SeqCst);
    wait_for("audio up", || !audio_on(&server.log(), 1).is_empty());
    handle.stop(StopReason::User);
    assert!(!heard.is_open(), "the output is still held");
    assert_released(&[mic]);
    sleep(Duration::from_millis(100));

    let log = server.log();
    assert_eq!(posts(&log), ["/v1/me/practice", "/v1/sessions/ses_1/stop"]);
    let start = position(&log, text_of("session.start"));
    let stop = position(&log, text_of("session.stop"));
    assert_eq!(audio_bytes(&log[..start]), 0, "audio before session.start");
    assert_eq!(audio_bytes(&log[stop..]), 0, "audio after session.stop");
    assert!(audio_on(&log, 1).iter().all(|f| f.0 == FrameSource::Mic));
    let Entry::Text(_, message) = &log[start] else {
        unreachable!()
    };
    assert_eq!(message["mode"], "practice");
    assert_eq!(message["profile"], "team");
    assert_eq!(message["sources"], serde_json::json!(["mic"]));
    assert_eq!(
        message["meeting_hint"],
        serde_json::json!({ "calendar_event_id": null, "join_code": null })
    );
    // The line was over for this client only when it was heard: no interrupt was due before.
    assert_eq!(heard.opens(), 1);
}

#[test]
fn a_practice_refuses_system_audio() {
    let server = speaking("practice");
    let (started, probes) = run(practice(&server.url));
    assert!(matches!(started, Err(StartError::InvalidConfig(_))));
    assert_eq!(probes[0].opens() + probes[1].opens(), 0);
    assert!(posts(&server.log()).is_empty());
}

#[test]
fn talking_over_ignis_drops_what_is_buffered_and_sends_one_interrupt() {
    let server = speaking("practice");
    // Holds what it is given: the line is still being said.
    let (output, heard) = FakeOutput::new();
    let talking = Arc::new(AtomicBool::new(false));
    let (handle, _events, _) = start_one(practice(&server.url), &talking, output);
    wait_for("the line to be buffered", || heard.pending() == LINE);
    assert_eq!(texts(&server.log(), "interrupt"), 0);

    talking.store(true, Ordering::SeqCst);
    wait_for("the interrupt", || texts(&server.log(), "interrupt") == 1);
    // The frames still on their way are not played, and talking on says nothing more.
    sleep(Duration::from_millis(600));
    assert_eq!(heard.pending(), 0);
    assert_eq!(heard.played(), 0);
    assert!(heard.cleared() >= 1);
    assert_eq!(texts(&server.log(), "interrupt"), 1);
    handle.stop(StopReason::User);
}

#[test]
fn an_asked_word_is_played_only_with_the_switch_on() {
    let talking = Arc::new(AtomicBool::new(false));
    for (reason, ear, expected) in [
        ("asked_word", false, 0),
        ("asked_word", true, LINE),
        // A meeting plays asked words and nothing else.
        ("practice", true, 0),
        ("interpreter", true, 0),
    ] {
        let server = speaking(reason);
        let (output, heard) = FakeOutput::playing();
        let config = config(&server.url);
        config.ear.store(ear, Ordering::SeqCst);
        let (handle, _events, _) = start_one(config, &talking, output);
        sleep(Duration::from_millis(400));
        assert_eq!(heard.played(), expected, "{reason}, switch {ear}");
        assert_eq!(heard.opens(), usize::from(expected > 0), "{reason}, {ear}");
        handle.stop(StopReason::User);
        assert!(!heard.is_open());
    }
}

#[test]
fn a_practice_the_server_ends_stops_capture_and_the_voice() {
    let server = FakeServer::start(Script {
        speak: Some("practice"),
        sockets: [Plan::Stopped(5)].into(),
        ..Script::default()
    });
    let (output, heard) = FakeOutput::new();
    let talking = Arc::new(AtomicBool::new(false));
    let (_handle, events, mic) = start_one(practice(&server.url), &talking, output);
    wait_for("the line to be buffered", || heard.pending() == LINE);
    talking.store(true, Ordering::SeqCst);
    let (_, cause) = until_stopped(&events);
    assert_eq!(cause, StopCause::ServerStopped);
    assert!(!heard.is_open());
    assert_released(&[mic]);
}

#[test]
fn a_card_arrives_and_its_feedback_goes_on_the_session_socket() {
    let server = FakeServer::start(Script::default());
    let (started, _probes) = run(config(&server.url));
    let (handle, events) = started.unwrap();
    loop {
        let event = events
            .recv_timeout(Duration::from_secs(10))
            .expect("a card.shown");
        if let Event::Server(event) = event {
            if let ServerEvent::CardShownEvent(shown) = *event {
                assert_eq!(shown.payload.intervention_id, "int_1");
                break;
            }
        }
    }
    assert!(handle.feedback("int_1".into(), FeedbackVerdict::Helpful));
    wait_for("the feedback", || {
        server.log().iter().any(text_of("card.feedback"))
    });
    handle.stop(StopReason::User);
    assert!(!handle.feedback("int_1".into(), FeedbackVerdict::Wrong));
    let sent: Vec<_> = server
        .log()
        .into_iter()
        .filter_map(|e| match e {
            Entry::Text(_, value) if value["type"] == "card.feedback" => Some(value),
            _ => None,
        })
        .collect();
    assert_eq!(
        sent,
        [serde_json::json!({
            "type": "card.feedback", "intervention_id": "int_1", "verdict": "helpful",
        })]
    );
}

#[test]
fn a_room_session_sends_the_room_source_and_directions_and_plays_every_line() {
    let server = FakeServer::start(Script {
        speak: Some("greeting"),
        room: true,
        ..Script::default()
    });
    let (output, heard) = FakeOutput::playing();
    let (room, probe) = source(SourceKind::Room);
    let talking = Arc::new(AtomicBool::new(true));
    let mut cfg = SessionConfig::room(&server.url, Token::new(TOKEN), "1.0.0");
    cfg.timing = config(&server.url).timing;
    let (handle, _events) =
        start_with(cfg, vec![room], &Stopper::new(), voiced(&talking, output)).unwrap();
    wait_for("the greeting to be played", || heard.played() == LINE);
    assert!(handle.doa(212.0, 0.5, 10));
    wait_for("a direction", || texts(&server.log(), "doa") == 1);
    // Neither of those waits for the audio thread: a stop now could beat the first frame.
    wait_for("audio up", || !audio_on(&server.log(), 1).is_empty());
    handle.stop(StopReason::User);
    assert!(!handle.doa(212.0, 0.5, 20), "a direction after the stop");
    assert_released(&[probe]);
    sleep(Duration::from_millis(100));

    let log = server.log();
    assert_eq!(posts(&log), ["/v1/sessions", "/v1/sessions/ses_1/stop"]);
    let start = position(&log, text_of("session.start"));
    let stop = position(&log, text_of("session.stop"));
    assert_eq!(audio_bytes(&log[..start]), 0);
    assert_eq!(audio_bytes(&log[stop..]), 0);
    assert!(!audio_on(&log, 1).is_empty());
    assert!(audio_on(&log, 1).iter().all(|f| f.0 == FrameSource::Room));
    assert_eq!(texts(&log, "doa"), 1);
    let Entry::Text(_, message) = &log[start] else {
        unreachable!()
    };
    assert_eq!(message["sources"], serde_json::json!(["room"]));
    assert_eq!(message["client"]["kind"], "room");
    // The room's profile, as the server said it.
    assert_eq!(message["profile"], "boardroom");
}

#[test]
fn the_room_source_belongs_to_a_room_alone() {
    let server = FakeServer::start(Script::default());
    let (room, probe) = source(SourceKind::Room);
    let result = start_with(
        config(&server.url),
        vec![room],
        &Stopper::new(),
        processing(),
    );
    assert!(matches!(result, Err(StartError::InvalidConfig(_))));
    assert_eq!(probe.opens(), 0);
}
