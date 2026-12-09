use std::time::Duration;

use ignis_contracts::{MeetingSessionCreated, Profile, SessionCreated, SessionMode};

use crate::config::{Timing, Token};

const PRACTICE_PATH: &str = "/v1/practice/stream";
/// A reply to a read of the person's own data is text; more than this is not one.
const MAX_REPLY: usize = 4 * 1024 * 1024;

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

    pub(super) fn status(status: u16) -> Self {
        match status {
            401 => Self::Unauthorized,
            403 | 404 => Self::SessionLost,
            409 => Self::Stopped,
            429 => Self::TooManySessions,
            other => Self::Retry(format!("http_{other}")),
        }
    }
}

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

pub(super) fn is_practice_path(stream: &str) -> bool {
    reqwest::Url::parse(stream).is_ok_and(|url| url.path().ends_with(PRACTICE_PATH))
}

pub(crate) struct Api {
    http: reqwest::Client,
    base: String,
    pub(super) token: Token,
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
pub(super) fn check_stream_url(base: &str, stream: &str) -> Result<String, Failure> {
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
}
