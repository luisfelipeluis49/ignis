//! A source that plays PCM held in memory, for tests and the WAV example.

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use crate::{AudioSink, AudioSource, CaptureError, SourceKind};

const CHUNK_MS: u32 = 10;

#[derive(Default)]
struct ProbeState {
    opens: AtomicUsize,
    plays: AtomicUsize,
    closes: AtomicUsize,
    open: AtomicBool,
    chunks: AtomicUsize,
    finished: AtomicBool,
}

/// What a test can see of a [`FakeSource`] after handing it to a session.
#[derive(Clone, Default)]
pub struct FakeProbe(Arc<ProbeState>);

impl FakeProbe {
    pub fn opens(&self) -> usize {
        self.0.opens.load(Ordering::SeqCst)
    }
    pub fn plays(&self) -> usize {
        self.0.plays.load(Ordering::SeqCst)
    }
    pub fn closes(&self) -> usize {
        self.0.closes.load(Ordering::SeqCst)
    }
    /// The "device" is held.
    pub fn is_open(&self) -> bool {
        self.0.open.load(Ordering::SeqCst)
    }
    /// Chunks delivered so far.
    pub fn chunks(&self) -> usize {
        self.0.chunks.load(Ordering::SeqCst)
    }
    /// The PCM was played to its end (only without looping).
    pub fn finished(&self) -> bool {
        self.0.finished.load(Ordering::SeqCst)
    }
}

pub struct FakeSource {
    kind: SourceKind,
    sample_rate: u32,
    pcm: Arc<Vec<f32>>,
    looping: bool,
    sink: Option<AudioSink>,
    running: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
    probe: FakeProbe,
}

impl FakeSource {
    /// Plays `pcm` (mono) in real time, in 10 ms chunks.
    pub fn new(kind: SourceKind, sample_rate: u32, pcm: Vec<f32>) -> Self {
        Self {
            kind,
            sample_rate,
            pcm: Arc::new(pcm),
            looping: false,
            sink: None,
            running: Arc::new(AtomicBool::new(false)),
            thread: None,
            probe: FakeProbe::default(),
        }
    }

    /// Starts over at the end, until closed.
    pub fn looping(mut self) -> Self {
        self.looping = true;
        self
    }

    pub fn probe(&self) -> FakeProbe {
        self.probe.clone()
    }
}

impl AudioSource for FakeSource {
    fn kind(&self) -> SourceKind {
        self.kind
    }

    fn open(&mut self, sink: AudioSink) -> Result<(), CaptureError> {
        self.close();
        self.sink = Some(sink);
        self.probe.0.opens.fetch_add(1, Ordering::SeqCst);
        self.probe.0.open.store(true, Ordering::SeqCst);
        Ok(())
    }

    fn play(&mut self) -> Result<(), CaptureError> {
        let sink = self.sink.clone().ok_or(CaptureError::NoDevice)?;
        if self.thread.is_some() {
            return Ok(());
        }
        self.probe.0.plays.fetch_add(1, Ordering::SeqCst);
        self.running.store(true, Ordering::SeqCst);
        let (pcm, rate, looping) = (self.pcm.clone(), self.sample_rate, self.looping);
        let (running, probe) = (self.running.clone(), self.probe.clone());
        let chunk = (rate * CHUNK_MS / 1000).max(1) as usize;
        self.thread = Some(thread::spawn(move || {
            let started = Instant::now();
            let mut sent = 0u32;
            loop {
                for samples in pcm.chunks(chunk) {
                    if !running.load(Ordering::SeqCst) {
                        return;
                    }
                    sink.push(rate, samples.to_vec());
                    probe.0.chunks.fetch_add(1, Ordering::SeqCst);
                    sent += 1;
                    let due = started + Duration::from_millis(u64::from(sent * CHUNK_MS));
                    thread::sleep(due.saturating_duration_since(Instant::now()));
                }
                if !looping || pcm.is_empty() {
                    probe.0.finished.store(true, Ordering::SeqCst);
                    return;
                }
            }
        }));
        Ok(())
    }

    fn close(&mut self) {
        self.running.store(false, Ordering::SeqCst);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
        if self.sink.take().is_some() {
            self.probe.0.closes.fetch_add(1, Ordering::SeqCst);
        }
        self.probe.0.open.store(false, Ordering::SeqCst);
    }
}

impl Drop for FakeSource {
    fn drop(&mut self) {
        self.close();
    }
}
