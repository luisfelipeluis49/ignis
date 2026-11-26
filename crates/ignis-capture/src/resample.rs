//! Any device rate to the 16 kHz of the stream (13.1). Input is already mono.

use rubato::audioadapter_buffers::direct::InterleavedSlice;
use rubato::{Fft, FixedSync, Resampler};

pub const SAMPLE_RATE: u32 = 16_000;

pub struct To16k {
    /// `None` when the input is already at 16 kHz.
    resampler: Option<Fft<f32>>,
    pending: Vec<f32>,
    input_rate: u32,
}

impl To16k {
    pub fn new(input_rate: u32) -> Result<Self, String> {
        let resampler = if input_rate == SAMPLE_RATE {
            None
        } else {
            let chunk = (input_rate as usize / 100).max(1);
            Some(
                Fft::<f32>::new(
                    input_rate as usize,
                    SAMPLE_RATE as usize,
                    chunk,
                    1,
                    FixedSync::Input,
                )
                .map_err(|e| e.to_string())?,
            )
        };
        Ok(Self {
            resampler,
            pending: Vec::new(),
            input_rate,
        })
    }

    pub fn input_rate(&self) -> u32 {
        self.input_rate
    }

    /// Appends what is ready to `out`; the rest waits for the next call.
    pub fn push(&mut self, input: &[f32], out: &mut Vec<f32>) {
        let Some(resampler) = &mut self.resampler else {
            out.extend_from_slice(input);
            return;
        };
        self.pending.extend_from_slice(input);
        loop {
            let need = resampler.input_frames_next();
            if self.pending.len() < need {
                return;
            }
            let mut block = vec![0.0f32; resampler.output_frames_next()];
            let capacity = block.len();
            let written = {
                let from = InterleavedSlice::new(&self.pending[..need], 1, need);
                let into = InterleavedSlice::new_mut(&mut block, 1, capacity);
                match (from, into) {
                    (Ok(from), Ok(mut into)) => resampler
                        .process_into_buffer(&from, &mut into, None)
                        .map(|(_, written)| written)
                        .unwrap_or(0),
                    _ => 0,
                }
            };
            out.extend_from_slice(&block[..written]);
            self.pending.drain(..need);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_second_in_is_a_second_out() {
        for rate in [8_000, 16_000, 44_100, 48_000, 96_000] {
            let mut resampler = To16k::new(rate).unwrap();
            let tone: Vec<f32> = (0..rate)
                .map(|i| (i as f32 * 440.0 * std::f32::consts::TAU / rate as f32).sin() * 0.5)
                .collect();
            let mut out = Vec::new();
            for chunk in tone.chunks(371) {
                resampler.push(chunk, &mut out);
            }
            assert!(
                (15_500..=16_100).contains(&out.len()),
                "{rate}: {} samples",
                out.len()
            );
            let peak = out[4_000..12_000]
                .iter()
                .fold(0.0f32, |p, s| p.max(s.abs()));
            assert!((0.4..0.6).contains(&peak), "{rate}: peak {peak}");
        }
    }
}
