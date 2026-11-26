//! The room's session: started by the button or the wake phrase and by nothing else, ended by the
//! button, the mute switch, the server (which is where "Ignis, stop" would be understood) or a
//! fault.

use std::sync::mpsc::{channel, Receiver, TryRecvError};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use ignis_capture::contracts::ServerEvent;
use ignis_capture::platform::{
    source_queue, AudioSink, AudioSource, CaptureError, SourceKind, SourceMessage,
};
use ignis_capture::{
    start_with, ConnectionState, Event, PassThrough, Processing, SessionConfig, SessionHandle,
    SileroVad, StartError, StopCause, StopReason, Stopper, Timing, To16k, Vad, Warning,
};

use crate::audio::{Lit, Meter, Metered};
use crate::auth::Auth;
use crate::light::{Indicator, Light};
use crate::note;
use crate::ports::{Button, ButtonEvent, Hardware, MicArray, MuteSense, Wake};

/// How often the direction of a voice is sent while there is one.
const DOA_EVERY: Duration = Duration::from_millis(100);
/// How long the server holds a join request (D-067): a press later than this means stop again.
const JOIN_WINDOW: Duration = Duration::from_secs(30);
/// While phones wait, a press held this long stops instead of letting them in (D-068).
const HOLD: Duration = Duration::from_secs(2);
/// Each half of the ring's pulse while phones wait.
const PULSE: Duration = Duration::from_millis(400);
/// Before an array that failed to open for the wake phrase is tried again.
const WAKE_RETRY: Duration = Duration::from_secs(5);

pub type Detector = Arc<dyn Fn() -> Result<Box<dyn Vad>, String> + Send + Sync>;

pub struct Settings {
    pub server_url: String,
    pub version: String,
    pub timing: Timing,
    /// The voice detector of a session.
    pub vad: Detector,
}

impl Settings {
    pub fn new(server_url: String) -> Self {
        Self {
            server_url,
            version: env!("CARGO_PKG_VERSION").into(),
            timing: Timing::default(),
            vad: Arc::new(|| Ok(Box::new(SileroVad::new()?) as Box<dyn Vad>)),
        }
    }
}

type Started = Result<(SessionHandle, Receiver<Event>), StartError>;

enum State {
    Idle,
    Starting {
        stopper: Stopper,
        result: Receiver<Started>,
    },
    Active {
        stopper: Stopper,
        handle: Box<SessionHandle>,
        events: Receiver<Event>,
        since: Instant,
        doa_at: Instant,
        /// Since and until when phones wait for the button.
        knock: Option<(Instant, Instant)>,
        /// When the button went down while phones waited: what it does is not yet known.
        down: Option<Instant>,
    },
}

/// The array listening for the wake phrase. Its audio goes to this queue and the detector, which
/// have no way to the network.
struct Listening {
    source: Box<dyn AudioSource>,
    audio: Receiver<SourceMessage>,
    resampler: Option<To16k>,
}

pub struct Room {
    settings: Settings,
    auth: Auth,
    array: Box<dyn MicArray>,
    button: Box<dyn Button>,
    mute: Box<dyn MuteSense>,
    wake: Option<Box<dyn Wake>>,
    ring: Indicator,
    meter: Meter,
    state: State,
    listening: Option<Listening>,
    listen_after: Instant,
    /// Sessions telling the server that they are over.
    ending: Vec<JoinHandle<()>>,
}

impl Room {
    pub fn new(settings: Settings, auth: Auth, hardware: Hardware) -> Self {
        Self {
            settings,
            auth,
            array: hardware.array,
            button: hardware.button,
            mute: hardware.mute,
            wake: hardware.wake,
            ring: Indicator::new(hardware.ring),
            meter: Meter::default(),
            state: State::Idle,
            listening: None,
            listen_after: Instant::now(),
            ending: Vec::new(),
        }
    }

    pub fn is_idle(&self) -> bool {
        matches!(self.state, State::Idle)
    }

    pub fn is_paired(&self) -> bool {
        self.auth.token().is_some()
    }

    /// One turn of the main loop, a few tens of milliseconds apart. Never blocks on the network.
    pub fn tick(&mut self) {
        let muted = self.mute.muted().unwrap_or(true);
        // Read even when it will be ignored: a press is not kept for later.
        let button: Vec<_> = std::iter::from_fn(|| self.button.event()).collect();
        if muted {
            self.deafen();
            self.end(StopReason::User);
        }
        // After the array is released.
        let _ = self.ring.muted(muted);
        self.ending.retain(|thread| !thread.is_finished());
        self.auth.tick(self.is_idle());

        let pressed = self.buttons(&button);
        match &self.state {
            State::Idle if muted => {}
            State::Idle => {
                let woke = self.listen();
                if (pressed || woke) && self.is_paired() {
                    self.start();
                }
            }
            _ if pressed => self.end(StopReason::User),
            State::Starting { .. } => self.starting(),
            State::Active { .. } => self.active(),
        }
    }

    /// While phones wait, a short press lets them in and holding stops (D-068): neither starts
    /// anything. Otherwise true for a press, which starts or stops as soon as it goes down.
    fn buttons(&mut self, events: &[ButtonEvent]) -> bool {
        let mut pressed = false;
        for event in events {
            match (event, &mut self.state) {
                (ButtonEvent::Down, State::Active { knock, down, .. })
                    if knock.is_some_and(|(_, until)| Instant::now() < until) =>
                {
                    *down = Some(Instant::now());
                }
                (ButtonEvent::Down, _) => pressed = true,
                (ButtonEvent::Up, State::Active { down, .. }) => {
                    if let Some(since) = down.take() {
                        if since.elapsed() < HOLD {
                            self.admit();
                        } else {
                            self.end(StopReason::User);
                        }
                    }
                }
                (ButtonEvent::Up, _) => {}
            }
        }
        if matches!(self.state, State::Active { down: Some(since), .. } if since.elapsed() >= HOLD)
        {
            self.end(StopReason::User);
        }
        pressed
    }

    /// Nothing when nobody waits any more.
    fn admit(&mut self) {
        let State::Active { handle, knock, .. } = &mut self.state else {
            return;
        };
        if !knock.is_some_and(|(_, until)| Instant::now() < until) {
            return;
        }
        // Not sent: the ring keeps pulsing, and another press tries again.
        if handle.join_accept() {
            *knock = None;
            // A ring that cannot say it is listening ends the session.
            if self.ring.session(Light::Listening).is_err() {
                self.end(StopReason::User);
            }
        }
    }

    /// Ends everything and waits for the server to have been told.
    pub fn shutdown(&mut self) {
        self.deafen();
        self.end(StopReason::AppClosing);
        for thread in self.ending.drain(..) {
            let _ = thread.join();
        }
        let _ = self.ring.session(Light::Off);
    }

    /// Listens for the wake phrase while idle and paired. True when it was said.
    fn listen(&mut self) -> bool {
        if self.wake.is_none() || !self.is_paired() {
            self.deafen();
            return false;
        }
        if self.listening.is_none() {
            if Instant::now() < self.listen_after {
                return false;
            }
            let (queue, audio) = source_queue();
            let mut source = self.array.source();
            let opened = source
                .open(AudioSink::new(SourceKind::Room, queue))
                .and_then(|()| {
                    // The light first. A ring that cannot show it keeps the array silent.
                    self.ring
                        .session(Light::Waiting)
                        .map_err(CaptureError::Backend)?;
                    source.play()
                });
            if let Err(error) = opened {
                source.close();
                let _ = self.ring.session(Light::Off);
                note(format_args!("wake phrase: {error}"));
                self.listen_after = Instant::now() + WAKE_RETRY;
                return false;
            }
            self.listening = Some(Listening {
                source,
                audio,
                resampler: None,
            });
        }
        let (Some(listening), Some(wake)) = (&mut self.listening, &mut self.wake) else {
            return false;
        };
        let mut woke = false;
        let mut lost = false;
        for message in listening.audio.try_iter() {
            match message {
                SourceMessage::Audio {
                    sample_rate,
                    samples,
                    ..
                } => {
                    if listening
                        .resampler
                        .as_ref()
                        .is_none_or(|r| r.input_rate() != sample_rate)
                    {
                        listening.resampler = To16k::new(sample_rate).ok();
                    }
                    let mut at_16k = Vec::new();
                    if let Some(resampler) = &mut listening.resampler {
                        resampler.push(&samples, &mut at_16k);
                    }
                    woke |= wake.heard(&at_16k);
                }
                SourceMessage::Lost(_) => lost = true,
                _ => {}
            }
        }
        if lost {
            self.listen_after = Instant::now() + WAKE_RETRY;
            self.deafen();
        }
        woke
    }

    fn deafen(&mut self) {
        if let Some(mut listening) = self.listening.take() {
            listening.source.close();
            // Off only once the array is released.
            let _ = self.ring.session(Light::Off);
        }
    }

    fn start(&mut self) {
        let Some(token) = self.auth.token() else {
            return;
        };
        self.deafen();
        let mut config = SessionConfig::room(
            self.settings.server_url.clone(),
            token,
            &self.settings.version,
        );
        config.timing = self.settings.timing.clone();
        let source: Box<dyn AudioSource> =
            Box::new(Lit::new(self.array.source(), self.ring.clone()));
        let output = self.array.speaker();
        self.meter = Meter::default();
        let (vad, meter) = (self.settings.vad.clone(), self.meter.clone());
        let stopper = Stopper::new();
        let stop = stopper.clone();
        let (started, result) = channel();
        note("starting");
        thread::spawn(move || {
            let processing = Processing {
                vad: Box::new(move || {
                    Ok(Box::new(Metered {
                        inner: vad()?,
                        meter: meter.clone(),
                    }) as Box<dyn Vad>)
                }),
                // The array cancels its own echo (D-051).
                echo: Box::new(PassThrough),
                output,
            };
            // Nobody waiting: the session is dropped here, which stops it.
            let _ = started.send(start_with(config, vec![source], &stop, processing));
        });
        self.state = State::Starting { stopper, result };
    }

    /// Releases the array at once; the server is told in the background.
    fn end(&mut self, reason: StopReason) {
        match std::mem::replace(&mut self.state, State::Idle) {
            State::Idle => return,
            State::Starting { stopper, result } => {
                stopper.stop(reason);
                self.ending.push(thread::spawn(move || {
                    if let Ok(Ok((handle, _events))) = result.recv() {
                        handle.stop(reason);
                    }
                }));
            }
            State::Active {
                stopper, handle, ..
            } => {
                stopper.stop(reason);
                self.ending.push(thread::spawn(move || handle.stop(reason)));
            }
        }
        let _ = self.ring.session(Light::Off);
        note("stopped");
    }

    fn starting(&mut self) {
        let State::Starting { stopper, result } = &self.state else {
            return;
        };
        let failed = match result.try_recv() {
            Err(TryRecvError::Empty) => return,
            Ok(Ok((handle, events))) => {
                let now = Instant::now();
                note("listening");
                self.state = State::Active {
                    stopper: stopper.clone(),
                    handle: Box::new(handle),
                    events,
                    since: now,
                    doa_at: now,
                    knock: None,
                    down: None,
                };
                return;
            }
            Ok(Err(error)) => error,
            Err(TryRecvError::Disconnected) => StartError::Cancelled,
        };
        note(format_args!("not started: {failed}"));
        if failed == StartError::Unauthorized {
            self.auth.refused();
        }
        self.state = State::Idle;
        let _ = self.ring.session(Light::Off);
    }

    fn active(&mut self) {
        let State::Active {
            handle,
            events,
            since,
            doa_at,
            knock,
            ..
        } = &mut self.state
        else {
            return;
        };
        let mut over = false;
        // Server events hold what was said: they are dropped unread, and never logged.
        for event in events.try_iter() {
            match event {
                Event::Connection(ConnectionState::Reconnecting) => {
                    // The server says again who waits once it is back.
                    *knock = None;
                    let _ = self.ring.session(Light::Paused);
                }
                Event::Connection(ConnectionState::Connected) => {
                    // A ring that cannot say so ends the session.
                    over |= self.ring.session(Light::Listening).is_err();
                }
                Event::Warning(Warning::CaptureLost(_)) => {
                    note("the array was lost");
                    over = true;
                }
                Event::Stopped(cause) => {
                    if cause == StopCause::Unauthorized {
                        self.auth.refused();
                    }
                    note(format_args!("session over: {cause:?}"));
                    over = true;
                }
                Event::Server(event) => {
                    if let ServerEvent::JoinRequestedEvent(requested) = *event {
                        let now = Instant::now();
                        if requested.payload.count > 0 {
                            let since = knock.map_or(now, |(since, _)| since);
                            *knock = Some((since, now + JOIN_WINDOW));
                        } else if knock.take().is_some() {
                            over |= self.ring.session(Light::Listening).is_err();
                        }
                    }
                }
                _ => {}
            }
        }
        if let Some((since, until)) = *knock {
            let light = if Instant::now() >= until {
                *knock = None;
                Light::Listening
            } else if (since.elapsed().as_millis() / PULSE.as_millis()).is_multiple_of(2) {
                Light::Knock
            } else {
                Light::Listening
            };
            over |= self.ring.session(light).is_err();
        }
        if !over && doa_at.elapsed() >= DOA_EVERY {
            *doa_at = Instant::now();
            if let (Some(energy), Some(angle)) = (self.meter.take(), self.array.direction()) {
                let at_ms = i64::try_from(since.elapsed().as_millis()).unwrap_or(i64::MAX);
                handle.doa(angle, energy, at_ms);
            }
        }
        if over {
            self.end(StopReason::User);
        }
    }
}

impl Drop for Room {
    fn drop(&mut self) {
        self.shutdown();
    }
}
