use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use ignis_contracts::{
    decode_frame, CardFeedbackMessage, ClientMessage, DoaMessage, FrameSource, InterruptMessage,
    InterruptMessageType, JoinAcceptMessage, JoinAcceptMessageType, ServerEvent,
    SessionStartMessage, SessionStatus, SessionStopMessage, SessionStopMessageType, VadMessage,
};
use tokio::net::TcpStream;
use tokio::time::{timeout, Instant};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::header::{HeaderValue, AUTHORIZATION};
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::{Error as WsError, Message};
use tokio_tungstenite::{connect_async_with_config, MaybeTlsStream, WebSocketStream};

use super::http::{Api, Failure};

/// A server event is small text, and a down frame is one Opus packet.
const MAX_SERVER_MESSAGE: usize = 256 * 1024;
/// A socket that cannot take a message within this time is treated as gone.
const SEND_TIMEOUT: Duration = Duration::from_secs(5);
/// How long `stop` waits for the server to confirm.
const STOP_ACK: Duration = Duration::from_secs(1);
const CLOSE_NORMAL: u16 = 1000;
const CLOSE_REPLACED: u16 = 4001;

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// What a socket delivers.
pub(crate) enum Incoming {
    Event(Box<ServerEvent>),
    /// The Opus packet of a down frame (13.1).
    Audio(Vec<u8>),
}

impl Api {
    pub(crate) async fn connect(&self, stream_url: &str, limit: Duration) -> Result<Link, Failure> {
        let retry = |code: &str| Failure::Retry(code.to_owned());
        let mut request = stream_url
            .into_client_request()
            .map_err(|_| retry("bad_stream_url"))?;
        let mut bearer = HeaderValue::from_str(&format!("Bearer {}", self.token.secret()))
            .map_err(|_| Failure::Unauthorized)?;
        bearer.set_sensitive(true);
        request.headers_mut().insert(AUTHORIZATION, bearer);
        let config = WebSocketConfig::default()
            .max_message_size(Some(MAX_SERVER_MESSAGE))
            .max_frame_size(Some(MAX_SERVER_MESSAGE));
        match timeout(
            limit,
            connect_async_with_config(request, Some(config), false),
        )
        .await
        {
            Err(_) => Err(retry("connect_timeout")),
            Ok(Err(WsError::Http(response))) => Err(Failure::status(response.status().as_u16())),
            Ok(Err(_)) => Err(retry("unreachable")),
            Ok(Ok((socket, _))) => Ok(Link {
                inner: Inner {
                    socket,
                    seq: 0,
                    heard: Instant::now(),
                },
            }),
        }
    }
}

struct Inner {
    socket: Socket,
    /// The last server `seq` applied on this socket (13.1).
    seq: u64,
    heard: Instant,
}

impl Inner {
    async fn send(&mut self, message: Message) -> Result<(), Failure> {
        match timeout(SEND_TIMEOUT, self.socket.send(message)).await {
            Ok(Ok(())) => Ok(()),
            _ => Err(Failure::Retry("send_failed".into())),
        }
    }

    async fn send_json(&mut self, message: &ClientMessage) -> Result<(), Failure> {
        let text = serde_json::to_string(message)
            .map_err(|_| Failure::Retry("serialise_failed".into()))?;
        self.send(Message::text(text)).await
    }

    /// The next server event not seen before, or down frame. Cancel safe.
    async fn next(&mut self) -> Result<Incoming, Failure> {
        loop {
            let message = match self.socket.next().await {
                Some(Ok(message)) => message,
                _ => return Err(Failure::Retry("socket_closed".into())),
            };
            self.heard = Instant::now();
            let text = match message {
                Message::Text(text) => text,
                Message::Close(frame) => {
                    return Err(match frame.map(|f| (u16::from(f.code), f.reason)) {
                        Some((CLOSE_REPLACED, _)) => Failure::Replaced,
                        Some((CLOSE_NORMAL, reason)) if reason.as_str() == "expired" => {
                            Failure::SessionLost
                        }
                        _ => Failure::Retry("socket_closed".into()),
                    })
                }
                Message::Binary(data) => match decode_frame(&data) {
                    Ok(frame) if frame.source == FrameSource::Down => {
                        return Ok(Incoming::Audio(frame.packet.to_vec()))
                    }
                    _ => continue,
                },
                _ => continue,
            };
            // The parser's message could quote what was said: it is dropped.
            let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else {
                continue;
            };
            let seq = value["seq"].as_u64().unwrap_or(0);
            if seq <= self.seq {
                continue;
            }
            self.seq = seq;
            // An event of a type this version does not know is skipped.
            if let Ok(event) = serde_json::from_value(value) {
                return Ok(Incoming::Event(Box::new(event)));
            }
        }
    }
}

fn status_of(event: &ServerEvent) -> Option<SessionStatus> {
    match event {
        ServerEvent::SessionStateEvent(state) => Some(state.payload.status),
        _ => None,
    }
}

/// An open socket on which no session is capturing yet.
pub(crate) struct Link {
    inner: Inner,
}

impl Link {
    /// Sends `session.start` and waits for `session.state` active.
    pub(crate) async fn start(
        mut self,
        message: &SessionStartMessage,
        limit: Duration,
        on_event: &mut (dyn FnMut(ServerEvent) + Send),
    ) -> Result<Streaming, Failure> {
        self.inner
            .send_json(&ClientMessage::SessionStartMessage(message.clone()))
            .await?;
        let deadline = Instant::now() + limit;
        loop {
            let incoming = tokio::time::timeout_at(deadline, self.inner.next())
                .await
                .map_err(|_| Failure::Retry("start_timeout".into()))??;
            // Nothing is played before the session is active.
            let Incoming::Event(event) = incoming else {
                continue;
            };
            let event = *event;
            let status = status_of(&event);
            let refused = match &event {
                ServerEvent::ServerErrorEvent(error) => Some(error.payload.code.clone()),
                _ => None,
            };
            on_event(event);
            match (status, refused) {
                (Some(SessionStatus::Active), _) => return Ok(Streaming { inner: self.inner }),
                (Some(SessionStatus::Stopped), _) => return Err(Failure::Stopped),
                (_, Some(code)) if code == "session_stopped" => return Err(Failure::Stopped),
                (_, Some(code)) => return Err(Failure::Retry(code)),
                _ => {}
            }
        }
    }
}

/// A socket whose session is active.
pub(crate) struct Streaming {
    inner: Inner,
}

impl Streaming {
    pub(crate) async fn next(&mut self) -> Result<Incoming, Failure> {
        self.inner.next().await
    }

    pub(crate) fn ended_by(event: &ServerEvent) -> Option<Failure> {
        (status_of(event) == Some(SessionStatus::Stopped)).then_some(Failure::Stopped)
    }

    pub(crate) fn silent_for(&self) -> Duration {
        self.inner.heard.elapsed()
    }

    pub(crate) async fn send_frame(&mut self, frame: Vec<u8>) -> Result<(), Failure> {
        self.inner.send(Message::binary(frame)).await
    }

    pub(crate) async fn send_vad(&mut self, vad: VadMessage) -> Result<(), Failure> {
        self.inner.send_json(&ClientMessage::VadMessage(vad)).await
    }

    pub(crate) async fn send_doa(&mut self, doa: DoaMessage) -> Result<(), Failure> {
        self.inner.send_json(&ClientMessage::DoaMessage(doa)).await
    }

    pub(crate) async fn send_join_accept(&mut self) -> Result<(), Failure> {
        let message = JoinAcceptMessage {
            type_: JoinAcceptMessageType::JoinAccept,
        };
        self.inner
            .send_json(&ClientMessage::JoinAcceptMessage(message))
            .await
    }

    pub(crate) async fn send_feedback(
        &mut self,
        feedback: CardFeedbackMessage,
    ) -> Result<(), Failure> {
        self.inner
            .send_json(&ClientMessage::CardFeedbackMessage(feedback))
            .await
    }

    /// The person talked over Ignis's voice (13.1).
    pub(crate) async fn send_interrupt(&mut self) -> Result<(), Failure> {
        let message = InterruptMessage {
            type_: InterruptMessageType::Interrupt,
        };
        self.inner
            .send_json(&ClientMessage::InterruptMessage(message))
            .await
    }

    pub(crate) async fn ping(&mut self) -> Result<(), Failure> {
        self.inner.send(Message::Ping(Default::default())).await
    }

    /// Sends `session.stop`, waits a moment for the server's confirmation and closes.
    pub(crate) async fn stop(
        mut self,
        reason: &str,
        on_event: &mut (dyn FnMut(ServerEvent) + Send),
    ) {
        let message = ClientMessage::SessionStopMessage(SessionStopMessage {
            reason: reason.to_owned(),
            type_: SessionStopMessageType::SessionStop,
        });
        if self.inner.send_json(&message).await.is_err() {
            return;
        }
        let _ = timeout(STOP_ACK, async {
            while let Ok(incoming) = self.inner.next().await {
                let Incoming::Event(event) = incoming else {
                    continue;
                };
                let event = *event;
                let stopped = status_of(&event) == Some(SessionStatus::Stopped);
                on_event(event);
                if stopped {
                    break;
                }
            }
        })
        .await;
        let _ = timeout(STOP_ACK, self.inner.socket.close(None)).await;
    }
}
