//! The one task that owns the socket for a session: forwards the pipeline's output, reads server
//! events, reconnects, and ends the session.

use std::sync::mpsc::Sender;
use std::sync::Arc;
use std::time::Duration;

use ignis_capture_platform::SourceKind;
use ignis_contracts::{
    encode_frame, CardFeedbackMessage, DoaMessage, FrameSource, ServerEvent, SessionMode,
    SessionStartMessage, VadMessage, VadMessageType,
};
use tokio::sync::mpsc::{Receiver, UnboundedReceiver};
use tokio::time::{interval, sleep, Instant, MissedTickBehavior};

use crate::config::Timing;
use crate::net::{Api, Failure, Incoming, Streaming};
use crate::pipeline::Output;
use crate::session::{Capture, ConnectionState, Event, StopCause, StopReason, Warning};

/// How long a practice that the server ended may still play what it already has.
const LAST_WORDS: Duration = Duration::from_secs(2);

#[derive(Default)]
struct SourceState {
    /// The next frame number of this source: per session, carried across reconnects. Only frames
    /// handed to a socket use one, so neither silence nor an outage leaves a gap.
    sequence: u32,
    /// Since when it has been speaking, if it is.
    speaking_since: Option<i64>,
}

#[derive(Default)]
struct Sources {
    mic: SourceState,
    system: SourceState,
    room: SourceState,
}

impl Sources {
    fn of(&mut self, kind: SourceKind) -> &mut SourceState {
        match kind {
            SourceKind::Mic => &mut self.mic,
            SourceKind::System => &mut self.system,
            SourceKind::Room => &mut self.room,
        }
    }
}

fn frame_source(kind: SourceKind) -> FrameSource {
    match kind {
        SourceKind::Mic => FrameSource::Mic,
        SourceKind::System => FrameSource::System,
        SourceKind::Room => FrameSource::Room,
    }
}

fn vad(source: SourceKind, speaking: bool, at_ms: i64) -> VadMessage {
    VadMessage {
        at_ms,
        source,
        speaking,
        type_: VadMessageType::Vad,
    }
}

pub(crate) struct Driver {
    pub(crate) api: Api,
    pub(crate) session_id: String,
    pub(crate) stream_url: String,
    pub(crate) start: SessionStartMessage,
    pub(crate) timing: Timing,
    pub(crate) events: Sender<Event>,
    pub(crate) outputs: Receiver<Output>,
    pub(crate) commands: UnboundedReceiver<StopReason>,
    pub(crate) feedback: UnboundedReceiver<CardFeedbackMessage>,
    pub(crate) doa: Receiver<DoaMessage>,
    pub(crate) accepts: Receiver<()>,
    pub(crate) capture: Arc<Capture>,
}

/// How the streaming of one socket ended.
enum Ended {
    Requested(StopReason),
    Failed(Failure),
}

fn forward(events: &Sender<Event>) -> impl FnMut(ServerEvent) + Send + '_ {
    move |event| {
        let _ = events.send(Event::Server(Box::new(event)));
    }
}

impl Driver {
    pub(crate) async fn run(mut self, mut streaming: Streaming) {
        let mut sources = Sources::default();
        loop {
            match self.stream(&mut streaming, &mut sources).await {
                Ended::Requested(reason) => {
                    return self
                        .finish(Some(streaming), StopCause::Requested(reason))
                        .await;
                }
                Ended::Failed(failure) if failure.is_fatal() => {
                    return self.finish(None, cause(&failure)).await;
                }
                Ended::Failed(_) => drop(streaming),
            }
            self.capture.voice().reset();
            let _ = self
                .events
                .send(Event::Connection(ConnectionState::Reconnecting));
            streaming = match self.reconnect(&mut sources).await {
                Ok(streaming) => streaming,
                Err(cause) => return self.finish(None, cause).await,
            };
            let _ = self
                .events
                .send(Event::Connection(ConnectionState::Connected));
        }
    }

    /// Capture stops first, then the socket says `session.stop`, then `POST .../stop`.
    async fn finish(mut self, streaming: Option<Streaming>, cause: StopCause) {
        // The server ends a practice after its spoken feedback: the microphone goes at once, the
        // last of the voice is heard out. A stop by the person cuts it.
        if self.start.mode == SessionMode::Practice && cause == StopCause::ServerStopped {
            self.capture.release_sources();
            let deadline = Instant::now() + LAST_WORDS;
            while self.capture.voice().pending() > 0 && Instant::now() < deadline {
                sleep(Duration::from_millis(20)).await;
            }
        }
        self.capture.release();
        self.outputs.close();
        if let Some(streaming) = streaming {
            let reason = match cause {
                StopCause::Requested(reason) => reason.as_str(),
                _ => "error",
            };
            streaming.stop(reason, &mut forward(&self.events)).await;
        }
        // Where the server has not forgotten or already stopped the session, or given it away.
        if matches!(cause, StopCause::Requested(_) | StopCause::ConnectionLost) {
            let _ = self.api.stop_session(&self.session_id).await;
        }
        let _ = self.events.send(Event::Stopped(cause));
    }

    async fn stream(&mut self, streaming: &mut Streaming, sources: &mut Sources) -> Ended {
        // What a new socket needs to know: who is speaking now.
        for (kind, since) in [
            (SourceKind::Mic, sources.mic.speaking_since),
            (SourceKind::System, sources.system.speaking_since),
            (SourceKind::Room, sources.room.speaking_since),
        ] {
            if let Some(at_ms) = since {
                if let Err(failure) = streaming.send_vad(vad(kind, true, at_ms)).await {
                    return Ended::Failed(failure);
                }
            }
        }
        let mut ping = interval(self.timing.ping);
        ping.set_missed_tick_behavior(MissedTickBehavior::Delay);
        loop {
            let sent = tokio::select! {
                // A stop wins over everything waiting to be sent.
                biased;
                command = self.commands.recv() => {
                    return Ended::Requested(command.unwrap_or(StopReason::User));
                }
                incoming = streaming.next() => match incoming {
                    Ok(Incoming::Event(event)) => {
                        let ended = Streaming::ended_by(&event);
                        self.capture.voice().event(&event);
                        forward(&self.events)(*event);
                        ended.map_or(Ok(()), Err)
                    }
                    Ok(Incoming::Audio(packet)) => {
                        let played = self.capture.voice().packet(&packet);
                        if played.is_err() {
                            let _ = self.events.send(Event::Warning(Warning::OutputUnavailable));
                        }
                        Ok(())
                    }
                    Err(failure) => Err(failure),
                },
                Some(verdict) = self.feedback.recv() => {
                    if self.capture.is_stopped() {
                        Ok(())
                    } else {
                        streaming.send_feedback(verdict).await
                    }
                }
                Some(doa) = self.doa.recv() => {
                    if self.capture.is_stopped() {
                        Ok(())
                    } else {
                        streaming.send_doa(doa).await
                    }
                }
                Some(()) = self.accepts.recv() => {
                    if self.capture.is_stopped() {
                        Ok(())
                    } else {
                        streaming.send_join_accept().await
                    }
                }
                Some(output) = self.outputs.recv() => {
                    // Checked again: nothing is sent once a stop has begun.
                    if self.capture.is_stopped() {
                        Ok(())
                    } else {
                        self.send(streaming, sources, output).await
                    }
                }
                _ = ping.tick() => {
                    if streaming.silent_for() > self.timing.silence {
                        Err(Failure::Retry("no_answer".into()))
                    } else {
                        streaming.ping().await
                    }
                }
            };
            if let Err(failure) = sent {
                return Ended::Failed(failure);
            }
        }
    }

    async fn send(
        &mut self,
        streaming: &mut Streaming,
        sources: &mut Sources,
        output: Output,
    ) -> Result<(), Failure> {
        match output {
            Output::Packet { kind, packet } => {
                let state = sources.of(kind);
                let Ok(frame) = encode_frame(frame_source(kind), state.sequence, &packet) else {
                    return Ok(());
                };
                state.sequence = state.sequence.wrapping_add(1);
                streaming.send_frame(frame).await
            }
            Output::Vad {
                kind,
                speaking,
                at_ms,
            } => {
                sources.of(kind).speaking_since = speaking.then_some(at_ms);
                streaming.send_vad(vad(kind, speaking, at_ms)).await
            }
            Output::Talking => {
                // Playback stops here, before the server knows.
                let cut = self.capture.voice().talked_over();
                if cut {
                    streaming.send_interrupt().await
                } else {
                    Ok(())
                }
            }
            Output::Lost(kind) => {
                let _ = self.events.send(Event::Warning(Warning::CaptureLost(kind)));
                Ok(())
            }
            Output::Silent(_) => {
                let _ = self.events.send(Event::Warning(Warning::SystemAudioSilent));
                Ok(())
            }
        }
    }

    /// Retries until a new socket is streaming. Audio captured meanwhile is discarded.
    async fn reconnect(&mut self, sources: &mut Sources) -> Result<Streaming, StopCause> {
        let Self {
            api,
            stream_url,
            start,
            timing,
            events,
            outputs,
            commands,
            feedback,
            doa,
            accepts,
            ..
        } = self;
        let attempts = async {
            let deadline = Instant::now() + timing.reconnect_window;
            let mut wait = timing.first_retry;
            loop {
                sleep(wait).await;
                if Instant::now() >= deadline {
                    return Err(StopCause::ConnectionLost);
                }
                // Every socket starts afresh on the server: session.start again (13.1).
                let attempt = match api.connect(stream_url, timing.request).await {
                    Ok(link) => {
                        link.start(start, timing.start_ack, &mut forward(events))
                            .await
                    }
                    Err(failure) => Err(failure),
                };
                match attempt {
                    Ok(streaming) => return Ok(streaming),
                    Err(failure) if failure.is_fatal() => return Err(cause(&failure)),
                    Err(_) => wait = (wait * 2).min(timing.max_retry),
                }
            }
        };
        tokio::pin!(attempts);
        loop {
            tokio::select! {
                biased;
                command = commands.recv() => {
                    return Err(StopCause::Requested(command.unwrap_or(StopReason::User)));
                }
                // Not kept for the next socket.
                Some(_) = feedback.recv() => {}
                Some(_) = doa.recv() => {}
                Some(()) = accepts.recv() => {}
                Some(output) = outputs.recv() => match output {
                    Output::Packet { .. } | Output::Talking => {}
                    Output::Vad { kind, speaking, at_ms } => {
                        sources.of(kind).speaking_since = speaking.then_some(at_ms);
                    }
                    Output::Lost(kind) => {
                        let _ = events.send(Event::Warning(Warning::CaptureLost(kind)));
                    }
                    Output::Silent(_) => {
                        let _ = events.send(Event::Warning(Warning::SystemAudioSilent));
                    }
                },
                result = &mut attempts => return result,
            }
        }
    }
}

fn cause(failure: &Failure) -> StopCause {
    match failure {
        Failure::Unauthorized => StopCause::Unauthorized,
        Failure::SessionLost => StopCause::SessionLost,
        Failure::Stopped => StopCause::ServerStopped,
        Failure::Replaced => StopCause::Replaced,
        Failure::TooManySessions | Failure::Retry(_) => StopCause::ConnectionLost,
    }
}
