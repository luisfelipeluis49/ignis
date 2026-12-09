use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use ignis_capture::contracts::FeedbackVerdict;
use ignis_capture::platform::SourceKind;
use ignis_capture::{
    Directory, Event, FetchError, Lookup, SessionConfig, StartError, StopReason, Verb, Warning,
};
use ignis_contracts::SessionMode;

use super::super::{Controller, Sink};
use crate::engine::{Attempt, Engine, Running, Started};
use crate::settings::Settings;
use crate::ui::UiEvent;
use crate::vault::{Credentials, Vault, VaultError};

pub(super) const TOKEN: &str = "secret-token";

/// What happened, in order, across the fakes.
#[derive(Clone, Default)]
pub(super) struct Log(Arc<Mutex<Vec<String>>>);

impl Log {
    pub(super) fn push(&self, entry: impl Into<String>) {
        self.0.lock().unwrap().push(entry.into());
    }

    pub(super) fn all(&self) -> Vec<String> {
        self.0.lock().unwrap().clone()
    }

    pub(super) fn wait_for(&self, entry: &str) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while !self.all().iter().any(|e| e == entry) {
            assert!(
                Instant::now() < deadline,
                "no {entry:?} in {:?}",
                self.all()
            );
            thread::sleep(Duration::from_millis(2));
        }
    }

    pub(super) fn position(&self, entry: &str) -> usize {
        let all = self.all();
        all.iter()
            .position(|e| e == entry)
            .unwrap_or_else(|| panic!("no {entry:?} in {all:?}"))
    }

    pub(super) fn clear(&self) {
        self.0.lock().unwrap().clear();
    }
}

fn words(values: &[impl serde::Serialize]) -> String {
    values
        .iter()
        .map(|v| {
            serde_json::to_value(v)
                .unwrap()
                .as_str()
                .unwrap()
                .to_owned()
        })
        .collect::<Vec<_>>()
        .join(",")
}

pub(super) struct LogSink(pub(super) Log);

impl Sink for LogSink {
    fn emit(&self, event: UiEvent) {
        self.0.push(match event {
            UiEvent::Capture(c) => format!(
                "capture{} {} [{}] [{}]",
                if c.practice { " practice" } else { "" },
                words(&[c.phase]),
                words(&c.sources),
                words(&c.warnings)
            ),
            UiEvent::Line(line) => format!("line {}", line.segment_id),
            UiEvent::Error(failure) => format!("error {}", failure.code),
            UiEvent::CallDetected(call) => format!("call detected {}", call.app.unwrap()),
            UiEvent::CallEnded => "call ended".into(),
            UiEvent::StoppedByPerson => "stopped by person".into(),
            UiEvent::Card(card) => format!("card {}", card.payload.intervention_id),
            UiEvent::CardCleared(cleared) => format!("card cleared {}", cleared.intervention_id),
            UiEvent::Suggestion(s) => format!("suggestion {}", s.payload.intervention_id),
            UiEvent::Speaking(speaking) => format!("speaking {speaking}"),
            UiEvent::ScreenSharing(on) => format!("screen sharing {on}"),
        });
    }
}

#[derive(Clone, Default)]
pub(super) struct MemoryVault {
    pub(super) log: Log,
    pub(super) stored: Arc<Mutex<Option<Credentials>>>,
    pub(super) broken: Arc<AtomicBool>,
}

impl MemoryVault {
    fn check(&self) -> Result<(), VaultError> {
        if self.broken.load(Ordering::SeqCst) {
            Err(VaultError)
        } else {
            Ok(())
        }
    }
}

impl Vault for MemoryVault {
    fn load(&self) -> Result<Option<Credentials>, VaultError> {
        self.check()?;
        Ok(self.stored.lock().unwrap().clone())
    }

    fn save(&self, credentials: &Credentials) -> Result<(), VaultError> {
        self.check()?;
        *self.stored.lock().unwrap() = Some(credentials.clone());
        Ok(())
    }

    fn delete(&self) -> Result<(), VaultError> {
        self.check()?;
        self.log.push("token deleted");
        *self.stored.lock().unwrap() = None;
        Ok(())
    }
}

pub(super) enum Plan {
    Succeed,
    /// Succeeds, having already said these.
    Warn(Vec<Warning>),
    Fail(StartError),
    /// Pending until cancelled.
    Hang,
    /// Pending until cancelled, and then succeeds anyway: the stop came too late for the library.
    HangThenSucceed,
}

#[derive(Default)]
pub(super) struct Script {
    /// The settings of the last start: what the capture library was given.
    pub(super) config: Mutex<Option<SessionConfig>>,
    /// What the next reads answer, in order.
    pub(super) replies: Mutex<Vec<Result<Vec<u8>, FetchError>>>,
    /// Signs out while a read is in flight.
    pub(super) sign_out_during_read: Mutex<Option<Arc<Controller>>>,
    /// Optional scripted reply for POST /auth/sign-out.
    pub(super) sign_out_reply: Mutex<Option<Result<Vec<u8>, FetchError>>>,
    /// What the directory answers next.
    pub(super) lookups: Mutex<Vec<Lookup>>,
    pub(super) plan: Mutex<Option<Plan>>,
    pub(super) events: Mutex<Option<Sender<Event>>>,
}

pub(super) struct FakeEngine {
    pub(super) log: Log,
    pub(super) script: Arc<Script>,
}

struct FakeAttempt {
    log: Log,
    script: Arc<Script>,
    cancelled: (Mutex<Sender<()>>, Mutex<Receiver<()>>),
}

struct FakeRunning(Log);

impl Running for FakeRunning {
    fn stop(&self, reason: StopReason) {
        thread::sleep(Duration::from_millis(20));
        self.0.push(format!("stopped {}", reason.as_str()));
    }

    fn feedback(&self, intervention_id: String, verdict: FeedbackVerdict) -> bool {
        let verdict = words(&[verdict]);
        self.0.push(format!("feedback {intervention_id} {verdict}"));
        true
    }
}

impl Engine for FakeEngine {
    fn attempt(&self) -> Arc<dyn Attempt> {
        let (cancel, cancelled) = channel();
        Arc::new(FakeAttempt {
            log: self.log.clone(),
            script: self.script.clone(),
            cancelled: (Mutex::new(cancel), Mutex::new(cancelled)),
        })
    }

    fn default_output_device(&self) -> Option<String> {
        Some("speakers".into())
    }

    fn look_up(&self, _: &Directory, domain: &str) -> Lookup {
        self.log.push(format!("look up {domain}"));
        self.script.lookups.lock().unwrap().remove(0)
    }

    fn fetch(
        &self,
        server_url: &str,
        token: &str,
        segments: &[&str],
        query: &[(&str, &str)],
    ) -> Result<Vec<u8>, FetchError> {
        assert_eq!((server_url, token), ("https://api.example.test", TOKEN));
        let query: Vec<_> = query.iter().map(|(k, v)| format!("{k}={v}")).collect();
        self.log
            .push(format!("get {} {}", segments.join("/"), query.join("&")));
        let signing_out = self.script.sign_out_during_read.lock().unwrap().take();
        if let Some(controller) = signing_out {
            controller.sign_out().unwrap();
        }
        self.script.replies.lock().unwrap().remove(0)
    }

    fn send(
        &self,
        server_url: &str,
        token: Option<&str>,
        verb: Verb,
        segments: &[&str],
        json: Vec<u8>,
    ) -> Result<Vec<u8>, FetchError> {
        self.log.push(format!(
            "{verb:?} {server_url} {} token={} {}",
            segments.join("/"),
            token.unwrap_or("none"),
            String::from_utf8(json).unwrap()
        ));
        if segments == ["auth", "sign-out"] {
            return self
                .script
                .sign_out_reply
                .lock()
                .unwrap()
                .take()
                .unwrap_or_else(|| Ok(Vec::new()));
        }
        self.script.replies.lock().unwrap().remove(0)
    }
}

impl Attempt for FakeAttempt {
    fn start(
        &self,
        config: SessionConfig,
        sources: &[SourceKind],
        output_device: Option<String>,
    ) -> Result<Started, StartError> {
        let practice = config.mode == SessionMode::Practice;
        *self.script.config.lock().unwrap() = Some(config);
        self.log.push(format!(
            "start{} [{}] on {}",
            if practice { " practice" } else { "" },
            words(sources),
            output_device.as_deref().unwrap_or("default")
        ));
        let plan = self.script.plan.lock().unwrap().take();
        let mut warnings = Vec::new();
        match plan.unwrap_or(Plan::Succeed) {
            Plan::Succeed => {}
            Plan::Warn(list) => warnings = list,
            Plan::Fail(failure) => return Err(failure),
            Plan::Hang => {
                self.cancelled.1.lock().unwrap().recv().unwrap();
                return Err(StartError::Cancelled);
            }
            Plan::HangThenSucceed => self.cancelled.1.lock().unwrap().recv().unwrap(),
        }
        let (send, events) = channel();
        for warning in warnings {
            send.send(Event::Warning(warning)).unwrap();
        }
        *self.script.events.lock().unwrap() = Some(send);
        Ok((Arc::new(FakeRunning(self.log.clone())), events))
    }

    fn cancel(&self, reason: StopReason) {
        self.log.push(format!("cancel {}", reason.as_str()));
        let _ = self.cancelled.0.lock().unwrap().send(());
    }
}

#[derive(Clone, Default)]
pub(super) struct MemoryEar(Arc<AtomicBool>);

impl Settings for MemoryEar {
    fn say_asked_words(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }

    fn set_say_asked_words(&self, on: bool) -> std::io::Result<()> {
        self.0.store(on, Ordering::SeqCst);
        Ok(())
    }
}
