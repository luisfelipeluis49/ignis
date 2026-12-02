//! The logic of the macOS system-audio tap (`macos_tap`) that needs no macOS: the order in
//! which Core Audio objects are made and destroyed, the gate between the audio callback and the
//! sink, the conversion to mono, and the suspicion of a refused permission. Built on every system
//! so that it is tested on Linux. Nothing here writes audio anywhere but into the sink.

mod chain;
mod format;
mod gate;

#[cfg_attr(not(target_os = "macos"), allow(unused_imports))]
pub(crate) use chain::{chosen_device, Chain, OwnExclusion, TapOps};
#[cfg_attr(not(target_os = "macos"), allow(unused_imports))]
pub(crate) use format::{
    Buffer, Description, Format, FLAG_BIG_ENDIAN, FLAG_FLOAT, FLAG_FRACTION_MASK,
    FLAG_NON_INTERLEAVED, FLAG_SIGNED_INTEGER, FORMAT_LINEAR_PCM,
};
#[cfg_attr(not(target_os = "macos"), allow(unused_imports))]
pub(crate) use gate::{Gate, SilenceWatch};

#[cfg(test)]
mod tests;
