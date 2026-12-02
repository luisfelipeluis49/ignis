//! What the shell does, without Tauri: the guarantees of `IgnisBridge` (packages/ui/src/bridge.ts)
//! over the capture library. Every method that starts or stops blocks: call them off the UI thread.
//!
//! Events are handed to the [`Sink`] while the state is locked, so their order is the order of the
//! changes. A sink must therefore only queue them.

mod account;
mod events;
mod session;
mod types;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};

use crate::engine::Engine;
use crate::settings::Settings;
use crate::ui::{error, DetectedCall, EarRequest, ShellStatus, UiEvent};
use crate::vault::Vault;

use self::types::State;
pub use self::types::{Servers, Sink};
use ignis_capture::platform::CallApp;
use ignis_contracts::ErrorBody;

pub struct Controller {
    state: Mutex<State>,
    /// Signalled when a session has ended.
    ended: Condvar,
    engine: Box<dyn Engine>,
    vault: Box<dyn Vault>,
    sink: Box<dyn Sink>,
    version: String,
    settings: Box<dyn Settings>,
    servers: Servers,
    /// "Say asked words in my ear", shared with the running session.
    ear: Arc<AtomicBool>,
}

fn detected(app: &CallApp) -> DetectedCall {
    DetectedCall {
        app: Some(app.kind.name().to_owned()),
    }
}

impl Controller {
    pub fn new(
        engine: Box<dyn Engine>,
        vault: Box<dyn Vault>,
        sink: Box<dyn Sink>,
        version: impl Into<String>,
        settings: Box<dyn Settings>,
        servers: Servers,
    ) -> Arc<Self> {
        let ear = Arc::new(AtomicBool::new(settings.say_asked_words()));
        Arc::new(Self {
            servers,
            settings,
            ear,
            state: Mutex::new(State::default()),
            ended: Condvar::new(),
            engine,
            vault,
            sink,
            version: version.into(),
        })
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The state, with the keychain read once. A keychain that cannot be read counts as signed
    /// out and is tried again next time.
    fn with_credentials(&self) -> MutexGuard<'_, State> {
        if self.lock().credentials.is_none() {
            // Outside the lock: the system may ask the person to unlock the keychain.
            if let Ok(loaded) = self.vault.load() {
                self.lock().credentials.get_or_insert(loaded);
            }
        }
        self.lock()
    }

    fn emit_capture(&self, state: &State) {
        self.sink.emit(UiEvent::Capture(state.capture.clone()));
    }

    pub fn status(&self) -> ShellStatus {
        let state = self.with_credentials();
        let credentials = state.credentials.as_ref().and_then(Option::as_ref);
        ShellStatus {
            signed_in: credentials.is_some(),
            server_url: credentials.map(|c| c.server_url.clone()),
            capture: state.capture.clone(),
            call: state.call.as_ref().map(detected),
            say_asked_words: self.ear.load(Ordering::SeqCst),
            screen_sharing: state.screen_sharing,
            finds_server: self.servers.builtin.is_some(),
        }
    }

    /// The person's switch. It holds from now, also in a running meeting.
    pub fn set_say_asked_words(&self, request: EarRequest) -> Result<(), ErrorBody> {
        // Off takes effect whether or not it can be kept.
        if !request.on {
            self.ear.store(false, Ordering::SeqCst);
        }
        self.settings
            .set_say_asked_words(request.on)
            .map_err(|_| error("internal"))?;
        self.ear.store(request.on, Ordering::SeqCst);
        Ok(())
    }

    /// The person's "I'm sharing my screen" switch (D-135), from the panel or the tray.
    pub fn set_screen_sharing(&self, on: bool) {
        let mut state = self.lock();
        self.switch_screen_sharing(&mut state, on);
    }

    pub fn screen_sharing(&self) -> bool {
        self.lock().screen_sharing
    }

    fn switch_screen_sharing(&self, state: &mut State, on: bool) {
        if state.screen_sharing != on {
            state.screen_sharing = on;
            self.sink.emit(UiEvent::ScreenSharing(on));
        }
    }

    /// Whether the phase is anything but idle: the "Ignis on" indicator must show.
    pub fn is_on(&self) -> bool {
        self.lock().session.is_some()
    }
}

#[cfg(test)]
mod tests;
