use ignis_capture::{check_server_url, domain_of, FetchError, Lookup, StopReason, Verb};
use ignis_contracts::{
    AuthToken, Digest, ErrorBody, MagicLinkExchangeRequest, MagicLinkRequest, Me, MeUpdateRequest,
    NextMeeting, Report, ReportsPage, SharedTranscriptConsent, WordsPage,
};
use serde::de::DeserializeOwned;

use super::types::{fetch_error, is_emailed_code, json, parse, Linked};
use super::Controller;
use crate::ui::{
    error, ReportRequest, ReportsRequest, SignInLinkRequest, SignInRequest, WordsRequest,
};
use crate::vault::Credentials;

impl Controller {
    pub fn sign_in(&self, request: SignInRequest) -> Result<(), ErrorBody> {
        let typed = request.server_url.trim();
        let server_url = if typed.is_empty() {
            self.server_for_code(request.email.as_deref().unwrap_or_default().trim())?
        } else {
            typed.to_owned()
        };
        let mut credentials = Credentials {
            server_url,
            token: request.token.trim().to_owned(),
        };
        // The capture library's rule, so that a bad address is refused before the token is kept.
        if check_server_url(&credentials.server_url).is_err() {
            return Err(error("server_unreachable"));
        }
        if credentials.token.is_empty() {
            return Err(error("unauthorized"));
        }
        // The code of the sign-in email is not a session token: it is exchanged for one (D-044).
        if is_emailed_code(&credentials.token) {
            let body = json(&MagicLinkExchangeRequest {
                token: credentials.token.clone(),
            })?;
            let reply = self
                .engine
                .send(
                    &credentials.server_url,
                    None,
                    Verb::Post,
                    &["auth", "magic-link", "exchange"],
                    body,
                )
                .map_err(fetch_error)?;
            let session: AuthToken = parse(&reply)?;
            credentials.token = session.token;
        }
        // A session of an earlier sign-in does not outlive it.
        self.stop(StopReason::User);
        self.vault
            .save(&credentials)
            .map_err(|_| error("internal"))?;
        let mut state = self.lock();
        state.credentials = Some(Some(credentials));
        state.linked = None;
        Ok(())
    }

    /// Asks for a sign-in email (D-036). The reply says nothing about the address.
    pub fn request_sign_in_link(&self, request: SignInLinkRequest) -> Result<(), ErrorBody> {
        let email = request.email.trim().to_owned();
        let typed = request.server_url.trim();
        let server_url = if typed.is_empty() {
            self.server_for_link(&email)?
        } else {
            typed.to_owned()
        };
        if check_server_url(&server_url).is_err() {
            return Err(error("server_unreachable"));
        }
        let body = json(&MagicLinkRequest {
            email: email.clone(),
        })?;
        let path = ["auth", "magic-link"];
        self.engine
            .send(&server_url, None, Verb::Post, &path, body)
            .map_err(fetch_error)?;
        self.lock().linked = Some(Linked { email, server_url });
        Ok(())
    }

    fn builtin(&self) -> Result<String, ErrorBody> {
        let builtin = self.servers.builtin.clone();
        builtin.ok_or_else(|| error("server_needed"))
    }

    fn look_up(&self, email: &str) -> Option<Lookup> {
        let directory = self.servers.directory.as_ref()?;
        Some(self.engine.look_up(directory, domain_of(email)?))
    }

    /// Where to ask for a sign-in email: the directory's answer, else the built-in server.
    fn server_for_link(&self, email: &str) -> Result<String, ErrorBody> {
        let builtin = self.builtin()?;
        Ok(match self.look_up(email) {
            Some(Lookup::Found(url)) => url,
            _ => builtin,
        })
    }

    /// Where a pasted code goes when no address is typed. A code must not reach a server other
    /// than the one that made it, so nothing is guessed when the directory cannot be asked.
    fn server_for_code(&self, email: &str) -> Result<String, ErrorBody> {
        if let Some(linked) = &self.lock().linked {
            if email.is_empty() || email.eq_ignore_ascii_case(&linked.email) {
                return Ok(linked.server_url.clone());
            }
        }
        let builtin = self.builtin()?;
        if self.servers.directory.is_none() {
            return Ok(builtin);
        }
        match self.look_up(email) {
            Some(Lookup::Found(url)) => Ok(url),
            Some(Lookup::Unlisted) => Ok(builtin),
            Some(Lookup::Unavailable) => Err(error("server_unreachable")),
            None => Err(error("server_needed")),
        }
    }

    /// The person's own profile (D-036). Held nowhere here.
    pub fn me(&self) -> Result<Me, ErrorBody> {
        self.read(&["me"], &[])
    }

    /// Whether the person shares their words as text (D-069), for the chat notice (D-087).
    pub fn shared_transcript_consent(&self) -> Result<SharedTranscriptConsent, ErrorBody> {
        self.read(&["me", "consents", "shared_transcript"], &[])
    }

    pub fn update_me(&self, request: MeUpdateRequest) -> Result<Me, ErrorBody> {
        let body = json(&request)?;
        let Some(asked) = self.signed_in_as() else {
            return Err(error("unauthorized"));
        };
        let reply = self.engine.send(
            &asked.server_url,
            Some(&asked.token),
            Verb::Patch,
            &["me"],
            body,
        );
        self.answered(&asked, reply)
    }

    /// Stops capture, forgets the local token, then revokes it on the server best-effort.
    pub fn sign_out(&self) -> Result<(), ErrorBody> {
        // Out of reach first, so that no start can slip in while the session stops.
        let before = self.lock().credentials.replace(None);
        self.lock().linked = None;
        self.stop(StopReason::User);
        if self.vault.delete().is_err() {
            self.lock().credentials = before;
            return Err(error("internal"));
        }
        if let Some(Some(creds)) = before {
            let _ = self.engine.send(
                &creds.server_url,
                Some(&creds.token),
                Verb::Post,
                &["auth", "sign-out"],
                Vec::new(),
            );
        }
        Ok(())
    }

    /// The person's own words, newest first (13.5, D-012). Held nowhere here.
    pub fn words(&self, request: WordsRequest) -> Result<WordsPage, ErrorBody> {
        let state = request
            .state
            .and_then(|state| serde_json::to_value(state).ok());
        let mut query = Vec::new();
        if let Some(state) = state.as_ref().and_then(|value| value.as_str()) {
            query.push(("state", state));
        }
        if let Some(cursor) = &request.cursor {
            query.push(("cursor", cursor.as_str()));
        }
        self.read(&["me", "words"], &query)
    }

    pub fn reports(&self, request: ReportsRequest) -> Result<ReportsPage, ErrorBody> {
        let query: Vec<_> = request
            .cursor
            .iter()
            .map(|cursor| ("cursor", cursor.as_str()))
            .collect();
        self.read(&["me", "reports"], &query)
    }

    pub fn report(&self, request: ReportRequest) -> Result<Report, ErrorBody> {
        let id = request.report_id.as_str();
        // An id is one path segment; `.` and `..` would name another path.
        let plain = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
        if id.is_empty() || !id.chars().all(plain) {
            return Err(error("not_found"));
        }
        self.read(&["me", "reports", id], &[])
    }

    /// When the person's next meeting starts (D-136): a time only.
    pub fn next_meeting(&self) -> Result<NextMeeting, ErrorBody> {
        self.read(&["me", "next-meeting"], &[])
    }

    /// This week's digest.
    pub fn digest(&self) -> Result<Digest, ErrorBody> {
        self.read(&["me", "digest"], &[])
    }

    fn signed_in_as(&self) -> Option<Credentials> {
        self.with_credentials().credentials.clone().flatten()
    }

    /// A read with the token, which stays on this side. A reply that arrives after a sign-out, or
    /// after another sign-in, is not handed on.
    fn read<T: DeserializeOwned>(
        &self,
        segments: &[&str],
        query: &[(&str, &str)],
    ) -> Result<T, ErrorBody> {
        let Some(asked) = self.signed_in_as() else {
            return Err(error("unauthorized"));
        };
        let reply = self
            .engine
            .fetch(&asked.server_url, &asked.token, segments, query);
        self.answered(&asked, reply)
    }

    /// What came back for the sign-in that asked, if it is still the one.
    fn answered<T: DeserializeOwned>(
        &self,
        asked: &Credentials,
        reply: Result<Vec<u8>, FetchError>,
    ) -> Result<T, ErrorBody> {
        if self
            .signed_in_as()
            .is_none_or(|now| now.token != asked.token)
        {
            return Err(error("unauthorized"));
        }
        parse(&reply.map_err(fetch_error)?)
    }
}
