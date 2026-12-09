use std::thread::sleep;
use std::time::Duration;

use ignis_capture::contracts::FrameSource;
use ignis_capture::{ConnectionState, Event, StopCause, StopReason};

use crate::fake_server::{Entry, FakeServer, Plan, Script};
use crate::support::{
    assert_released, audio_on, config, position, posts, run, sockets, until_stopped, wait_for,
};

/// Per source: numbers on the new socket continue from the old one. Frames written into the dead
/// socket may be missing; the outage itself must use no numbers.
fn check_continuity(plan: Plan, outage: Duration, allowed_gap: u32) {
    let server = FakeServer::start(Script {
        sockets: [plan, Plan::Refuse(503)].into(),
        ..Script::default()
    });
    let mut config = config(&server.url);
    // The refused attempt in between makes the outage last two waits.
    config.timing.first_retry = outage / 2;
    config.timing.max_retry = outage / 2;
    let (started, _probes) = run(config);
    let (handle, events) = started.unwrap();
    wait_for("audio on the new socket", || {
        audio_on(&server.log(), 3).len() > 40
    });
    handle.stop(StopReason::User);
    let log = server.log();

    let on_new: Vec<&Entry> = log
        .iter()
        .skip(position(&log, |e| *e == Entry::Socket(3)))
        .collect();
    assert!(
        matches!(on_new[1], Entry::Text(3, v) if v["type"] == "session.start"),
        "a new socket must begin with session.start"
    );
    let active = position(&log, |e| *e == Entry::Active(3));
    assert!(audio_on(&log[..active], 3).is_empty());

    for source in [FrameSource::Mic, FrameSource::System] {
        let of = |socket| -> Vec<u32> {
            audio_on(&log, socket)
                .into_iter()
                .filter(|(s, _)| *s == source)
                .map(|(_, n)| n)
                .collect()
        };
        let (old, new) = (of(1), of(3));
        let all: Vec<u32> = old.iter().chain(&new).copied().collect();
        assert!(all.windows(2).all(|w| w[1] > w[0]), "{source:?}: {all:?}");
        let gap = new[0] - old.last().unwrap() - 1;
        assert!(gap <= allowed_gap, "{source:?}: gap of {gap}");
        assert!(new.windows(2).all(|w| w[1] == w[0] + 1), "{source:?}");
    }
    let (seen, _) = until_stopped(&events);
    let connection: Vec<ConnectionState> = seen
        .iter()
        .filter_map(|e| match e {
            Event::Connection(state) => Some(*state),
            _ => None,
        })
        .collect();
    assert_eq!(
        connection,
        [ConnectionState::Reconnecting, ConnectionState::Connected]
    );
    assert_eq!(posts(&log).len(), 2, "the session is created once");
}

#[test]
fn sequences_continue_after_a_cut_connection() {
    // 600 ms of outage is 30 frames a source: they must not be numbered.
    check_continuity(Plan::Cut(30), Duration::from_millis(600), 8);
}

#[test]
fn sequences_continue_after_a_server_restart_close() {
    check_continuity(Plan::Close(30, 1012), Duration::from_millis(600), 8);
}

#[test]
fn stop_while_disconnected_stops_trying_and_releases() {
    let server = FakeServer::start(Script {
        sockets: std::iter::once(Plan::Cut(10))
            .chain(std::iter::repeat_n(Plan::Refuse(503), 1000))
            .collect(),
        ..Script::default()
    });
    let (started, probes) = run(config(&server.url));
    let (handle, events) = started.unwrap();
    wait_for("a refused retry", || sockets(&server.log()) >= 3);
    handle.stop(StopReason::CallEnded);
    assert_released(&probes);
    let tried = sockets(&server.log());
    sleep(Duration::from_millis(400));
    assert_eq!(sockets(&server.log()), tried);
    assert_eq!(
        posts(&server.log()),
        ["/v1/sessions", "/v1/sessions/ses_1/stop"]
    );
    assert_eq!(
        until_stopped(&events).1,
        StopCause::Requested(StopReason::CallEnded)
    );
}

/// The session ends by the server's doing: devices released, no further socket, no more audio.
fn ends_by_itself(plans: Vec<Plan>, expected: StopCause, expected_sockets: usize) {
    let server = FakeServer::start(Script {
        sockets: plans.into(),
        ..Script::default()
    });
    let (started, probes) = run(config(&server.url));
    let (handle, events) = started.unwrap();
    assert_eq!(until_stopped(&events).1, expected);
    assert!(!handle.is_capturing());
    assert_released(&probes);
    sleep(Duration::from_millis(250));
    assert_eq!(sockets(&server.log()), expected_sockets);
    handle.stop(StopReason::User);
}

#[test]
fn a_stop_on_the_server_releases_the_devices() {
    ends_by_itself(vec![Plan::Stopped(10)], StopCause::ServerStopped, 1);
}

#[test]
fn a_replaced_socket_is_not_fought_over() {
    ends_by_itself(vec![Plan::Close(10, 4001)], StopCause::Replaced, 1);
}

#[test]
fn a_forgotten_session_ends() {
    ends_by_itself(
        vec![Plan::Cut(10), Plan::Refuse(404)],
        StopCause::SessionLost,
        2,
    );
    ends_by_itself(vec![Plan::Close(10, 1000)], StopCause::SessionLost, 1);
    ends_by_itself(
        vec![Plan::Cut(10), Plan::Refuse(409)],
        StopCause::ServerStopped,
        2,
    );
}

#[test]
fn the_session_ends_when_the_socket_cannot_be_had_back() {
    let server = FakeServer::start(Script {
        sockets: std::iter::once(Plan::Cut(10))
            .chain(std::iter::repeat_n(Plan::Refuse(503), 1000))
            .collect(),
        ..Script::default()
    });
    let mut config = config(&server.url);
    config.timing.reconnect_window = Duration::from_millis(500);
    let (started, probes) = run(config);
    let (_handle, events) = started.unwrap();
    assert_eq!(until_stopped(&events).1, StopCause::ConnectionLost);
    assert_released(&probes);
}
