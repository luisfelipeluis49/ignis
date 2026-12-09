//! One capture session, from the person's Start to Stop (F1). This is what the shell calls.

mod control;
mod types;

use std::sync::atomic::AtomicBool;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender, SyncSender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use ignis_capture_platform::{
    source_queue, AudioSink, AudioSource, ReferenceSink, SourceKind, SourceMessage,
};
use ignis_contracts::{SessionMode, SessionStartMessage, SessionStartMessageType};
use tokio::sync::mpsc::{channel as bounded, unbounded_channel};

use self::control::lock;
pub(crate) use self::control::Capture;
pub use self::control::{SessionHandle, Stopper};
pub use self::types::{
    desktop_sources, ConnectionState, Event, Processing, StartError, StopCause, StopReason, Warning,
};
use crate::config::SessionConfig;
use crate::driver::Driver;
use crate::net::Api;
use crate::pipeline::{Output, Pipeline};
use crate::voice::{Plays, Voice};

/// Packets waiting for the socket (about 2 s of two sources). When it is full, audio is dropped:
/// nothing piles up.
const OUTPUT_QUEUE: usize = 200;
/// Directions waiting for the socket; more are dropped, since an old one is of no use.
const DOA_QUEUE: usize = 8;

/// Starts a session on the person's action (F1), blocking until it is active or has failed:
/// opens the devices, `POST /v1/sessions`, the socket, `session.start`, waits for
/// `session.state` active, and only then captures. `stopper` stops it, also while this call is
/// pending. It can take tens of seconds against a slow server: call it off the UI thread (in an
/// async runtime, through `spawn_blocking`).
pub fn start(
    config: SessionConfig,
    sources: Vec<Box<dyn AudioSource>>,
    stopper: &Stopper,
) -> Result<(SessionHandle, Receiver<Event>), StartError> {
    start_with(config, sources, stopper, Processing::default())
}

pub fn start_with(
    config: SessionConfig,
    sources: Vec<Box<dyn AudioSource>>,
    stopper: &Stopper,
    mut processing: Processing,
) -> Result<(SessionHandle, Receiver<Event>), StartError> {
    let api = Api::new(
        &config.server_url,
        config.token.clone(),
        config.timing.request,
    )
    .map_err(StartError::InvalidConfig)?;
    let mut stop = lock(&stopper.0.waiting)
        .take()
        .ok_or_else(|| StartError::InvalidConfig("this stopper was used before".into()))?;
    if stopper.is_requested() {
        return Err(StartError::Cancelled);
    }
    let (events, received) = channel();
    let (queue, audio) = source_queue();
    let practice = config.mode == SessionMode::Practice;
    // 7.5: a practice is the person and Ignis; the call's audio has no part in it.
    if practice
        && sources
            .iter()
            .any(|source| source.kind() != SourceKind::Mic)
    {
        return Err(StartError::InvalidConfig(
            "a practice takes the microphone only".into(),
        ));
    }
    // A room is its array and a meeting; no other session has that source.
    let room = config.room;
    if sources
        .iter()
        .any(|source| (source.kind() == SourceKind::Room) != room)
        || (room && practice)
    {
        return Err(StartError::InvalidConfig(
            "the room source is a room's meeting, and its only one".into(),
        ));
    }
    let plays = match (practice, room) {
        (true, _) => Plays::Practice,
        (false, true) => Plays::Room,
        (false, false) => Plays::Ear,
    };
    let voice = Voice::new(
        processing.output,
        ReferenceSink::new(queue.clone()),
        plays,
        config.ear.clone(),
    );
    let sources = open(sources, queue, &events)?;
    let kinds: Vec<SourceKind> = sources.iter().map(|source| source.kind()).collect();
    let capture = Arc::new(Capture {
        stopped: AtomicBool::new(false),
        sources: Mutex::new(sources),
        voice: Mutex::new(voice),
    });
    if !stopper.hold(&capture) {
        return Err(StartError::Cancelled);
    }
    // From here on, an early return must release the devices.
    let guard = ReleaseOnError(Some(capture.clone()));

    let mut detectors = Vec::new();
    for kind in &kinds {
        detectors.push((*kind, (processing.vad)().map_err(StartError::Pipeline)?));
    }
    // The reference is the system audio in a meeting, and Ignis's own voice in a practice.
    let cancels =
        processing.echo.cancels_echo() && (practice || kinds.contains(&SourceKind::System));
    if kinds.contains(&SourceKind::Mic) && !cancels {
        let _ = events.send(Event::Warning(Warning::NoEchoCancellation));
    }
    let pipeline = Pipeline::new(detectors, processing.echo).map_err(StartError::Pipeline)?;

    let mut start = SessionStartMessage {
        client: config.client.clone(),
        meeting_hint: config.meeting_hint.clone(),
        mode: config.mode,
        profile: config.profile,
        sources: kinds,
        type_: SessionStartMessageType::SessionStart,
    };
    let (outputs, to_send) = bounded(OUTPUT_QUEUE);
    // The person's clicks: few, so unbounded.
    let (feedback, verdicts) = unbounded_channel();
    let (doa, directions) = bounded(DOA_QUEUE);
    let (accept, accepts) = bounded(1);
    let (ready, started) = channel::<Result<String, StartError>>();
    let io = {
        let capture = capture.clone();
        let timing = config.timing.clone();
        let mode = config.mode;
        thread::Builder::new()
            .name("ignis-socket".into())
            .spawn(move || {
                let runtime = match tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                {
                    Ok(runtime) => runtime,
                    Err(_) => {
                        let _ = ready.send(Err(StartError::Server("no_runtime".into())));
                        return;
                    }
                };
                runtime.block_on(async move {
                    // Not abandoned on a stop: the id is needed to stop the session.
                    let created = if room {
                        api.create_room_session().await.map(|(created, profile)| {
                            start.profile = profile;
                            created
                        })
                    } else {
                        api.create_session(mode).await
                    };
                    let created = match created {
                        Ok(created) => created,
                        Err(failure) => {
                            let _ = ready.send(Err(failure.into()));
                            return;
                        }
                    };
                    let forward = events.clone();
                    let mut on_event = move |event| {
                        let _ = forward.send(Event::Server(Box::new(event)));
                    };
                    let connect = async {
                        let link = api.connect(&created.stream_url, timing.request).await?;
                        link.start(&start, timing.start_ack, &mut on_event).await
                    };
                    let streaming = tokio::select! {
                        biased;
                        _ = stop.recv() => Err(StartError::Cancelled),
                        streaming = connect => streaming.map_err(StartError::from),
                    };
                    let streaming = match streaming {
                        Ok(streaming) => streaming,
                        Err(error) => {
                            let _ = api.stop_session(&created.session_id).await;
                            let _ = ready.send(Err(error));
                            return;
                        }
                    };
                    let _ = ready.send(Ok(created.session_id.clone()));
                    let driver = Driver {
                        api,
                        session_id: created.session_id,
                        stream_url: created.stream_url,
                        start,
                        timing,
                        events,
                        outputs: to_send,
                        commands: stop,
                        feedback: verdicts,
                        doa: directions,
                        accepts,
                        capture,
                    };
                    driver.run(streaming).await;
                });
            })
            .map_err(|_| StartError::Pipeline("no thread".into()))?
    };
    let session_id = started
        .recv()
        .map_err(|_| StartError::Server("start_failed".into()))??;

    let processor = {
        let capture = capture.clone();
        thread::Builder::new()
            .name("ignis-audio".into())
            .spawn(move || process(pipeline, audio, outputs, &capture))
            .map_err(|_| StartError::Pipeline("no thread".into()))
    };
    let handle = SessionHandle {
        session_id,
        stopper: stopper.clone(),
        capture: capture.clone(),
        feedback,
        doa: room.then_some(doa),
        accept: room.then_some(accept),
        threads: Mutex::new(vec![io]),
    };
    // The handle now owns the stop: dropping it on an error tells the server too.
    guard.disarm();
    lock(&handle.threads).push(processor?);
    // Before the microphone: a practice with no way to be heard does not start.
    if practice && !stopper.is_requested() {
        let opened = capture.voice().open();
        if let Err(error) = opened {
            handle.stop(StopReason::User);
            return Err(StartError::Output(error));
        }
    }
    let played = capture.play();
    if stopper.is_requested() {
        // Dropping the handle waits for the server to be told.
        return Err(StartError::Cancelled);
    }
    if let Err((kind, error)) = played {
        handle.stop(StopReason::User);
        return Err(StartError::Capture(kind, error));
    }
    Ok((handle, received))
}

/// Opens the devices. The microphone is required when asked for; system audio is not.
fn open(
    sources: Vec<Box<dyn AudioSource>>,
    queue: SyncSender<SourceMessage>,
    events: &Sender<Event>,
) -> Result<Vec<Box<dyn AudioSource>>, StartError> {
    let mut opened: Vec<Box<dyn AudioSource>> = Vec::new();
    for mut source in sources {
        let kind = source.kind();
        if opened.iter().any(|other| other.kind() == kind) {
            return Err(StartError::InvalidConfig("a source is listed twice".into()));
        }
        match source.open(AudioSink::new(kind, queue.clone())) {
            Ok(()) => opened.push(source),
            Err(error) if kind == SourceKind::System => {
                let _ = events.send(Event::Warning(Warning::SystemAudioUnavailable(error)));
            }
            Err(error) => return Err(StartError::Capture(kind, error)),
        }
    }
    if opened.is_empty() {
        return Err(StartError::InvalidConfig("no audio source".into()));
    }
    Ok(opened)
}

struct ReleaseOnError(Option<Arc<Capture>>);

impl ReleaseOnError {
    fn disarm(mut self) {
        self.0 = None;
    }
}

impl Drop for ReleaseOnError {
    fn drop(&mut self) {
        if let Some(capture) = self.0.take() {
            capture.release();
        }
    }
}

/// The audio thread: runs until the session stops.
fn process(
    mut pipeline: Pipeline,
    audio: Receiver<SourceMessage>,
    outputs: tokio::sync::mpsc::Sender<Output>,
    capture: &Capture,
) {
    let started = Instant::now();
    let mut ready = Vec::new();
    while !capture.is_stopped() {
        let message = match audio.recv_timeout(Duration::from_millis(50)) {
            Ok(message) => Some(message),
            Err(RecvTimeoutError::Timeout) => None,
            Err(RecvTimeoutError::Disconnected) => return,
        };
        if capture.is_stopped() {
            return;
        }
        let at_ms = i64::try_from(started.elapsed().as_millis()).unwrap_or(i64::MAX);
        if let Some(message) = message {
            pipeline.process(message, at_ms, &mut ready);
        }
        pipeline.tick(at_ms, &mut ready);
        for output in ready.drain(..) {
            // Full: the socket is behind or away, and old audio is of no use.
            let _ = outputs.try_send(output);
        }
    }
}
