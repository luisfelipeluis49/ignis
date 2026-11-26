//! Where Ignis's own voice is played (7.11): the person's default output device, from the Rust
//! core and not the webview, so that the echo canceller has what is played as its reference and
//! the macOS tap (which leaves this process out) does not take it for the other side.

use std::collections::VecDeque;
use std::sync::mpsc::SyncSender;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, SampleFormat, SizedSample, Stream};

use crate::{CaptureError, SourceMessage};

/// The rate of everything given to [`AudioOutput::play`] and of the reference.
const RATE: u32 = 16_000;

/// The way what is being played gets back to the pipeline. Never blocks.
#[derive(Clone)]
pub struct ReferenceSink(SyncSender<SourceMessage>);

impl ReferenceSink {
    pub fn new(queue: SyncSender<SourceMessage>) -> Self {
        Self(queue)
    }

    pub fn push(&self, samples: Vec<f32>) {
        if !samples.is_empty() {
            let _ = self.0.try_send(SourceMessage::Played(samples));
        }
    }
}

/// One output (16 kHz mono in). `open` starts it, `close` releases the device and forgets what was
/// waiting. Everything stays in memory.
pub trait AudioOutput: Send {
    /// `reference` receives, at 16 kHz, what the device is given to play, silence included.
    fn open(&mut self, reference: ReferenceSink) -> Result<(), CaptureError>;

    /// Queues samples. Nothing happens when not open.
    fn play(&mut self, samples: &[f32]);

    /// Drops what has not been played.
    fn clear(&mut self);

    /// Samples queued and not yet played.
    fn pending(&self) -> usize;

    fn close(&mut self);
}

/// The 16 kHz queue, read at the device's rate by linear interpolation.
#[derive(Default)]
struct Player {
    queue: VecDeque<f32>,
    current: f32,
    next: f32,
    position: f32,
}

impl Player {
    /// One device sample; each 16 kHz sample taken (silence included) goes to `used`.
    fn sample(&mut self, step: f32, used: &mut Vec<f32>) -> f32 {
        while self.position >= 1.0 {
            self.position -= 1.0;
            self.current = self.next;
            self.next = self.queue.pop_front().unwrap_or(0.0);
            used.push(self.next);
        }
        let value = self.current + (self.next - self.current) * self.position;
        self.position += step;
        value
    }

    fn clear(&mut self) {
        self.queue.clear();
        self.current = 0.0;
        self.next = 0.0;
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The default output device, through `cpal`.
#[derive(Default)]
pub struct DeviceOutput {
    player: Arc<Mutex<Player>>,
    stream: Option<Stream>,
}

impl DeviceOutput {
    pub fn new() -> Self {
        Self::default()
    }
}

impl AudioOutput for DeviceOutput {
    fn open(&mut self, reference: ReferenceSink) -> Result<(), CaptureError> {
        self.close();
        let device = cpal::default_host()
            .default_output_device()
            .ok_or(CaptureError::NoDevice)?;
        let config = device.default_output_config().map_err(backend)?;
        let format = config.sample_format();
        let config: cpal::StreamConfig = config.into();
        let player = self.player.clone();
        let stream = match format {
            SampleFormat::F32 => typed::<f32>(&device, config, player, reference),
            SampleFormat::I16 => typed::<i16>(&device, config, player, reference),
            SampleFormat::U16 => typed::<u16>(&device, config, player, reference),
            SampleFormat::I32 => typed::<i32>(&device, config, player, reference),
            SampleFormat::I24 => typed::<cpal::I24>(&device, config, player, reference),
            _ => Err(CaptureError::Unsupported("sample format of the device")),
        }?;
        stream.play().map_err(backend)?;
        self.stream = Some(stream);
        Ok(())
    }

    fn play(&mut self, samples: &[f32]) {
        if self.stream.is_some() {
            lock(&self.player).queue.extend(samples);
        }
    }

    fn clear(&mut self) {
        lock(&self.player).clear();
    }

    fn pending(&self) -> usize {
        lock(&self.player).queue.len()
    }

    fn close(&mut self) {
        self.stream = None;
        self.clear();
    }
}

fn backend(error: cpal::Error) -> CaptureError {
    CaptureError::Backend(error.to_string())
}

fn typed<T>(
    device: &cpal::Device,
    config: cpal::StreamConfig,
    player: Arc<Mutex<Player>>,
    reference: ReferenceSink,
) -> Result<Stream, CaptureError>
where
    T: SizedSample + FromSample<f32>,
{
    let channels = usize::from(config.channels.max(1));
    let step = RATE as f32 / config.sample_rate as f32;
    device
        .build_output_stream(
            config,
            move |data: &mut [T], _| {
                let mut used = Vec::new();
                {
                    let mut player = lock(&player);
                    for frame in data.chunks_mut(channels) {
                        frame.fill(T::from_sample(player.sample(step, &mut used)));
                    }
                }
                reference.push(used);
            },
            // A failed output only means Ignis is not heard.
            |_| {},
            None,
        )
        .map_err(backend)
}

#[derive(Default)]
struct Heard {
    open: bool,
    opens: usize,
    queued: VecDeque<f32>,
    played: usize,
    cleared: usize,
    reference: Option<ReferenceSink>,
}

impl Heard {
    fn drain(&mut self) {
        let samples: Vec<f32> = self.queued.drain(..).collect();
        self.played += samples.len();
        if let Some(reference) = &self.reference {
            reference.push(samples);
        }
    }
}

/// An output that plays nothing, for tests: what is queued stays pending until the probe plays it,
/// or is played at once with [`FakeOutput::playing`].
pub struct FakeOutput {
    heard: Arc<Mutex<Heard>>,
    at_once: bool,
}

#[derive(Clone)]
pub struct FakeOutputProbe(Arc<Mutex<Heard>>);

impl FakeOutput {
    /// Holds what it is given, as a device that has not played it yet.
    pub fn new() -> (Self, FakeOutputProbe) {
        Self::make(false)
    }

    /// Plays what it is given at once.
    pub fn playing() -> (Self, FakeOutputProbe) {
        Self::make(true)
    }

    fn make(at_once: bool) -> (Self, FakeOutputProbe) {
        let heard: Arc<Mutex<Heard>> = Arc::default();
        let probe = FakeOutputProbe(heard.clone());
        (Self { heard, at_once }, probe)
    }
}

impl FakeOutputProbe {
    pub fn is_open(&self) -> bool {
        lock(&self.0).open
    }

    pub fn opens(&self) -> usize {
        lock(&self.0).opens
    }

    /// Samples played so far.
    pub fn played(&self) -> usize {
        lock(&self.0).played
    }

    pub fn pending(&self) -> usize {
        lock(&self.0).queued.len()
    }

    /// Times the queue was dropped by `clear`.
    pub fn cleared(&self) -> usize {
        lock(&self.0).cleared
    }

    /// Plays everything queued.
    pub fn drain(&self) {
        lock(&self.0).drain();
    }
}

impl AudioOutput for FakeOutput {
    fn open(&mut self, reference: ReferenceSink) -> Result<(), CaptureError> {
        let mut heard = lock(&self.heard);
        heard.open = true;
        heard.opens += 1;
        heard.reference = Some(reference);
        Ok(())
    }

    fn play(&mut self, samples: &[f32]) {
        let mut heard = lock(&self.heard);
        if !heard.open {
            return;
        }
        heard.queued.extend(samples);
        if self.at_once {
            heard.drain();
        }
    }

    fn clear(&mut self) {
        let mut heard = lock(&self.heard);
        heard.queued.clear();
        heard.cleared += 1;
    }

    fn pending(&self) -> usize {
        lock(&self.heard).queued.len()
    }

    fn close(&mut self) {
        let mut heard = lock(&self.heard);
        heard.open = false;
        heard.queued.clear();
        heard.reference = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_queue_is_read_at_the_rate_of_the_device() {
        let mut player = Player::default();
        player.queue.extend([0.5; 160]);
        let mut used = Vec::new();
        // 10 ms at 48 kHz takes 10 ms at 16 kHz.
        let out: Vec<f32> = (0..480)
            .map(|_| player.sample(RATE as f32 / 48_000.0, &mut used))
            .collect();
        assert!((158..=161).contains(&used.len()), "{}", used.len());
        assert!(out[10..470].iter().all(|s| (*s - 0.5).abs() < 1e-3));
    }
}
