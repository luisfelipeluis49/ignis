use crate::CaptureError;

/// `kAudioFormatLinearPCM` and the `kAudioFormatFlag*` bits (CoreAudioBaseTypes.h);
/// `macos_tap` asserts at compile time that the bindings agree.
pub(crate) const FORMAT_LINEAR_PCM: u32 = u32::from_be_bytes(*b"lpcm");
pub(crate) const FLAG_FLOAT: u32 = 1 << 0;
pub(crate) const FLAG_BIG_ENDIAN: u32 = 1 << 1;
pub(crate) const FLAG_SIGNED_INTEGER: u32 = 1 << 2;
pub(crate) const FLAG_NON_INTERLEAVED: u32 = 1 << 5;
/// `kLinearPCMFormatFlagsSampleFractionMask`: set for fixed-point integers.
pub(crate) const FLAG_FRACTION_MASK: u32 = 0x3f << 7;

/// The fields of an `AudioStreamBasicDescription` that decide how to read the samples.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Description {
    pub(crate) sample_rate: f64,
    pub(crate) format_id: u32,
    pub(crate) flags: u32,
    pub(crate) bytes_per_frame: u32,
    pub(crate) channels: u32,
    pub(crate) bits: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum SampleType {
    F32,
    I16,
    I32,
}

impl SampleType {
    fn bytes(self) -> usize {
        match self {
            Self::I16 => 2,
            Self::F32 | Self::I32 => 4,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Format {
    pub(crate) sample_rate: u32,
    pub(crate) sample: SampleType,
}

impl Format {
    /// Native-endian packed linear PCM only; anything else is refused rather than guessed.
    pub(crate) fn from_description(description: Description) -> Result<Self, CaptureError> {
        let Description {
            sample_rate,
            format_id,
            flags,
            bytes_per_frame,
            channels,
            bits,
        } = description;
        let unsupported = CaptureError::Unsupported("sample format of the system audio tap");
        if format_id != FORMAT_LINEAR_PCM
            || flags & FLAG_BIG_ENDIAN != 0
            || channels == 0
            || !(8_000.0..=768_000.0).contains(&sample_rate)
        {
            return Err(unsupported);
        }
        let float = flags & FLAG_FLOAT != 0;
        let signed = flags & FLAG_SIGNED_INTEGER != 0;
        let fixed_point = flags & FLAG_FRACTION_MASK != 0;
        let sample = match (float, signed && !fixed_point, bits) {
            (true, _, 32) => SampleType::F32,
            (false, true, 16) => SampleType::I16,
            (false, true, 32) => SampleType::I32,
            _ => return Err(unsupported),
        };
        let in_one_buffer = if flags & FLAG_NON_INTERLEAVED != 0 {
            1
        } else {
            channels
        };
        if u64::from(bytes_per_frame) != sample.bytes() as u64 * u64::from(in_one_buffer) {
            return Err(unsupported);
        }
        Ok(Self {
            sample_rate: sample_rate.round() as u32,
            sample,
        })
    }
}

/// One `AudioBuffer`: its interleaved channel count and its bytes.
#[derive(Clone, Copy)]
pub(crate) struct Buffer<'a> {
    pub(crate) channels: u32,
    pub(crate) bytes: &'a [u8],
}

/// Frames that every buffer with channels holds: a shorter buffer shortens the result.
pub(super) fn frames<'a>(sample: SampleType, buffers: impl Iterator<Item = Buffer<'a>>) -> usize {
    let width = sample.bytes();
    buffers
        .filter(|buffer| buffer.channels > 0)
        .map(|buffer| buffer.bytes.len() / (width * buffer.channels as usize))
        .min()
        .unwrap_or(0)
}

/// Fills `mono`, from frame `from` on, with the average of every channel of every buffer: one
/// interleaved buffer and one buffer per channel both work. The caller stays within [`frames`].
/// Never allocates or panics (it runs on the audio thread).
pub(super) fn mix<'a>(
    sample: SampleType,
    buffers: impl Iterator<Item = Buffer<'a>>,
    from: usize,
    mono: &mut [f32],
) {
    let width = sample.bytes();
    let mut channels = 0u32;
    mono.fill(0.0);
    for buffer in buffers.filter(|buffer| buffer.channels > 0) {
        channels = channels.saturating_add(buffer.channels);
        let frame = width * buffer.channels as usize;
        let rest = buffer.bytes.chunks_exact(frame).skip(from);
        for (sum, bytes) in mono.iter_mut().zip(rest) {
            *sum += bytes
                .chunks_exact(width)
                .map(|bytes| decode(sample, bytes))
                .sum::<f32>();
        }
    }
    if channels > 1 {
        mono.iter_mut().for_each(|sum| *sum /= channels as f32);
    }
}

fn decode(sample: SampleType, bytes: &[u8]) -> f32 {
    match (sample, bytes) {
        (SampleType::F32, &[a, b, c, d]) => f32::from_ne_bytes([a, b, c, d]),
        (SampleType::I16, &[a, b]) => f32::from(i16::from_ne_bytes([a, b])) / 32_768.0,
        (SampleType::I32, &[a, b, c, d]) => {
            i32::from_ne_bytes([a, b, c, d]) as f32 / 2_147_483_648.0
        }
        _ => 0.0,
    }
}
