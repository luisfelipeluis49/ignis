//! The hardware, as the service sees it (10.6, D-050, D-051). A real adapter for each is still to
//! be written and tried on hardware; [`crate::fake`] stands in.

use ignis_capture::platform::{AudioOutput, AudioSource};

pub type Rgb = [u8; 3];

/// The microphone array (XVF3800).
pub trait MicArray: Send {
    /// The processed (beam) channel as a source of kind `room`. Not yet opened.
    fn source(&mut self) -> Box<dyn AudioSource>;
    /// Playback through the array's own input, which is its echo reference (D-051).
    fn speaker(&mut self) -> Box<dyn AudioOutput>;
    /// The beam's direction of arrival in degrees, 0 to 360, when it hears a voice.
    fn direction(&mut self) -> Option<f64>;
}

/// The status ring, driven by the Pi, not the array (D-050). Its LED count is configuration.
pub trait Ring: Send {
    fn leds(&self) -> usize;
    /// One colour per LED.
    fn show(&mut self, colours: &[Rgb]) -> Result<(), String>;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ButtonEvent {
    Down,
    Up,
}

pub trait Button: Send {
    /// The oldest press or release not yet read.
    fn event(&mut self) -> Option<ButtonEvent>;
}

/// The sense line of the switch that cuts the array's power (D-050).
pub trait MuteSense: Send {
    /// An error counts as muted.
    fn muted(&mut self) -> Result<bool, String>;
}

/// A wake phrase detector that runs on the device. No real model exists yet (D-061): without one
/// the array stays closed until the button is pressed.
pub trait Wake: Send {
    /// 16 kHz mono, kept nowhere. True when the phrase was just said.
    fn heard(&mut self, samples: &[f32]) -> bool;
}

pub struct Hardware {
    pub array: Box<dyn MicArray>,
    pub ring: Box<dyn Ring>,
    pub button: Box<dyn Button>,
    pub mute: Box<dyn MuteSense>,
    pub wake: Option<Box<dyn Wake>>,
}
