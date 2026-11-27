//! The HTTP calls (13.5) and the stream socket (13.1).
//!
//! The socket is a type state: a [`Link`] can only send `session.start`; only the [`Streaming`]
//! it becomes once the server answers `active` can send audio and `vad`; `stop` consumes it. So no
//! audio can leave before a session starts or after it stops.

use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use ignis_contracts::{
    decode_frame, CardFeedbackMessage, ClientMessage, DoaMessage, FrameSource, InterruptMessage,
    InterruptMessageType, JoinAcceptMessage, JoinAcceptMessageType, MeetingSessionCreated, Profile,
    ServerEvent, SessionCreated, SessionMode, SessionStartMessage, SessionStatus,
    SessionStopMessage, SessionStopMessageType, VadMessage,
};
use tokio::net::TcpStream;
use tokio::time::{timeout, Instant};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::header::{HeaderValue, AUTHORIZATION};
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::{Error as WsError, Message};
use tokio_tungstenite::{connect_async_with_config, MaybeTlsStream, WebSocketStream};

use crate::config::{Timing, Token};

/// A server event is small text, and a down frame is one Opus packet.
const MAX_SERVER_MESSAGE: usize = 256 * 1024;
/// A socket that cannot take a message within this time is treated as gone.
const SEND_TIMEOUT: Duration = Duration::from_secs(5);
/// How long `stop` waits for the server to confirm.
const STOP_ACK: Duration = Duration::from_secs(1);
const CLOSE_NORMAL: u16 = 1000;
const CLOSE_REPLACED: u16 = 4001;
const PRACTICE_PATH: &str = "/v1/practice/stream";

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// Why a socket or a request cannot go on.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Failure {
    Unauthorized,
    TooManySessions,
    /// The server no longer knows the session (evicted or restarted).
    SessionLost,
    /// The session was stopped on the server.
    Stopped,
    /// Another socket took this session over.
    Replaced,
    /// Worth another try: network, 5xx, or a refusal that may pass. Holds a code, never text
    /// anyone said.
    Retry(String),
}

impl Failure {
    pub(crate) fn is_fatal(&self) -> bool {
        !matches!(self, Self::Retry(_))
    }

    fn status(status: u16) -> Self {
        match status {
            401 => Self::Unauthorized,
            403 | 404 => Self::SessionLost,
            409 => Self::Stopped,
            429 => Self::TooManySessions,
            other => Self::Retry(format!("http_{other}")),
        }
    }
}

/// A reply to a read of the person's own data is text; more than this is not one.
const MAX_REPLY: usize = 4 * 1024 * 1024;

/// Why a read failed. Carries nothing the server wrote.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FetchError {
    Unauthorized,
    Forbidden,
    NotFound,
    /// Too many tries: wait.
    RateLimited,
    /// No answer, or the server had a problem.
    Unreachable,
    /// An answer that cannot be used.
    Rejected,
}

impl FetchError {
    fn status(status: u16) -> Self {
        match status {
            401 => Self::Unauthorized,
            403 => Self::Forbidden,
            404 => Self::NotFound,
            429 => Self::RateLimited,
            500.. => Self::Unreachable,
            _ => Self::Rejected,
        }
    }
}

/// `GET {server}/v1/{segments}?{query}` with the bearer token (13.5): the body of a 2xx reply.
/// Blocks; not to be called from an async context. Each segment and value is encoded, so none can
/// reach another path or another server.
pub fn fetch(
    server_url: &str,
    token: Token,
    segments: &[&str],
    query: &[(&str, &str)],
) -> Result<Vec<u8>, FetchError> {
    let api = Api::new(server_url, token, Timing::default().request)
        .map_err(|_| FetchError::Unreachable)?;
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|_| FetchError::Rejected)?
        .block_on(api.get(segments, query))
}

/// A request with a body.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verb {
    Post,
    Patch,
}

/// `{verb} {server}/v1/{segments}` with a JSON body: the body of a 2xx reply. The token is absent
/// only for the two sign-in requests (D-036). Blocks, as `fetch` does.
pub fn send(
    server_url: &str,
    token: Option<Token>,
    verb: Verb,
    segments: &[&str],
    json: Vec<u8>,
) -> Result<Vec<u8>, FetchError> {
    let anonymous = token.is_none();
    let token = token.unwrap_or_else(|| Token::new(""));
    let api = Api::new(server_url, token, Timing::default().request)
        .map_err(|_| FetchError::Unreachable)?;
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|_| FetchError::Rejected)?
        .block_on(async {
            let method = match verb {
                Verb::Post => reqwest::Method::POST,
                Verb::Patch => reqwest::Method::PATCH,
            };
            let mut request = api
                .http
                .request(method, api.url(segments)?)
                .header("content-type", "application/json")
                .body(json);
            if !anonymous {
                request = request.bearer_auth(api.token.secret());
            }
            reply(request).await
        })
}

/// The body of a 2xx reply, of bounded size.
pub(crate) async fn reply(request: reqwest::RequestBuilder) -> Result<Vec<u8>, FetchError> {
    let mut response = request.send().await.map_err(|_| FetchError::Unreachable)?;
    if !response.status().is_success() {
        return Err(FetchError::status(response.status().as_u16()));
    }
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| FetchError::Unreachable)?
    {
        if body.len() + chunk.len() > MAX_REPLY {
            return Err(FetchError::Rejected);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

fn is_practice_path(stream: &str) -> bool {
    reqwest::Url::parse(stream).is_ok_and(|url| url.path().ends_with(PRACTICE_PATH))
}

/// What a socket delivers.
pub(crate) enum Incoming {
    Event(Box<ServerEvent>),
    /// The Opus packet of a down frame (13.1).
    Audio(Vec<u8>),
}

pub(crate) struct Api {
    http: reqwest::Client,
    base: String,
    token: Token,
}

fn is_loopback(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "[::1]")
}

/// The server URL without a trailing slash. The token only travels in the clear to this machine.
pub fn check_server_url(url: &str) -> Result<String, String> {
    let parsed = reqwest::Url::parse(url.trim()).map_err(|_| "not a URL".to_owned())?;
    let host = parsed.host_str().ok_or("no host in the URL")?;
    match parsed.scheme() {
        "https" => {}
        "http" if is_loopback(host) => {}
        "http" => return Err("http is only accepted for this machine; use https".into()),
        _ => return Err("the server URL must start with https://".into()),
    }
    Ok(parsed.as_str().trim_end_matches('/').to_owned())
}

/// The token goes with the stream URL, so it must name the host and port of the configured server
/// (443 and 80 being the same as none) and be `wss`, or `ws` where the server URL is `http`, which
/// is this machine only. Returns the URL as it was parsed: the one to connect to, so that the
/// socket library cannot read another host out of the same text.
fn check_stream_url(base: &str, stream: &str) -> Result<String, Failure> {
    let refused = || Failure::Retry("insecure_stream_url".into());
    let base = reqwest::Url::parse(base).map_err(|_| refused())?;
    let stream = reqwest::Url::parse(stream).map_err(|_| refused())?;
    let secure = stream.scheme() == "wss" || (stream.scheme() == "ws" && base.scheme() == "http");
    let same_server = stream.host_str() == base.host_str()
        && stream.port_or_known_default() == base.port_or_known_default();
    let no_user = stream.username().is_empty() && stream.password().is_none();
    if secure && same_server && no_user {
        Ok(stream.into())
    } else {
        Err(refused())
    }
}

impl Api {
    pub(crate) fn new(server_url: &str, token: Token, request: Duration) -> Result<Self, String> {
        // Fails only when a provider is already installed, which is just as good.
        let _ = rustls::crypto::ring::default_provider().install_default();
        let http = reqwest::Client::builder()
            .timeout(request)
            // A redirect must not carry the token somewhere else.
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| "the HTTP client could not be built".to_owned())?;
        Ok(Self {
            http,
            base: check_server_url(server_url)?,
            token,
        })
    }

    async fn post(
        &self,
        path: &str,
        json: Option<&'static str>,
    ) -> Result<reqwest::Response, Failure> {
        let mut request = self
            .http
            .post(format!("{}/v1/{path}", self.base))
            .bearer_auth(self.token.secret());
        if let Some(json) = json {
            request = request
                .header("content-type", "application/json")
                .body(json);
        }
        let response = request
            .send()
            .await
            .map_err(|_| Failure::Retry("unreachable".into()))?;
        if response.status().is_success() {
            Ok(response)
        } else {
            Err(Failure::status(response.status().as_u16()))
        }
    }

    /// Each segment is encoded, so none can reach another path or another server.
    fn url(&self, segments: &[&str]) -> Result<reqwest::Url, FetchError> {
        let mut url = reqwest::Url::parse(&self.base).map_err(|_| FetchError::Rejected)?;
        url.path_segments_mut()
            .map_err(|()| FetchError::Rejected)?
            .pop_if_empty()
            .push("v1")
            .extend(segments);
        Ok(url)
    }

    async fn get(&self, segments: &[&str], query: &[(&str, &str)]) -> Result<Vec<u8>, FetchError> {
        let mut url = self.url(segments)?;
        if !query.is_empty() {
            url.query_pairs_mut().extend_pairs(query);
        }
        reply(self.http.get(url).bearer_auth(self.token.secret())).await
    }

    /// A room device's `POST /v1/sessions` (13.5, D-061): the session and the room's profile.
    pub(crate) async fn create_room_session(&self) -> Result<(SessionCreated, Profile), Failure> {
        let body = self
            .post("sessions", Some(r#"{"mode":"meeting"}"#))
            .await?
            .bytes()
            .await
            .map_err(|_| Failure::Retry("unreachable".into()))?;
        let created: MeetingSessionCreated = serde_json::from_slice(&body)
            .map_err(|_| Failure::Retry("bad_session_response".into()))?;
        let session = SessionCreated {
            stream_url: check_stream_url(&self.base, &created.stream_url)?,
            session_id: created.session_id,
        };
        Ok((session, created.profile))
    }

    /// `POST /v1/sessions` for a meeting, `POST /v1/me/practice` for a practice. The stream URL
    /// must be on the configured server either way; a practice's is `/v1/practice/stream` (D-035).
    pub(crate) async fn create_session(
        &self,
        mode: SessionMode,
    ) -> Result<SessionCreated, Failure> {
        let practice = mode == SessionMode::Practice;
        let (path, json) = if practice {
            ("me/practice", Some("{}"))
        } else {
            ("sessions", None)
        };
        let body = self
            .post(path, json)
            .await?
            .bytes()
            .await
            .map_err(|_| Failure::Retry("unreachable".into()))?;
        let mut created: SessionCreated = serde_json::from_slice(&body)
            .map_err(|_| Failure::Retry("bad_session_response".into()))?;
        created.stream_url = check_stream_url(&self.base, &created.stream_url)?;
        if practice && !is_practice_path(&created.stream_url) {
            return Err(Failure::Retry("insecure_stream_url".into()));
        }
        Ok(created)
    }

    pub(crate) async fn stop_session(&self, session_id: &str) -> Result<(), Failure> {
        self.post(&format!("sessions/{session_id}/stop"), None)
            .await
            .map(|_| ())
    }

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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_token_does_not_travel_in_the_clear() {
        assert_eq!(
            check_server_url("https://api.example.com/").unwrap(),
            "https://api.example.com"
        );
        assert!(check_server_url("http://127.0.0.1:8080").is_ok());
        assert!(check_server_url("http://localhost:8080").is_ok());
        for bad in [
            "http://api.example.com",
            "http://localhost.example.com",
            "ws://localhost",
            "api.example.com",
        ] {
            assert!(check_server_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn the_token_only_goes_to_the_configured_server() {
        let https = "https://api.example.com";
        let on_port = "https://api.example.com:8443";
        let local = "http://127.0.0.1:8080";
        for (base, stream) in [
            (https, "wss://api.example.com/v1/stream?session=s"),
            (https, "wss://API.example.com:443/v1/stream"),
            (on_port, "wss://api.example.com:8443/v1/stream"),
            (local, "ws://127.0.0.1:8080/v1/stream"),
            (local, "wss://127.0.0.1:8080/v1/stream"),
        ] {
            assert!(check_stream_url(base, stream).is_ok(), "{base} {stream}");
        }
        for (base, stream) in [
            (https, "ws://api.example.com/v1/stream"),
            (https, "ws://127.0.0.1/v1/stream"),
            (https, "https://api.example.com/v1/stream"),
            (https, "wss://other.example.com/v1/stream"),
            (https, "wss://api.example.com.evil.test/v1/stream"),
            (https, "wss://api.example.com:8443/v1/stream"),
            (https, "wss://api.example.com@evil.test/v1/stream"),
            (https, "wss://user:pass@api.example.com/v1/stream"),
            (https, "not a URL"),
            (on_port, "wss://api.example.com/v1/stream"),
            (local, "ws://127.0.0.1:9999/v1/stream"),
            (local, "ws://127.0.0.1/v1/stream"),
            (local, "ws://localhost:8080/v1/stream"),
            (local, "ws://api.example.com:8080/v1/stream"),
        ] {
            assert!(check_stream_url(base, stream).is_err(), "{base} {stream}");
        }
        // A backslash is a slash to the checker; the socket gets the URL the checker read.
        assert_eq!(
            check_stream_url(https, r"wss://api.example.com\@evil.test/v1").unwrap(),
            "wss://api.example.com/@evil.test/v1"
        );
    }

    #[test]
    fn a_practice_streams_on_its_own_path() {
        assert!(is_practice_path(
            "wss://a.test/v1/practice/stream?session=s"
        ));
        assert!(!is_practice_path("wss://a.test/v1/stream?session=s"));
    }

    #[test]
    fn a_sign_in_request_carries_no_token() {
        use std::io::{BufRead, BufReader, Write};

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let lines: Vec<String> = BufReader::new(socket.try_clone().unwrap())
                .lines()
                .map(Result::unwrap)
                .take_while(|line| !line.is_empty())
                .collect();
            write!(
                socket,
                "HTTP/1.1 429 Too Many Requests\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
            )
            .unwrap();
            lines.join("\n").to_lowercase()
        });
        assert_eq!(
            send(
                &url,
                None,
                Verb::Post,
                &["auth", "magic-link"],
                b"{}".to_vec()
            ),
            Err(FetchError::RateLimited)
        );
        let asked = server.join().unwrap();
        assert!(asked.starts_with("post /v1/auth/magic-link http/1.1"));
        assert!(!asked.contains("authorization"));
    }

    #[test]
    fn a_read_sends_the_token_and_encodes_what_it_is_given() {
        use std::io::{BufRead, BufReader, Write};

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let mut asked = Vec::new();
            for reply in ["200 OK", "404 Not Found"] {
                let (mut socket, _) = listener.accept().unwrap();
                let lines: Vec<String> = BufReader::new(socket.try_clone().unwrap())
                    .lines()
                    .map(Result::unwrap)
                    .take_while(|line| !line.is_empty())
                    .collect();
                asked.push(lines.join("\n"));
                write!(
                    socket,
                    "HTTP/1.1 {reply}\r\ncontent-length: 2\r\nconnection: close\r\n\r\n{{}}"
                )
                .unwrap();
            }
            asked
        });
        let get = |segments: &[&str], query: &[(&str, &str)]| {
            fetch(&url, Token::new("t0k"), segments, query)
        };
        assert_eq!(
            get(&["me", "words"], &[("cursor", "a&b=c")]),
            Ok(b"{}".to_vec())
        );
        assert_eq!(get(&["me", "a/b"], &[]), Err(FetchError::NotFound));
        let asked = server.join().unwrap();
        assert!(asked[0].starts_with("GET /v1/me/words?cursor=a%26b%3Dc HTTP/1.1"));
        assert!(asked[0]
            .to_lowercase()
            .contains("authorization: bearer t0k"));
        assert!(asked[1].starts_with("GET /v1/me/a%2Fb HTTP/1.1"));
    }
}
