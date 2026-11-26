//! A gateway stand-in on one port, behaving like `services/core/src/gateway`: POST /v1/sessions
//! (200), POST .../stop (204, no body), and a socket on which each connection starts with no
//! capture, `seq` starts at 1, and audio before `session.state` active is refused. It records
//! everything it receives, in order. Nothing is written to disk.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use ignis_capture::contracts::{decode_frame, encode_frame, ClientMessage, FrameSource};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::runtime::Runtime;
use tokio::time::Instant;
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::protocol::CloseFrame;
use tokio_tungstenite::tungstenite::Message;

pub const TOKEN: &str = "test-token";
const SESSION: &str = "ses_1";

/// What the server does with one socket.
#[derive(Clone, Copy, Debug)]
pub enum Plan {
    /// Works until the client leaves.
    Normal,
    /// Refuses the upgrade with this status.
    Refuse(u16),
    /// Answers session.start with an error of this code.
    FailStart(&'static str),
    /// After this many audio frames, the connection is cut without a close frame.
    Cut(usize),
    /// After this many audio frames, closes with this code.
    Close(usize, u16),
    /// After this many audio frames, says the session is stopped.
    Stopped(usize),
}

#[derive(Clone, Debug, PartialEq)]
pub enum Entry {
    Post(String),
    Socket(usize),
    Text(usize, Value),
    Audio {
        socket: usize,
        source: FrameSource,
        sequence: u32,
        bytes: usize,
    },
    /// The server sent `session.state` active.
    Active(usize),
    /// The client's side of the socket ended.
    Closed(usize),
}

#[derive(Default)]
pub struct Script {
    /// One per socket, in order; sockets beyond the list are `Normal`.
    pub sockets: VecDeque<Plan>,
    /// How long after session.start the server answers active.
    pub ack_delay: Duration,
    /// Refuse POST /v1/sessions with this status.
    pub refuse_create: Option<u16>,
    /// Called just before the server answers active.
    pub before_active: Option<Box<dyn Fn() + Send>>,
    /// After active, announces a spoken line of this reason and sends its audio; it ends when the
    /// client interrupts, after some frames that were already on their way.
    pub speak: Option<&'static str>,
    /// Behaves towards a room device as the gateway does: POST /v1/sessions needs the body
    /// `{"mode":"meeting"}`, and session.start must be a meeting with the room source alone.
    pub room: bool,
    /// Counts for `join.requested`, each sent once on the active socket as soon as it is put here.
    pub knocks: Arc<Mutex<VecDeque<u64>>>,
    /// Statuses of POST /v1/devices/room/token, one per call; beyond the list, 200.
    pub tokens: VecDeque<u16>,
}

/// Packets of a spoken line: 20 ms of a tone each.
pub const SPOKEN_PACKETS: u32 = 25;

fn down_frames(first: u32, count: u32) -> Vec<Message> {
    let mut encoder =
        opus::Encoder::new(16_000, opus::Channels::Mono, opus::Application::Voip).unwrap();
    let tone: Vec<f32> = (0..320).map(|i| (i as f32 * 0.17).sin() * 0.5).collect();
    (first..first + count)
        .map(|sequence| {
            let packet = encoder.encode_vec_float(&tone, 1275).unwrap();
            Message::binary(encode_frame(FrameSource::Down, sequence, &packet).unwrap())
        })
        .collect()
}

type Log = Arc<Mutex<Vec<Entry>>>;

pub struct FakeServer {
    pub url: String,
    log: Log,
    _runtime: Runtime,
}

impl FakeServer {
    pub fn start(script: Script) -> Self {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .unwrap();
        let listener = runtime.block_on(TcpListener::bind("127.0.0.1:0")).unwrap();
        let address = listener.local_addr().unwrap();
        let log: Log = Arc::default();
        let script = Arc::new(Mutex::new(script));
        let sockets = Arc::new(Mutex::new(0usize));
        let shared = log.clone();
        runtime.spawn(async move {
            while let Ok((stream, _)) = listener.accept().await {
                let (log, script, sockets) = (shared.clone(), script.clone(), sockets.clone());
                tokio::spawn(async move {
                    let mut head = [0u8; 2048];
                    // Wait until the whole request head can be seen.
                    let head = loop {
                        let Ok(read) = stream.peek(&mut head).await else {
                            return;
                        };
                        let text = String::from_utf8_lossy(&head[..read]).to_ascii_lowercase();
                        if text.contains("\r\n\r\n") {
                            break text;
                        }
                        if read == 0 {
                            return;
                        }
                        tokio::time::sleep(Duration::from_millis(5)).await;
                    };
                    if head.contains("upgrade: websocket") {
                        let number = {
                            let mut sockets = sockets.lock().unwrap();
                            *sockets += 1;
                            *sockets
                        };
                        let plan = script
                            .lock()
                            .unwrap()
                            .sockets
                            .pop_front()
                            .unwrap_or(Plan::Normal);
                        socket(stream, number, plan, log, script).await;
                    } else {
                        http(stream, address.to_string(), script, log).await;
                    }
                });
            }
        });
        Self {
            url: format!("http://{address}"),
            log,
            _runtime: runtime,
        }
    }

    pub fn log(&self) -> Vec<Entry> {
        self.log.lock().unwrap().clone()
    }
}

async fn http(mut stream: TcpStream, host: String, script: Arc<Mutex<Script>>, log: Log) {
    let mut request = Vec::new();
    let mut buffer = [0u8; 1024];
    // The head, and as much of a body as it announces.
    let complete = |request: &[u8]| {
        let text = String::from_utf8_lossy(request).to_ascii_lowercase();
        let Some((head, body)) = text.split_once("\r\n\r\n") else {
            return false;
        };
        let length = head
            .lines()
            .find_map(|line| line.strip_prefix("content-length:"))
            .and_then(|value| value.trim().parse::<usize>().ok());
        body.len() >= length.unwrap_or(0)
    };
    while !complete(&request) {
        match stream.read(&mut buffer).await {
            Ok(0) | Err(_) => return,
            Ok(read) => request.extend_from_slice(&buffer[..read]),
        }
    }
    let request = String::from_utf8_lossy(&request);
    let path = request.split_whitespace().nth(1).unwrap_or("").to_owned();
    let authorised = request
        .lines()
        .any(|line| line.eq_ignore_ascii_case(&format!("authorization: Bearer {TOKEN}")));
    log.lock().unwrap().push(Entry::Post(path.clone()));
    let sent = request.split_once("\r\n\r\n").map_or("", |(_, body)| body);
    let (refuse_create, room) = {
        let script = script.lock().unwrap();
        (script.refuse_create, script.room)
    };
    let (status, body) = if path == "/v1/devices/room/token" {
        let known = serde_json::from_str::<Value>(sent)
            .is_ok_and(|v| v["serial"].is_string() && v["secret"].is_string());
        match script.lock().unwrap().tokens.pop_front().unwrap_or(200) {
            _ if !known => (422, String::new()),
            200 => (
                200,
                json!({ "device_token": TOKEN, "room_id": "room_1" }).to_string(),
            ),
            status => (status, String::new()),
        }
    } else if !authorised {
        (401, String::new())
    } else if path == "/v1/sessions" || path == "/v1/me/practice" {
        match refuse_create {
            Some(status) => (status, String::new()),
            None => {
                let stream = if path == "/v1/sessions" {
                    "stream"
                } else {
                    "practice/stream"
                };
                let url = format!("ws://{host}/v1/{stream}?session={SESSION}");
                let mut created = json!({ "session_id": SESSION, "stream_url": url });
                if room {
                    created["meeting_id"] = json!("mtg_1");
                    created["profile"] = json!("boardroom");
                }
                if room
                    && serde_json::from_str::<Value>(sent).ok() != Some(json!({"mode":"meeting"}))
                {
                    (422, String::new())
                } else {
                    (200, created.to_string())
                }
            }
        }
    } else if path == format!("/v1/sessions/{SESSION}/stop") {
        (204, String::new())
    } else {
        (404, String::new())
    };
    let response = format!(
        "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\nconnection: close\r\n\
         content-length: {}\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes()).await;
    let _ = stream.shutdown().await;
}

pub fn event(seq: u64, kind: &str, payload: Value) -> Message {
    Message::text(
        json!({
            "v": "1.0", "event_id": format!("evt_{seq}"), "seq": seq, "type": kind,
            "session_id": SESSION, "at": "2026-11-25T10:00:00.000Z", "payload": payload,
        })
        .to_string(),
    )
}

fn state(seq: u64, status: &str) -> Message {
    event(
        seq,
        "session.state",
        json!({
            "status": status, "mode": "meeting", "profile": "team", "meeting_id": null,
            "participants": [{ "user_id": "usr_ana", "display_name": "Ana", "on_ignis": true }],
        }),
    )
}

fn line(seq: u64) -> Message {
    event(
        seq,
        "transcript.line",
        json!({
            "segment_id": "seg_1", "speaker": { "user_id": "usr_ana", "label": "Ana" },
            "text": "hello", "language": "en", "at": "2026-11-25T10:00:00.000Z", "final": true,
        }),
    )
}

fn card() -> Value {
    json!({
        "intervention_id": "int_1", "kind": "word_hint", "signal": "code_switch",
        "targets": ["usr_ana"], "expression": "postpone", "meaning": "adiar", "language": "en",
        "plain": null, "meaning_source": null, "example": null, "said": "adiar", "candidates": null, "tier": 1,
        "expires_at": "2026-11-25T10:00:08.000Z",
    })
}

async fn socket(
    stream: TcpStream,
    number: usize,
    plan: Plan,
    log: Log,
    script: Arc<Mutex<Script>>,
) {
    // The shape of the callback is tungstenite's.
    #[allow(clippy::result_large_err)]
    let check = |request: &Request, response: Response| -> Result<Response, ErrorResponse> {
        let authorised = request
            .headers()
            .get("authorization")
            .is_some_and(|value| value.as_bytes() == format!("Bearer {TOKEN}").as_bytes());
        let status = match plan {
            Plan::Refuse(status) => Some(status),
            _ if !authorised => Some(401),
            _ => None,
        };
        match status {
            None => Ok(response),
            Some(status) => {
                let mut refused = ErrorResponse::new(None);
                *refused.status_mut() = status.try_into().unwrap();
                Err(refused)
            }
        }
    };
    log.lock().unwrap().push(Entry::Socket(number));
    let Ok(mut socket) = tokio_tungstenite::accept_hdr_async(stream, check).await else {
        return;
    };
    let record = |entry: Entry| log.lock().unwrap().push(entry);
    let ack_delay = script.lock().unwrap().ack_delay;
    let mut seq = 0u64;
    let mut next = || {
        seq += 1;
        seq
    };
    let mut ack_at: Option<Instant> = None;
    let mut active = false;
    let mut frames = 0usize;
    let knocks = script.lock().unwrap().knocks.clone();
    let mut poll = tokio::time::interval(Duration::from_millis(5));
    loop {
        let message = tokio::select! {
            message = socket.next() => message,
            _ = poll.tick(), if active => {
                let knock = knocks.lock().unwrap().pop_front();
                if let Some(count) = knock {
                    let payload = json!({ "count": count });
                    let _ = socket.send(event(next(), "join.requested", payload)).await;
                }
                continue;
            }
            () = tokio::time::sleep_until(ack_at.unwrap_or_else(Instant::now)),
                if ack_at.is_some() =>
            {
                ack_at = None;
                if let Some(before) = &script.lock().unwrap().before_active {
                    before();
                }
                active = true;
                record(Entry::Active(number));
                let _ = socket.send(state(next(), "active")).await;
                // The same seq twice: the client must apply it once.
                let repeated = line(next());
                let _ = socket.send(repeated.clone()).await;
                let _ = socket.send(repeated).await;
                let _ = socket.send(event(next(), "card.shown", card())).await;
                let speak = script.lock().unwrap().speak;
                if let Some(reason) = speak {
                    let payload = json!({ "text": "umbrella", "language": "en", "reason": reason });
                    let _ = socket.send(event(next(), "ignis.speaking", payload)).await;
                    for frame in down_frames(0, SPOKEN_PACKETS) {
                        let _ = socket.send(frame).await;
                    }
                }
                continue;
            }
        };
        match message {
            Some(Ok(Message::Text(text))) => {
                let value: Value = serde_json::from_str(&text).unwrap();
                // Every text the client sends is a message of the contract.
                serde_json::from_value::<ClientMessage>(value.clone()).unwrap();
                record(Entry::Text(number, value.clone()));
                match value["type"].as_str() {
                    Some("session.start") => {
                        let room = script.lock().unwrap().room;
                        let served = !room
                            || (value["mode"] == "meeting" && value["sources"] == json!(["room"]));
                        if !served {
                            let error = json!({ "code": "invalid_message", "message": "no" });
                            let _ = socket.send(event(next(), "error", error)).await;
                        } else if let Plan::FailStart(code) = plan {
                            let error = json!({ "code": code, "message": "no" });
                            let _ = socket.send(event(next(), "error", error)).await;
                        } else {
                            ack_at = Some(Instant::now() + ack_delay);
                        }
                    }
                    Some("interrupt") => {
                        for frame in down_frames(SPOKEN_PACKETS, 5) {
                            let _ = socket.send(frame).await;
                        }
                        let reason = script.lock().unwrap().speak.unwrap_or("practice");
                        let payload = json!({ "reason": reason, "interrupted": true });
                        let ended = event(next(), "ignis.speaking.ended", payload);
                        let _ = socket.send(ended).await;
                    }
                    Some("session.stop") => {
                        active = false;
                        let _ = socket.send(state(next(), "stopped")).await;
                    }
                    _ => {}
                }
            }
            Some(Ok(Message::Binary(bytes))) => {
                let frame = decode_frame(&bytes).expect("a frame of the contract");
                record(Entry::Audio {
                    socket: number,
                    source: frame.source,
                    sequence: frame.sequence,
                    bytes: bytes.len(),
                });
                if !active {
                    let error = json!({ "code": "not_active", "message": "no" });
                    let _ = socket.send(event(next(), "error", error)).await;
                    continue;
                }
                frames += 1;
                match plan {
                    // Dropping the socket cuts the TCP connection.
                    Plan::Cut(after) if frames == after => return,
                    Plan::Close(after, code) if frames == after => {
                        let reason = if code == 1000 { "expired" } else { "replaced" };
                        let _ = socket
                            .close(Some(CloseFrame {
                                code: CloseCode::from(code),
                                reason: reason.into(),
                            }))
                            .await;
                        return;
                    }
                    Plan::Stopped(after) if frames == after => {
                        active = false;
                        let _ = socket.send(state(next(), "stopped")).await;
                    }
                    _ => {}
                }
            }
            Some(Ok(_)) => {}
            Some(Err(_)) | None => {
                record(Entry::Closed(number));
                return;
            }
        }
    }
}
