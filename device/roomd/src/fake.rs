//! Hardware that is not there, for tests and `ignis-roomd --fake`.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use ignis_capture::platform::{
    AudioOutput, AudioSink, AudioSource, CaptureError, FakeOutput, FakeOutputProbe, FakeProbe,
    FakeSource, SourceKind,
};

use crate::ports::{Button, ButtonEvent, Hardware, MicArray, MuteSense, Rgb, Ring, Wake};

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// What a test, or the person at `--fake`, can do and see.
#[derive(Clone, Default)]
pub struct Controls {
    /// Presses and releases not yet read.
    pub button: Arc<Mutex<VecDeque<ButtonEvent>>>,
    pub mute: Arc<AtomicBool>,
    /// The sense line cannot be read.
    pub mute_fault: Arc<AtomicBool>,
    /// The wake phrase is said.
    pub wake: Arc<AtomicBool>,
    /// Samples the wake detector was given.
    pub wake_heard: Arc<AtomicUsize>,
    pub direction: Arc<Mutex<Option<f64>>>,
    /// Every array source made, in order.
    pub sources: Arc<Mutex<Vec<FakeProbe>>>,
    pub speakers: Arc<Mutex<Vec<FakeOutputProbe>>>,
    sinks: Arc<Mutex<Vec<AudioSink>>>,
    /// Every frame the ring was given.
    pub ring: Arc<Mutex<Vec<Vec<Rgb>>>>,
    pub ring_fault: Arc<AtomicBool>,
}

impl Controls {
    /// A short press.
    pub fn press(&self) {
        self.hold();
        self.release();
    }

    /// The button goes down and stays down.
    pub fn hold(&self) {
        lock(&self.button).push_back(ButtonEvent::Down);
    }

    pub fn release(&self) {
        lock(&self.button).push_back(ButtonEvent::Up);
    }

    /// The array goes away, mute switch aside.
    pub fn lose_array(&self) {
        for sink in lock(&self.sinks).iter() {
            sink.lost();
        }
    }

    /// The first LED's colour now.
    pub fn colour(&self) -> Option<Rgb> {
        lock(&self.ring).last().and_then(|f| f.first().copied())
    }

    pub fn array_open(&self) -> bool {
        lock(&self.sources).iter().any(FakeProbe::is_open)
    }

    /// Times the array was started.
    pub fn array_plays(&self) -> usize {
        lock(&self.sources).iter().map(FakeProbe::plays).sum()
    }
}

struct Array {
    controls: Controls,
    pcm: Vec<f32>,
}

struct ArraySource {
    inner: FakeSource,
    sinks: Arc<Mutex<Vec<AudioSink>>>,
}

impl AudioSource for ArraySource {
    fn kind(&self) -> SourceKind {
        self.inner.kind()
    }
    fn open(&mut self, sink: AudioSink) -> Result<(), CaptureError> {
        lock(&self.sinks).push(sink.clone());
        self.inner.open(sink)
    }
    fn play(&mut self) -> Result<(), CaptureError> {
        self.inner.play()
    }
    fn close(&mut self) {
        self.inner.close();
    }
}

impl MicArray for Array {
    fn source(&mut self) -> Box<dyn AudioSource> {
        let inner = FakeSource::new(SourceKind::Room, 16_000, self.pcm.clone()).looping();
        lock(&self.controls.sources).push(inner.probe());
        Box::new(ArraySource {
            inner,
            sinks: self.controls.sinks.clone(),
        })
    }

    fn speaker(&mut self) -> Box<dyn AudioOutput> {
        let (output, probe) = FakeOutput::playing();
        lock(&self.controls.speakers).push(probe);
        Box::new(output)
    }

    fn direction(&mut self) -> Option<f64> {
        *lock(&self.controls.direction)
    }
}

struct FakeRing {
    controls: Controls,
    leds: usize,
}

impl Ring for FakeRing {
    fn leds(&self) -> usize {
        self.leds
    }

    fn show(&mut self, colours: &[Rgb]) -> Result<(), String> {
        if self.controls.ring_fault.load(Ordering::SeqCst) {
            return Err("the ring does not answer".into());
        }
        lock(&self.controls.ring).push(colours.to_vec());
        Ok(())
    }
}

struct Switches(Controls);

impl Button for Switches {
    fn event(&mut self) -> Option<ButtonEvent> {
        lock(&self.0.button).pop_front()
    }
}

impl MuteSense for Switches {
    fn muted(&mut self) -> Result<bool, String> {
        if self.0.mute_fault.load(Ordering::SeqCst) {
            return Err("the sense line does not answer".into());
        }
        Ok(self.0.mute.load(Ordering::SeqCst))
    }
}

impl Wake for Switches {
    fn heard(&mut self, samples: &[f32]) -> bool {
        self.0.wake_heard.fetch_add(samples.len(), Ordering::SeqCst);
        self.0.wake.swap(false, Ordering::SeqCst)
    }
}

/// An array that "hears" `pcm` (16 kHz mono) over and over, and a ring of `leds` lights.
pub fn hardware(leds: usize, pcm: Vec<f32>, wake: bool) -> (Hardware, Controls) {
    let controls = Controls::default();
    let hardware = Hardware {
        array: Box::new(Array {
            controls: controls.clone(),
            pcm,
        }),
        ring: Box::new(FakeRing {
            controls: controls.clone(),
            leds,
        }),
        button: Box::new(Switches(controls.clone())),
        mute: Box::new(Switches(controls.clone())),
        wake: wake.then(|| Box::new(Switches(controls.clone())) as Box<dyn Wake>),
    };
    (hardware, controls)
}
