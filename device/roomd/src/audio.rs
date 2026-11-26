//! Two wrappers around the shared pipeline: the ring follows the array, and the loudness of the
//! voice is measured from the audio (the array's direction reading has no energy; D-061).

use std::sync::{Arc, Mutex, PoisonError};

use ignis_capture::platform::{AudioSink, AudioSource, CaptureError, SourceKind};
use ignis_capture::{Vad, VAD_WINDOW};

use crate::light::{Indicator, Light};

/// `doa.energy` is the RMS of the voiced samples (full scale 1.0) times this, at most 1.0. The
/// server ignores readings under 0.05, which is then a voice below about -38 dBFS. Provisional
/// until a hardware test.
pub const ENERGY_GAIN: f64 = 4.0;
const SPEECH: f32 = 0.5;

/// The array as a source that cannot capture without the ring being green.
pub struct Lit {
    inner: Box<dyn AudioSource>,
    ring: Indicator,
    played: bool,
}

impl Lit {
    pub fn new(inner: Box<dyn AudioSource>, ring: Indicator) -> Self {
        Self {
            inner,
            ring,
            played: false,
        }
    }
}

impl AudioSource for Lit {
    fn kind(&self) -> SourceKind {
        self.inner.kind()
    }

    fn open(&mut self, sink: AudioSink) -> Result<(), CaptureError> {
        self.inner.open(sink)
    }

    /// Green first. A ring that cannot show it keeps the array silent (6.3 rule 4).
    fn play(&mut self) -> Result<(), CaptureError> {
        self.played = true;
        self.ring
            .session(Light::Listening)
            .map_err(CaptureError::Backend)?;
        self.inner.play()
    }

    /// Off only once the array is released.
    fn close(&mut self) {
        self.inner.close();
        if std::mem::take(&mut self.played) {
            let _ = self.ring.session(Light::Off);
        }
    }
}

/// The sum of squares and the number of voiced samples since the last reading.
#[derive(Clone, Default)]
pub struct Meter(Arc<Mutex<(f64, usize)>>);

impl Meter {
    /// The energy of the voice heard since the last call, if there was any.
    pub fn take(&self) -> Option<f64> {
        let (sum, samples) =
            std::mem::take(&mut *self.0.lock().unwrap_or_else(PoisonError::into_inner));
        (samples > 0).then(|| ((sum / samples as f64).sqrt() * ENERGY_GAIN).min(1.0))
    }

    fn add(&self, window: &[f32]) {
        let mut total = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        total.0 += window.iter().map(|s| f64::from(*s).powi(2)).sum::<f64>();
        total.1 += window.len();
    }
}

/// The detector, telling the meter what it judged to be voice.
pub struct Metered {
    pub inner: Box<dyn Vad>,
    pub meter: Meter,
}

impl Vad for Metered {
    fn probability(&mut self, window: &[f32; VAD_WINDOW]) -> f32 {
        let probability = self.inner.probability(window);
        if probability >= SPEECH {
            self.meter.add(window);
        }
        probability
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Says(f32);

    impl Vad for Says {
        fn probability(&mut self, _window: &[f32; VAD_WINDOW]) -> f32 {
            self.0
        }
    }

    fn energy(amplitude: f32, voiced: f32) -> Option<f64> {
        let meter = Meter::default();
        let mut vad = Metered {
            inner: Box::new(Says(voiced)),
            meter: meter.clone(),
        };
        let mut window = [0.0; VAD_WINDOW];
        for (i, sample) in window.iter_mut().enumerate() {
            *sample = (i as f32 * 0.17).sin() * amplitude;
        }
        vad.probability(&window);
        let first = meter.take();
        assert_eq!(meter.take(), None, "read twice");
        first
    }

    #[test]
    fn speech_is_over_the_servers_floor_and_a_hiss_is_not() {
        // The server's MIN_ENERGY (services/core/src/gateway/seats.ts).
        const FLOOR: f64 = 0.05;
        assert!(energy(0.05, 0.9).unwrap() > FLOOR);
        assert!(energy(0.002, 0.9).unwrap() < FLOOR);
        assert_eq!(energy(1.0, 0.9), Some(1.0));
        assert_eq!(energy(0.5, 0.1), None, "not a voice");
    }
}
