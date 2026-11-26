//! One capture session, from the person's Start to Stop (F1). This is what the shell calls.

use std::fmt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender, SyncSender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use ignis_capture_platform::{
    source_queue, AudioOutput, AudioSink, AudioSource, CaptureError, DeviceOutput, MicSource,
    ReferenceSink, SourceKind, SourceMessage, SystemSource,
};
use ignis_contracts::{
    CardFeedbackMessage, CardFeedbackMessageType, DoaMessage, DoaMessageType, FeedbackVerdict,
    ServerEvent, SessionMode, SessionStartMessage, SessionStartMessageType,
};
use tokio::sync::mpsc::{
    channel as bounded, unbounded_channel, UnboundedReceiver, UnboundedSender,
};

use crate::config::SessionConfig;
use crate::driver::Driver;
use crate::echo::{default_echo_canceller, EchoCanceller};
use crate::net::{Api, Failure};
use crate::pipeline::{Output, Pipeline};
use crate::vad::{SileroVad, Vad};
use crate::voice::{Plays, Voice};

/// Packets waiting for the socket (about 2 s of two sources). When it is full, audio is dropped:
/// nothing piles up.
const OUTPUT_QUEUE: usize = 200;
/// Directions waiting for the socket; more are dropped, since an old one is of no use.
const DOA_QUEUE: usize = 8;

/// Why the shell stops a session. Sent as `session.stop`'s `reason`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StopReason {
    User,
    CallEnded,
    AppClosing,
}

impl StopReason {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::User => "user",
            Self::CallEnded => "call_ended",
            Self::AppClosing => "app_closing",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StopCause {
    Requested(StopReason),
    /// Stopped on the server.
    ServerStopped,
    /// Another client took over this session.
    Replaced,
    /// The server no longer knows the session.
    SessionLost,
    /// The token was refused.
    Unauthorized,
    /// No socket could be had back in time.
    ConnectionLost,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ConnectionState {
    Connected,
    /// Audio is being discarded until the socket is back.
    Reconnecting,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Warning {
    /// The session runs without the other side of the call.
    SystemAudioUnavailable(CaptureError),
    /// The microphone is sent as it is: the person should use headphones.
    NoEchoCancellation,
    /// A device went away or failed; that source is silent from now on.
    CaptureLost(SourceKind),
    /// The system audio is nothing but silence although a call app is playing: the permission to
    /// record it may be refused (macOS only). Capture goes on.
    SystemAudioSilent,
    /// Ignis's voice cannot be played: there is no output device.
    OutputUnavailable,
}

/// Everything the shell hears from a session. `Stopped` is the last one: until then the session
/// is on, and the badge must show.
#[derive(Debug)]
pub enum Event {
    /// A server event of the contract (13.2). It may hold what was said: do not log it.
    Server(Box<ServerEvent>),
    Connection(ConnectionState),
    Warning(Warning),
    Stopped(StopCause),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StartError {
    /// Stopped through the [`Stopper`] before the start finished.
    Cancelled,
    InvalidConfig(String),
    Capture(SourceKind, CaptureError),
    /// A practice needs an output device, and there is none to open.
    Output(CaptureError),
    /// The voice activity detector or the encoder could not be set up.
    Pipeline(String),
    Unauthorized,
    TooManySessions,
    /// The server could not be reached or refused; the code says how.
    Server(String),
}

impl fmt::Display for StartError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Cancelled => f.write_str("stopped before the start finished"),
            Self::InvalidConfig(why) => write!(f, "invalid settings: {why}"),
            Self::Capture(kind, error) => write!(f, "cannot capture {kind}: {error}"),
            Self::Output(error) => write!(f, "cannot play audio: {error}"),
            Self::Pipeline(why) => write!(f, "audio processing failed to start: {why}"),
            Self::Unauthorized => f.write_str("the token was refused"),
            Self::TooManySessions => f.write_str("too many open sessions"),
            Self::Server(code) => write!(f, "the server is not available ({code})"),
        }
    }
}

impl std::error::Error for StartError {}

impl From<Failure> for StartError {
    fn from(failure: Failure) -> Self {
        match failure {
            Failure::Unauthorized => Self::Unauthorized,
            Failure::TooManySessions => Self::TooManySessions,
            Failure::SessionLost => Self::Server("session_lost".into()),
            Failure::Stopped => Self::Server("session_stopped".into()),
            Failure::Replaced => Self::Server("replaced".into()),
            Failure::Retry(code) => Self::Server(code),
        }
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The devices of a session and the flag that ends their use.
pub(crate) struct Capture {
    stopped: AtomicBool,
    sources: Mutex<Vec<Box<dyn AudioSource>>>,
    voice: Mutex<Voice>,
}

impl Capture {
    pub(crate) fn is_stopped(&self) -> bool {
        self.stopped.load(Ordering::SeqCst)
    }

    pub(crate) fn voice(&self) -> MutexGuard<'_, Voice> {
        lock(&self.voice)
    }

    /// Releases every device. Nothing captured afterwards can exist, nothing still queued is
    /// processed, and nothing more is played.
    pub(crate) fn release(&self) {
        self.release_sources();
        self.voice().close();
    }

    /// Releases what captures. Playback is left to finish.
    pub(crate) fn release_sources(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        for mut source in lock(&self.sources).drain(..) {
            source.close();
        }
    }

    /// Starts the devices, unless the session has already ended.
    fn play(&self) -> Result<(), (SourceKind, CaptureError)> {
        let mut sources = lock(&self.sources);
        if self.is_stopped() {
            return Ok(());
        }
        for source in sources.iter_mut() {
            source.play().map_err(|error| (source.kind(), error))?;
        }
        Ok(())
    }
}

/// Stops one session, also while [`start`] is still pending. Make a new one for each start.
#[derive(Clone)]
pub struct Stopper(Arc<StopState>);

struct StopState {
    commands: UnboundedSender<StopReason>,
    /// Taken by the start that uses this stopper.
    waiting: Mutex<Option<UnboundedReceiver<StopReason>>>,
    /// Whether a stop was asked for, and the devices to release when it is.
    devices: Mutex<(bool, Option<Arc<Capture>>)>,
}

impl Default for Stopper {
    fn default() -> Self {
        let (commands, waiting) = unbounded_channel();
        Self(Arc::new(StopState {
            commands,
            waiting: Mutex::new(Some(waiting)),
            devices: Mutex::new((false, None)),
        }))
    }
}

impl Stopper {
    pub fn new() -> Self {
        Self::default()
    }

    /// Releases the devices at once and asks the session to stop. Does not wait for the server.
    /// Safe to call at any time, from any thread; nothing captures afterwards. The server is told
    /// the reason of the first call.
    pub fn stop(&self, reason: StopReason) {
        let capture = {
            let mut devices = lock(&self.0.devices);
            // Sent before anyone can see the flag: a start that gives up on seeing it cannot get
            // its own reason in first.
            if !devices.0 {
                devices.0 = true;
                let _ = self.0.commands.send(reason);
            }
            devices.1.take()
        };
        if let Some(capture) = capture {
            capture.release();
        }
    }

    fn is_requested(&self) -> bool {
        lock(&self.0.devices).0
    }

    /// Hands over the devices. False, with them released, when a stop came first.
    fn hold(&self, capture: &Arc<Capture>) -> bool {
        let mut devices = lock(&self.0.devices);
        if devices.0 {
            capture.release();
        } else {
            devices.1 = Some(capture.clone());
        }
        !devices.0
    }
}

/// The processing of the audio, replaceable in tests.
pub struct Processing {
    /// Makes one detector per source.
    pub vad: Box<dyn FnMut() -> Result<Box<dyn Vad>, String>>,
    pub echo: Box<dyn EchoCanceller>,
    /// Where Ignis's voice is played. Opened for a practice, or for the first asked word.
    pub output: Box<dyn AudioOutput>,
}

impl Default for Processing {
    /// Silero VAD, and WebRTC echo cancellation where it is built.
    fn default() -> Self {
        Self {
            vad: Box::new(|| Ok(Box::new(SileroVad::new()?) as Box<dyn Vad>)),
            echo: default_echo_canceller(),
            output: Box::new(DeviceOutput::new()),
        }
    }
}

/// The microphone and the system audio of this machine. `output_device` is the one the call app
/// plays on, if known (`output_choice`). Nothing is opened until [`start`].
pub fn desktop_sources(output_device: Option<String>) -> Vec<Box<dyn AudioSource>> {
    vec![
        Box::new(MicSource::new()),
        Box::new(SystemSource::new(output_device)),
    ]
}

/// A running session. Dropping it stops it.
pub struct SessionHandle {
    session_id: String,
    stopper: Stopper,
    capture: Arc<Capture>,
    feedback: UnboundedSender<CardFeedbackMessage>,
    /// For a room session only.
    doa: Option<tokio::sync::mpsc::Sender<DoaMessage>>,
    /// For a room session only.
    accept: Option<tokio::sync::mpsc::Sender<()>>,
    threads: Mutex<Vec<JoinHandle<()>>>,
}

impl SessionHandle {
    pub fn session_id(&self) -> &str {
        &self.session_id
    }

    /// False once capture has ended, for whatever reason.
    pub fn is_capturing(&self) -> bool {
        !self.capture.is_stopped()
    }

    /// Sends `card.feedback` (13.1) on the session's socket. False when the session has ended.
    /// A verdict given while the connection is down, or just before a stop, is dropped.
    pub fn feedback(&self, intervention_id: String, verdict: FeedbackVerdict) -> bool {
        let message = CardFeedbackMessage {
            intervention_id,
            type_: CardFeedbackMessageType::CardFeedback,
            verdict,
        };
        !self.capture.is_stopped() && self.feedback.send(message).is_ok()
    }

    /// Sends `doa` (13.1): where the room's voice comes from and how loud. A room session only.
    /// False when the session has ended; a reading that cannot be sent at once is dropped.
    pub fn doa(&self, angle_deg: f64, energy: f64, at_ms: i64) -> bool {
        let Some(doa) = &self.doa else { return false };
        if self.capture.is_stopped() {
            return false;
        }
        let _ = doa.try_send(DoaMessage {
            angle_deg,
            at_ms,
            energy,
            type_: DoaMessageType::Doa,
        });
        true
    }

    /// Sends `join.accept` (13.1, D-067): the room's button let the waiting phones in. A room
    /// session only. False when it cannot be sent: it is never kept for a later socket.
    pub fn join_accept(&self) -> bool {
        let Some(accept) = &self.accept else {
            return false;
        };
        !self.capture.is_stopped() && accept.try_send(()).is_ok()
    }

    /// Stops: releases the devices at once, sends `session.stop`, calls `POST .../stop` and
    /// returns when that is done (or has timed out). Safe to call more than once.
    pub fn stop(&self, reason: StopReason) {
        self.stopper.stop(reason);
        self.capture.release();
        for thread in lock(&self.threads).drain(..) {
            let _ = thread.join();
        }
    }
}

impl Drop for SessionHandle {
    fn drop(&mut self) {
        self.stop(StopReason::AppClosing);
    }
}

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
