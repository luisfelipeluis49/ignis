//! The bridge's guarantees against fakes: no devices, server or keychain. The capture library's
//! own tests prove that no audio leaves outside a session.

mod account;
mod capture;
mod directory;
mod fakes;
mod modes;

use std::sync::Arc;

use ignis_capture::platform::{CallApp, CallAppKind};
use ignis_capture::Event;
use ignis_contracts::{AudioSource, ErrorBody};
use serde_json::Value;

use self::fakes::{FakeEngine, Log, LogSink, MemoryEar, MemoryVault, Plan, Script, TOKEN};
use super::{Controller, Servers};
use crate::ui::{CapturePhase, SignInRequest, StartRequest};

const ACTIVE_BOTH: &str = "capture active [mic,system] []";
const STARTING_BOTH: &str = "capture starting [mic,system] []";
const STOPPING_BOTH: &str = "capture stopping [mic,system] []";
const IDLE: &str = "capture idle [] []";

struct Rig {
    ear: MemoryEar,
    controller: Arc<Controller>,
    log: Log,
    script: Arc<Script>,
    vault: MemoryVault,
}

impl Rig {
    fn signed_out() -> Self {
        Self::built_with(Servers::default())
    }

    fn built_with(servers: Servers) -> Self {
        let log = Log::default();
        let script = Arc::new(Script::default());
        let vault = MemoryVault {
            log: log.clone(),
            ..MemoryVault::default()
        };
        let ear = MemoryEar::default();
        let controller = Controller::new(
            Box::new(FakeEngine {
                log: log.clone(),
                script: script.clone(),
            }),
            Box::new(vault.clone()),
            Box::new(LogSink(log.clone())),
            "0.1.0",
            Box::new(ear.clone()),
            servers,
        );
        Self {
            ear,
            controller,
            log,
            script,
            vault,
        }
    }

    fn new() -> Self {
        let rig = Self::signed_out();
        rig.controller
            .sign_in(sign_in_request("https://api.example.test"))
            .unwrap();
        rig
    }

    fn plan(&self, plan: Plan) {
        *self.script.plan.lock().unwrap() = Some(plan);
    }

    fn start(&self, sources: &[AudioSource]) -> Result<(), String> {
        self.controller
            .start(StartRequest {
                sources: sources.to_vec(),
            })
            .map_err(|failure| failure.code)
    }

    fn start_both(&self) {
        self.start(&[AudioSource::Mic, AudioSource::System])
            .unwrap();
    }

    fn say(&self, event: Event) {
        let events = self.script.events.lock().unwrap();
        events.as_ref().unwrap().send(event).unwrap();
    }

    fn phase(&self) -> CapturePhase {
        self.controller.status().capture.phase
    }
}

fn sign_in_request(url: &str) -> SignInRequest {
    SignInRequest {
        server_url: url.into(),
        token: format!(" {TOKEN}\n"),
        email: None,
    }
}

fn zoom(output: Option<&str>) -> CallApp {
    CallApp {
        kind: CallAppKind::Zoom,
        process_id: 1,
        output_device: output.map(str::to_owned),
    }
}

fn server_event(value: Value) -> Event {
    Event::Server(Box::new(serde_json::from_value(value).unwrap()))
}

fn example(json: &str) -> Event {
    server_event(serde_json::from_str(json).unwrap())
}

fn reply(rig: &Rig, body: &str) {
    let mut replies = rig.script.replies.lock().unwrap();
    replies.push(Ok(body.as_bytes().to_vec()));
}

fn code<T>(result: Result<T, ErrorBody>) -> String {
    result.err().expect("a failure").code
}
