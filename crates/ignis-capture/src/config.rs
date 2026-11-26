use std::fmt;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::Duration;

use ignis_contracts::{ClientInfo, MeetingHint, Profile, SessionMode};

/// A bearer token. Never printed, never written anywhere by this library.
#[derive(Clone)]
pub struct Token(String);

impl Token {
    pub fn new(token: impl Into<String>) -> Self {
        Self(token.into().trim().to_owned())
    }

    pub(crate) fn secret(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for Token {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Token(..)")
    }
}

#[derive(Clone, Debug)]
pub struct Timing {
    /// For each HTTP request and for the socket handshake.
    pub request: Duration,
    /// For `session.state` after `session.start`.
    pub start_ack: Duration,
    pub ping: Duration,
    /// A socket that has delivered nothing for this long is dead.
    pub silence: Duration,
    pub first_retry: Duration,
    pub max_retry: Duration,
    /// After this long without a socket the session ends. The server forgets it at 5 minutes.
    pub reconnect_window: Duration,
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            request: Duration::from_secs(10),
            start_ack: Duration::from_secs(10),
            ping: Duration::from_secs(20),
            silence: Duration::from_secs(50),
            first_retry: Duration::from_millis(500),
            max_retry: Duration::from_secs(8),
            reconnect_window: Duration::from_secs(4 * 60),
        }
    }
}

#[derive(Clone, Debug)]
pub struct SessionConfig {
    /// `https://host[:port]`; `http://` is accepted for this machine only. `/v1` is appended.
    pub server_url: String,
    pub token: Token,
    /// A meeting, or a practice (7.5): microphone only, and Ignis's voice is played.
    pub mode: SessionMode,
    /// A room device (F15): the token is the device's, the only source is `room`, and every line
    /// Ignis says is played, since the server applies the room's rules (6.2, 7.11).
    pub room: bool,
    /// "Say asked words in my ear" (D-032, D-033): off unless the person switched it on. Shared,
    /// so that the switch works during a meeting.
    pub ear: Arc<AtomicBool>,
    pub profile: Profile,
    pub meeting_hint: MeetingHint,
    pub client: ClientInfo,
    pub timing: Timing,
}

impl SessionConfig {
    /// A desktop meeting in the team profile, with no calendar event.
    pub fn new(server_url: impl Into<String>, token: Token, app_version: &str) -> Self {
        Self {
            server_url: server_url.into(),
            token,
            mode: SessionMode::Meeting,
            room: false,
            ear: Arc::default(),
            profile: Profile::Team,
            meeting_hint: MeetingHint {
                calendar_event_id: None,
                join_code: None,
            },
            client: ClientInfo {
                kind: "desktop".into(),
                os: std::env::consts::OS.into(),
                version: app_version.into(),
            },
            timing: Timing::default(),
        }
    }

    /// A room device's meeting. The profile is the room's: the server says it on creation.
    pub fn room(server_url: impl Into<String>, token: Token, version: &str) -> Self {
        let mut config = Self::new(server_url, token, version);
        config.room = true;
        config.client.kind = "room".into();
        config
    }
}
