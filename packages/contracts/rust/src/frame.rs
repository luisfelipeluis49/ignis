//! Binary audio frames (13.1): `[1 byte source][4 bytes sequence][Opus packet]`.
//!
//! Provisional, because 13.1 does not say: the sequence is unsigned big-endian, and audio down
//! (source `0x10`) uses the same header. The TypeScript codec (`../src/index.js`) does the same;
//! `../vectors/frames.json` holds both to it.

use std::fmt;

pub const FRAME_HEADER_BYTES: usize = 5;
pub const FRAME_DURATION_MS: u32 = 20;
pub const FRAME_SAMPLE_RATE_HZ: u32 = 16_000;
pub const FRAME_CHANNELS: u16 = 1;

/// The source byte.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[repr(u8)]
pub enum FrameSource {
    Mic = 0x01,
    System = 0x02,
    Room = 0x03,
    /// Audio from the server to the client.
    Down = 0x10,
}

impl TryFrom<u8> for FrameSource {
    type Error = FrameError;

    fn try_from(byte: u8) -> Result<Self, FrameError> {
        match byte {
            0x01 => Ok(Self::Mic),
            0x02 => Ok(Self::System),
            0x03 => Ok(Self::Room),
            0x10 => Ok(Self::Down),
            other => Err(FrameError::UnknownSource(other)),
        }
    }
}

/// A decoded frame. `packet` borrows from the input.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Frame<'a> {
    pub source: FrameSource,
    pub sequence: u32,
    pub packet: &'a [u8],
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FrameError {
    /// No room for the header and at least one byte of Opus.
    TooShort,
    UnknownSource(u8),
}

impl fmt::Display for FrameError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::TooShort => f.write_str("frame too short"),
            Self::UnknownSource(byte) => write!(f, "unknown frame source 0x{byte:02x}"),
        }
    }
}

impl std::error::Error for FrameError {}

/// Builds one frame. An empty packet is refused.
pub fn encode_frame(
    source: FrameSource,
    sequence: u32,
    packet: &[u8],
) -> Result<Vec<u8>, FrameError> {
    if packet.is_empty() {
        return Err(FrameError::TooShort);
    }
    let mut frame = Vec::with_capacity(FRAME_HEADER_BYTES + packet.len());
    frame.push(source as u8);
    frame.extend_from_slice(&sequence.to_be_bytes());
    frame.extend_from_slice(packet);
    Ok(frame)
}

/// Reads one frame. Length is checked before the source byte.
pub fn decode_frame(bytes: &[u8]) -> Result<Frame<'_>, FrameError> {
    match bytes {
        [source, a, b, c, d, packet @ ..] if !packet.is_empty() => Ok(Frame {
            source: FrameSource::try_from(*source)?,
            sequence: u32::from_be_bytes([*a, *b, *c, *d]),
            packet,
        }),
        _ => Err(FrameError::TooShort),
    }
}
