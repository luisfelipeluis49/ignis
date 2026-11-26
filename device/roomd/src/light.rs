//! What the ring shows (8.3): green while listening, amber while muted or paused, a faint light
//! while only listening here for the wake phrase (D-062), off when not listening at all.
//! While phones wait to be let in (D-067) it pulses between white and green: still listening.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use crate::ports::{Rgb, Ring};

pub const GREEN: Rgb = [0, 255, 0];
pub const AMBER: Rgb = [255, 140, 0];
/// Faint, and no shade of green: nothing leaves the device. Provisional until seen on hardware.
pub const WAITING: Rgb = [12, 12, 24];
pub const OFF: Rgb = [0, 0, 0];
/// The other half of the pulse, with green. Provisional until seen on hardware.
pub const KNOCK: Rgb = [255, 255, 255];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Light {
    Off,
    /// The array is open for the wake phrase, on the device only.
    Waiting,
    Listening,
    /// Listening, in the white half of the pulse: phones wait for the button.
    Knock,
    /// A session that cannot send for now.
    Paused,
}

struct State {
    ring: Box<dyn Ring>,
    muted: bool,
    session: Light,
    /// What the ring last took.
    shown: Option<Rgb>,
}

impl State {
    fn render(&mut self) -> Result<(), String> {
        let colour = match (self.muted, self.session) {
            (true, _) | (false, Light::Paused) => AMBER,
            (false, Light::Listening) => GREEN,
            (false, Light::Knock) => KNOCK,
            (false, Light::Waiting) => WAITING,
            (false, Light::Off) => OFF,
        };
        if self.shown == Some(colour) {
            return Ok(());
        }
        self.shown = None;
        let colours = vec![colour; self.ring.leds()];
        self.ring.show(&colours)?;
        self.shown = Some(colour);
        Ok(())
    }
}

/// Shared by the main loop and the audio source.
#[derive(Clone)]
pub struct Indicator(Arc<Mutex<State>>);

impl Indicator {
    pub fn new(ring: Box<dyn Ring>) -> Self {
        Self(Arc::new(Mutex::new(State {
            ring,
            muted: false,
            session: Light::Off,
            shown: None,
        })))
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn session(&self, light: Light) -> Result<(), String> {
        let mut state = self.lock();
        state.session = light;
        state.render()
    }

    /// Also tries again a ring that failed before.
    pub fn muted(&self, muted: bool) -> Result<(), String> {
        let mut state = self.lock();
        state.muted = muted;
        state.render()
    }
}
