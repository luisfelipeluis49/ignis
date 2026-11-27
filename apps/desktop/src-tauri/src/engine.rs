//! The capture library behind a trait, so that the controller is tested without devices or a
//! server.

use std::sync::mpsc::Receiver;
use std::sync::Arc;

use ignis_capture::contracts::FeedbackVerdict;
use ignis_capture::platform::{default_output_device_id, AudioSource, SourceKind};
use ignis_capture::{
    desktop_sources, Directory, Event, FetchError, Lookup, SessionConfig, SessionHandle,
    StartError, StopReason, Stopper, Token, Verb,
};

/// A started session.
pub trait Running: Send + Sync {
    /// Releases the devices, tells the server and returns once nothing more will be sent.
    fn stop(&self, reason: StopReason);

    /// Sends the person's verdict on a card. False when it cannot be sent any more.
    fn feedback(&self, intervention_id: String, verdict: FeedbackVerdict) -> bool;
}

pub type Started = (Arc<dyn Running>, Receiver<Event>);

/// One start. `cancel` works at any time, also while `start` is pending.
pub trait Attempt: Send + Sync {
    /// Blocks until the session is active or has failed. Opens devices.
    fn start(
        &self,
        config: SessionConfig,
        sources: &[SourceKind],
        output_device: Option<String>,
    ) -> Result<Started, StartError>;

    /// Releases the devices at once. Does not wait.
    fn cancel(&self, reason: StopReason);
}

pub trait Engine: Send + Sync {
    fn attempt(&self) -> Arc<dyn Attempt>;
    fn default_output_device(&self) -> Option<String>;

    /// Asks the region directory for a domain (D-095). Blocks. No token.
    fn look_up(&self, directory: &Directory, domain: &str) -> Lookup;

    /// One read of the person's own data (13.5). Blocks.
    fn fetch(
        &self,
        server_url: &str,
        token: &str,
        segments: &[&str],
        query: &[(&str, &str)],
    ) -> Result<Vec<u8>, FetchError>;

    /// One request with a JSON body. Blocks. No token: a sign-in request.
    fn send(
        &self,
        server_url: &str,
        token: Option<&str>,
        verb: Verb,
        segments: &[&str],
        json: Vec<u8>,
    ) -> Result<Vec<u8>, FetchError>;
}

/// The real devices of this machine.
pub struct Desktop;

impl Engine for Desktop {
    fn attempt(&self) -> Arc<dyn Attempt> {
        Arc::new(Stopper::new())
    }

    fn default_output_device(&self) -> Option<String> {
        default_output_device_id()
    }

    fn look_up(&self, directory: &Directory, domain: &str) -> Lookup {
        directory.look_up(domain)
    }

    fn fetch(
        &self,
        server_url: &str,
        token: &str,
        segments: &[&str],
        query: &[(&str, &str)],
    ) -> Result<Vec<u8>, FetchError> {
        ignis_capture::fetch(server_url, Token::new(token), segments, query)
    }

    fn send(
        &self,
        server_url: &str,
        token: Option<&str>,
        verb: Verb,
        segments: &[&str],
        json: Vec<u8>,
    ) -> Result<Vec<u8>, FetchError> {
        ignis_capture::send(server_url, token.map(Token::new), verb, segments, json)
    }
}

impl Attempt for Stopper {
    fn start(
        &self,
        config: SessionConfig,
        sources: &[SourceKind],
        output_device: Option<String>,
    ) -> Result<Started, StartError> {
        let devices: Vec<Box<dyn AudioSource>> = desktop_sources(output_device)
            .into_iter()
            .filter(|device| sources.contains(&device.kind()))
            .collect();
        let (handle, events) = ignis_capture::start(config, devices, self)?;
        Ok((Arc::new(handle), events))
    }

    fn cancel(&self, reason: StopReason) {
        self.stop(reason);
    }
}

impl Running for SessionHandle {
    fn stop(&self, reason: StopReason) {
        SessionHandle::stop(self, reason);
    }

    fn feedback(&self, intervention_id: String, verdict: FeedbackVerdict) -> bool {
        SessionHandle::feedback(self, intervention_id, verdict)
    }
}
