//! The parts of the capture library that touch the operating system: audio sources (10.4) and the
//! detection of a call app using the microphone (F1). No network, no files, no webview.
//!
//! Compile status: the Linux code is built and tested; the Windows and macOS code is only
//! type-checked from Linux (`cargo check` for their targets) and has never been linked or run.

mod calls;
mod device;
mod fake;
mod output;
mod source;
// Used by macOS only; built everywhere so that Linux tests it.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
mod tap;

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
mod macos_tap;
#[cfg(windows)]
mod windows_calls;

pub use calls::*;
pub use device::*;
pub use fake::*;
#[cfg(target_os = "macos")]
pub use macos_tap::SystemSource;
pub use output::*;
pub use source::*;

/// The contract's `mic` / `system` (13.1). Named apart from the [`AudioSource`] trait of 10.4.
pub use ignis_contracts::AudioSource as SourceKind;

/// The call detector of this operating system, or `None` where there is none (Linux).
pub fn default_call_detector() -> Option<Box<dyn CallDetector>> {
    #[cfg(windows)]
    {
        Some(Box::new(windows_calls::WindowsCallDetector::new()))
    }
    #[cfg(target_os = "macos")]
    {
        Some(Box::new(macos::MacCallDetector::new()))
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        None
    }
}
