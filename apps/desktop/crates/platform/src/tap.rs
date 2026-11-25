//! The logic of the macOS system-audio tap (`macos_tap.rs`) that needs no macOS: the order in
//! which Core Audio objects are made and destroyed, the gate between the audio callback and the
//! sink, the conversion to mono, and the suspicion of a refused permission. Built on every system
//! so that it is tested on Linux. Nothing here writes audio anywhere but into the sink.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use crate::{AudioSink, CaptureError};

/// `kAudioFormatLinearPCM` and the `kAudioFormatFlag*` bits (CoreAudioBaseTypes.h);
/// `macos_tap.rs` asserts at compile time that the bindings agree.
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
fn frames<'a>(sample: SampleType, buffers: impl Iterator<Item = Buffer<'a>>) -> usize {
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
fn mix<'a>(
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

/// Buffers made ahead for the audio callback, which must not allocate. [`Gate::refill`] makes
/// up for those used: enough for 64 callbacks between two refills.
const SPARE: usize = 64;
/// Frames one of them holds; a longer callback takes several.
const SPARE_FRAMES: usize = 8_192;

struct Open {
    sink: AudioSink,
    format: Format,
    live: bool,
    spare: Receiver<Vec<f32>>,
}

/// What stands between the audio callback and the sink. Nothing passes before [`Gate::play`] or
/// once [`Gate::shut`] has returned.
pub(crate) struct Gate {
    open: Mutex<Option<Open>>,
    /// Where spare buffers go; outside the lock, so that refilling never costs a delivery.
    refill: SyncSender<Vec<f32>>,
    /// Whether any sample since `play` was not exactly zero.
    heard: AtomicBool,
}

impl Gate {
    pub(crate) fn new(sink: AudioSink, format: Format) -> Self {
        let (refill, spare) = sync_channel(SPARE);
        let gate = Self {
            open: Mutex::new(Some(Open {
                sink,
                format,
                live: false,
                spare,
            })),
            refill,
            heard: AtomicBool::new(false),
        };
        gate.refill();
        gate
    }

    /// Tops up the spare buffers. Allocates: never from the audio callback.
    pub(crate) fn refill(&self) {
        let spare = || Vec::with_capacity(SPARE_FRAMES);
        while self.refill.try_send(spare()).is_ok() {}
    }

    fn lock(&self) -> MutexGuard<'_, Option<Open>> {
        self.open.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn play(&self) {
        if let Some(open) = self.lock().as_mut() {
            open.live = true;
        }
    }

    /// Waits for a delivery in progress, then lets go of the sink.
    pub(crate) fn shut(&self) {
        self.lock().take();
    }

    pub(crate) fn set_format(&self, format: Format) {
        if let Some(open) = self.lock().as_mut() {
            open.format = format;
        }
    }

    /// From the audio callback: never waits and never allocates (audio that meets a stop, a
    /// format change, or no spare buffer is dropped).
    pub(crate) fn deliver<'a>(&self, buffers: impl Iterator<Item = Buffer<'a>> + Clone) {
        let Ok(guard) = self.open.try_lock() else {
            return;
        };
        let Some(open) = guard.as_ref().filter(|open| open.live) else {
            return;
        };
        let total = frames(open.format.sample, buffers.clone());
        for from in (0..total).step_by(SPARE_FRAMES) {
            let Ok(mut mono) = open.spare.try_recv() else {
                return;
            };
            // Within the capacity.
            mono.resize((total - from).min(SPARE_FRAMES), 0.0);
            mix(open.format.sample, buffers.clone(), from, &mut mono);
            if !self.heard.load(Ordering::Relaxed) && mono.iter().any(|sample| *sample != 0.0) {
                self.heard.store(true, Ordering::Relaxed);
            }
            if let Some(unsent) = open.sink.try_push(open.format.sample_rate, mono) {
                // Kept, not freed here. It was just taken out, so there is room unless a
                // refill took its place.
                let _ = self.refill.try_send(unsent);
            }
        }
    }

    pub(crate) fn heard(&self) -> bool {
        self.heard.load(Ordering::Relaxed)
    }

    pub(crate) fn lost(&self) {
        if let Some(open) = self.lock().as_ref().filter(|open| open.live) {
            open.sink.lost();
        }
    }

    pub(crate) fn silent(&self) {
        if let Some(open) = self.lock().as_ref().filter(|open| open.live) {
            open.sink.silent();
        }
    }
}

/// How long a call app may play, with nothing but zeros reaching the tap, before the permission
/// is doubted.
pub(crate) const SILENT_AFTER: Duration = Duration::from_secs(15);

/// macOS has no public way to ask whether system audio recording is allowed: a refused tap runs
/// and delivers nothing but zeros. Says once that this may be so.
#[derive(Default)]
pub(crate) struct SilenceWatch {
    silent_while_playing: Duration,
    done: bool,
}

impl SilenceWatch {
    /// `elapsed` since the last tick; `playing`: a call app is playing now; `heard`: something
    /// other than zero has arrived since the start.
    pub(crate) fn tick(&mut self, elapsed: Duration, playing: bool, heard: bool) -> bool {
        if self.done || heard {
            self.done = true;
            return false;
        }
        if playing {
            self.silent_while_playing = self.silent_while_playing.saturating_add(elapsed);
        }
        self.done = self.silent_while_playing >= SILENT_AFTER;
        self.done
    }
}

/// The output device to tap: `None` for what is played to any device. A chosen device that is
/// gone is refused, never widened to everything.
pub(crate) fn chosen_device<T>(
    wanted: Option<&str>,
    find: impl FnOnce(&str) -> Option<T>,
) -> Result<Option<T>, CaptureError> {
    wanted
        .map(|uid| find(uid).ok_or(CaptureError::NoDevice))
        .transpose()
}

/// Failures in a row to exclude this process before the system audio is given up.
const EXCLUDE_TRIES: u32 = 10;

/// Keeps this process out of the tap whenever it becomes a Core Audio process object, which may
/// be after the tap is made.
pub(crate) struct OwnExclusion {
    excluded: Option<u32>,
    failures: u32,
}

impl OwnExclusion {
    /// `excluded`: the process object the tap was made without, if there was one.
    pub(crate) fn new(excluded: Option<u32>) -> Self {
        Self {
            excluded,
            failures: 0,
        }
    }

    /// `own`: this process's object now; `exclude` changes the tap and says whether it did.
    /// False once the tap cannot be trusted to leave Ignis out.
    pub(crate) fn keep(&mut self, own: Option<u32>, exclude: impl FnOnce(u32) -> bool) -> bool {
        match own {
            Some(own) if self.excluded != Some(own) => {
                if exclude(own) {
                    self.excluded = Some(own);
                    self.failures = 0;
                } else {
                    self.failures = self.failures.saturating_add(1);
                }
            }
            _ => self.failures = 0,
        }
        self.failures < EXCLUDE_TRIES
    }
}

/// The Core Audio calls behind one tap. Each `destroy_*` and `stop` is called only for what was
/// made or started, and cannot be retried: an error there is ignored.
pub(crate) trait TapOps {
    /// The private process tap.
    fn create_tap(&mut self) -> Result<(), CaptureError>;
    /// The private aggregate device that has the tap, and nothing else, as its input.
    fn create_aggregate(&mut self) -> Result<(), CaptureError>;
    /// Registers the audio callback. Nothing is captured yet.
    fn create_io_proc(&mut self) -> Result<(), CaptureError>;
    fn start(&mut self) -> Result<(), CaptureError>;
    fn stop(&mut self);
    fn destroy_io_proc(&mut self);
    fn destroy_aggregate(&mut self);
    fn destroy_tap(&mut self);
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Stage {
    Nothing,
    Tap,
    Aggregate,
    IoProc,
    Running,
}

/// A tap and what hangs from it. `close`, a failed `open` and dropping all undo exactly what was
/// done, newest first.
pub(crate) struct Chain<O: TapOps> {
    ops: O,
    stage: Stage,
}

impl<O: TapOps> Chain<O> {
    pub(crate) fn open(ops: O) -> Result<Self, CaptureError> {
        let mut chain = Self {
            ops,
            stage: Stage::Nothing,
        };
        // An early return drops the chain, which destroys what was already made.
        chain.ops.create_tap()?;
        chain.stage = Stage::Tap;
        chain.ops.create_aggregate()?;
        chain.stage = Stage::Aggregate;
        chain.ops.create_io_proc()?;
        chain.stage = Stage::IoProc;
        Ok(chain)
    }

    pub(crate) fn ops(&self) -> &O {
        &self.ops
    }

    pub(crate) fn start(&mut self) -> Result<(), CaptureError> {
        match self.stage {
            Stage::Running => Ok(()),
            Stage::IoProc => {
                self.ops.start()?;
                self.stage = Stage::Running;
                Ok(())
            }
            _ => Err(CaptureError::NoDevice),
        }
    }

    pub(crate) fn close(&mut self) {
        let stage = std::mem::replace(&mut self.stage, Stage::Nothing);
        if stage >= Stage::Running {
            self.ops.stop();
        }
        if stage >= Stage::IoProc {
            self.ops.destroy_io_proc();
        }
        if stage >= Stage::Aggregate {
            self.ops.destroy_aggregate();
        }
        if stage >= Stage::Tap {
            self.ops.destroy_tap();
        }
    }
}

impl<O: TapOps> Drop for Chain<O> {
    fn drop(&mut self) {
        self.close();
    }
}

#[cfg(test)]
mod tests {
    use std::alloc::{GlobalAlloc, Layout, System};
    use std::cell::Cell;
    use std::sync::Arc;

    use super::*;
    use crate::{source_queue, SourceKind, SourceMessage};

    fn description(flags: u32, bytes_per_frame: u32, channels: u32, bits: u32) -> Description {
        Description {
            sample_rate: 48_000.0,
            format_id: FORMAT_LINEAR_PCM,
            flags,
            bytes_per_frame,
            channels,
            bits,
        }
    }

    #[test]
    fn linear_pcm_formats_are_accepted() {
        let cases = [
            (description(FLAG_FLOAT, 8, 2, 32), SampleType::F32),
            (
                description(FLAG_FLOAT | FLAG_NON_INTERLEAVED, 4, 2, 32),
                SampleType::F32,
            ),
            (description(FLAG_SIGNED_INTEGER, 2, 1, 16), SampleType::I16),
            (description(FLAG_SIGNED_INTEGER, 8, 2, 32), SampleType::I32),
        ];
        for (description, sample) in cases {
            let format = Format::from_description(description).unwrap();
            assert_eq!(
                format,
                Format {
                    sample_rate: 48_000,
                    sample
                }
            );
        }
    }

    #[test]
    fn other_formats_are_refused() {
        let float = description(FLAG_FLOAT, 8, 2, 32);
        let refused = [
            Description {
                format_id: 0,
                ..float
            },
            Description {
                sample_rate: 0.0,
                ..float
            },
            Description {
                sample_rate: f64::NAN,
                ..float
            },
            description(FLAG_FLOAT | FLAG_BIG_ENDIAN, 8, 2, 32),
            description(FLAG_FLOAT, 8, 0, 32),
            description(FLAG_FLOAT, 16, 2, 64),
            description(FLAG_SIGNED_INTEGER | (24 << 7), 8, 2, 32),
            description(0, 2, 1, 16),
            // 24 bits in 4 bytes: not packed.
            description(FLAG_SIGNED_INTEGER, 8, 2, 24),
            description(FLAG_FLOAT, 4, 2, 32),
        ];
        for description in refused {
            assert!(
                Format::from_description(description).is_err(),
                "{description:?}"
            );
        }
    }

    fn floats(samples: &[f32]) -> Vec<u8> {
        samples.iter().flat_map(|s| s.to_ne_bytes()).collect()
    }

    /// Counts the allocations of each thread, to hold the callback path to none.
    struct Counting;

    thread_local! {
        static ALLOCATIONS: Cell<usize> = const { Cell::new(0) };
    }

    // SAFETY: every call is passed on to the system allocator unchanged (the default `realloc`
    // and `alloc_zeroed` go through `alloc`).
    unsafe impl GlobalAlloc for Counting {
        unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
            let _ = ALLOCATIONS.try_with(|count| count.set(count.get() + 1));
            // SAFETY: the caller's promise.
            unsafe { System.alloc(layout) }
        }

        unsafe fn dealloc(&self, pointer: *mut u8, layout: Layout) {
            // SAFETY: the caller's promise.
            unsafe { System.dealloc(pointer, layout) }
        }
    }

    #[global_allocator]
    static COUNTING: Counting = Counting;

    fn to_mono(sample: SampleType, buffers: &[Buffer<'_>]) -> Vec<f32> {
        let buffers = buffers.iter().copied();
        let mut mono = vec![0.0; frames(sample, buffers.clone())];
        mix(sample, buffers, 0, &mut mono);
        mono
    }

    #[test]
    fn delivery_does_not_allocate_even_when_the_spare_buffers_run_out() {
        let (gate, received) = gate();
        gate.play();
        // Longer than one spare buffer.
        let bytes = floats(&vec![0.5; SPARE_FRAMES + 3]);
        let buffer = Buffer {
            channels: 1,
            bytes: &bytes,
        };
        let before = ALLOCATIONS.get();
        // Far more than the spare buffers there are.
        for _ in 0..SPARE {
            gate.deliver([buffer].into_iter());
        }
        assert_eq!(ALLOCATIONS.get(), before);
        let lengths: Vec<usize> = std::iter::from_fn(|| received.try_recv().ok())
            .map(|message| match message {
                SourceMessage::Audio { samples, .. } => samples.len(),
                _ => 0,
            })
            .collect();
        assert_eq!(lengths.len(), SPARE);
        assert_eq!(lengths[..2], [SPARE_FRAMES, 3]);

        gate.refill();
        gate.deliver([buffer].into_iter());
        assert!(received.try_recv().is_ok());
    }

    #[test]
    fn a_full_queue_gives_the_buffer_back_without_allocating() {
        let (queue, _received) = source_queue();
        let sink = AudioSink::new(SourceKind::System, queue);
        while sink.try_push(MONO.sample_rate, vec![0.0]).is_none() {}
        let gate = Gate::new(sink, MONO);
        gate.play();
        let bytes = floats(&[0.5; 4]);
        let buffer = Buffer {
            channels: 1,
            bytes: &bytes,
        };
        let before = ALLOCATIONS.get();
        for _ in 0..SPARE * 2 {
            gate.deliver([buffer].into_iter());
        }
        assert_eq!(ALLOCATIONS.get(), before);
        // Every buffer came back.
        let guard = gate.lock();
        assert_eq!(guard.as_ref().unwrap().spare.try_iter().count(), SPARE);
    }

    #[test]
    fn a_chosen_device_that_is_gone_is_refused_not_widened() {
        let find = |uid: &str| (uid == "headset").then_some(7);
        assert_eq!(chosen_device(None, find), Ok(None));
        assert_eq!(chosen_device(Some("headset"), find), Ok(Some(7)));
        let gone = chosen_device(Some("gone"), find);
        assert_eq!(gone, Err(CaptureError::NoDevice));
    }

    #[test]
    fn this_process_is_excluded_whenever_it_appears() {
        let mut own = OwnExclusion::new(None);
        assert!(own.keep(None, |_| unreachable!()));
        // It appears after the tap was made.
        let mut asked = Vec::new();
        for _ in 0..3 {
            assert!(own.keep(Some(5), |object| {
                asked.push(object);
                true
            }));
        }
        assert_eq!(asked, [5]);
        // Excluded when the tap was made: nothing to do.
        assert!(OwnExclusion::new(Some(5)).keep(Some(5), |_| unreachable!()));
        // It cannot be excluded: given up after a few tries.
        for attempt in 1..=EXCLUDE_TRIES {
            assert_eq!(own.keep(Some(6), |_| false), attempt < EXCLUDE_TRIES);
        }
    }

    #[test]
    fn interleaved_and_planar_audio_mix_to_the_same_mono() {
        let interleaved = floats(&[0.5, -0.5, 1.0, 0.0, 0.25, 0.25]);
        let (left, right) = (floats(&[0.5, 1.0, 0.25]), floats(&[-0.5, 0.0, 0.25]));
        let one = to_mono(
            SampleType::F32,
            &[Buffer {
                channels: 2,
                bytes: &interleaved,
            }],
        );
        let planar = to_mono(
            SampleType::F32,
            &[
                Buffer {
                    channels: 1,
                    bytes: &left,
                },
                Buffer {
                    channels: 1,
                    bytes: &right,
                },
            ],
        );
        assert_eq!(one, [0.0, 0.5, 0.25]);
        assert_eq!(planar, one);
    }

    #[test]
    fn integers_are_scaled_and_odd_buffers_do_not_panic() {
        let short: Vec<u8> = [i16::MIN, 16_384]
            .iter()
            .flat_map(|s| s.to_ne_bytes())
            .collect();
        let long: Vec<u8> = [i32::MIN, 1 << 30]
            .iter()
            .flat_map(|s| s.to_ne_bytes())
            .collect();
        let mono = |sample, channels, bytes| to_mono(sample, &[Buffer { channels, bytes }]);
        assert_eq!(mono(SampleType::I16, 1, &short), [-1.0, 0.5]);
        assert_eq!(mono(SampleType::I32, 1, &long), [-1.0, 0.5]);
        assert!(mono(SampleType::F32, 0, &long).is_empty());
        assert!(mono(SampleType::F32, 2, &long[..7]).is_empty());
        assert!(mono(SampleType::F32, u32::MAX, &long).is_empty());
        assert!(to_mono(SampleType::F32, &[]).is_empty());
    }

    const MONO: Format = Format {
        sample_rate: 24_000,
        sample: SampleType::F32,
    };

    fn gate() -> (Gate, Receiver<SourceMessage>) {
        let (queue, received) = source_queue();
        (
            Gate::new(AudioSink::new(SourceKind::System, queue), MONO),
            received,
        )
    }

    #[test]
    fn nothing_passes_the_gate_before_play_or_after_shut() {
        let (gate, received) = gate();
        let bytes = floats(&[0.5; 4]);
        let buffers = [Buffer {
            channels: 1,
            bytes: &bytes,
        }];
        gate.deliver(buffers.into_iter());
        gate.lost();
        gate.silent();
        assert!(received.try_recv().is_err());
        assert!(!gate.heard());

        gate.play();
        gate.deliver(buffers.into_iter());
        gate.set_format(Format {
            sample_rate: 16_000,
            ..MONO
        });
        gate.deliver(buffers.into_iter());
        for expected in [24_000, 16_000] {
            let Ok(SourceMessage::Audio {
                kind,
                sample_rate,
                samples,
            }) = received.try_recv()
            else {
                panic!("no audio");
            };
            assert_eq!((kind, sample_rate), (SourceKind::System, expected));
            assert_eq!(samples, [0.5; 4]);
        }

        gate.shut();
        gate.deliver(buffers.into_iter());
        gate.play();
        gate.deliver(buffers.into_iter());
        gate.lost();
        // The sink is gone too, so the queue is closed.
        assert!(received.recv().is_err());
    }

    #[test]
    fn shut_from_another_thread_ends_delivery() {
        let (gate, received) = gate();
        let gate = Arc::new(gate);
        gate.play();
        let callback = {
            let gate = gate.clone();
            std::thread::spawn(move || {
                let bytes = floats(&[0.5; 4]);
                for _ in 0..2_000 {
                    gate.deliver(std::iter::once(Buffer {
                        channels: 1,
                        bytes: &bytes,
                    }));
                }
            })
        };
        gate.shut();
        while received.try_recv().is_ok() {}
        callback.join().unwrap();
        assert!(received.try_recv().is_err());
    }

    #[test]
    fn zeros_are_not_heard() {
        let (gate, _received) = gate();
        gate.play();
        let zeros = floats(&[0.0; 4]);
        gate.deliver(std::iter::once(Buffer {
            channels: 1,
            bytes: &zeros,
        }));
        assert!(!gate.heard());
    }

    #[test]
    fn the_permission_is_doubted_once_and_only_while_a_call_plays() {
        let step = Duration::from_secs(1);
        let mut watch = SilenceWatch::default();
        // Nobody playing: silence means nothing.
        assert!((0..60).all(|_| !watch.tick(step, false, false)));
        let fired: Vec<usize> = (1..=40).filter(|_| watch.tick(step, true, false)).collect();
        assert_eq!(fired, [SILENT_AFTER.as_secs() as usize]);

        let mut watch = SilenceWatch::default();
        assert!(!watch.tick(step, true, true));
        assert!((0..60).all(|_| !watch.tick(step, true, false)));
    }

    #[derive(Default)]
    struct Fake {
        calls: Arc<Mutex<Vec<&'static str>>>,
        fail: Option<&'static str>,
    }

    impl Fake {
        fn call(&mut self, name: &'static str) -> Result<(), CaptureError> {
            self.calls.lock().unwrap().push(name);
            if self.fail == Some(name) {
                Err(CaptureError::PermissionDenied)
            } else {
                Ok(())
            }
        }
    }

    impl TapOps for Fake {
        fn create_tap(&mut self) -> Result<(), CaptureError> {
            self.call("tap")
        }
        fn create_aggregate(&mut self) -> Result<(), CaptureError> {
            self.call("aggregate")
        }
        fn create_io_proc(&mut self) -> Result<(), CaptureError> {
            self.call("proc")
        }
        fn start(&mut self) -> Result<(), CaptureError> {
            self.call("start")
        }
        fn stop(&mut self) {
            let _ = self.call("stop");
        }
        fn destroy_io_proc(&mut self) {
            let _ = self.call("-proc");
        }
        fn destroy_aggregate(&mut self) {
            let _ = self.call("-aggregate");
        }
        fn destroy_tap(&mut self) {
            let _ = self.call("-tap");
        }
    }

    fn fake(fail: Option<&'static str>) -> (Fake, Arc<Mutex<Vec<&'static str>>>) {
        let calls = Arc::default();
        let fake = Fake {
            calls: Arc::clone(&calls),
            fail,
        };
        (fake, calls)
    }

    #[test]
    fn capture_starts_only_on_start_and_close_undoes_everything_once() {
        let (ops, calls) = fake(None);
        let mut chain = Chain::open(ops).unwrap();
        assert_eq!(*calls.lock().unwrap(), ["tap", "aggregate", "proc"]);
        chain.start().unwrap();
        chain.start().unwrap();
        chain.close();
        chain.close();
        assert_eq!(chain.start(), Err(CaptureError::NoDevice));
        drop(chain);
        assert_eq!(
            *calls.lock().unwrap(),
            [
                "tap",
                "aggregate",
                "proc",
                "start",
                "stop",
                "-proc",
                "-aggregate",
                "-tap"
            ]
        );
    }

    #[test]
    fn dropping_a_chain_that_never_started_destroys_it_without_stopping() {
        let (ops, calls) = fake(None);
        drop(Chain::open(ops).unwrap());
        assert_eq!(
            *calls.lock().unwrap(),
            ["tap", "aggregate", "proc", "-proc", "-aggregate", "-tap"]
        );
    }

    #[test]
    fn a_failed_step_destroys_what_was_made_before_it() {
        let cases: [(&str, &[&str]); 3] = [
            ("tap", &["tap"]),
            ("aggregate", &["tap", "aggregate", "-tap"]),
            ("proc", &["tap", "aggregate", "proc", "-aggregate", "-tap"]),
        ];
        for (fail, expected) in cases {
            let (ops, calls) = fake(Some(fail));
            assert_eq!(Chain::open(ops).err(), Some(CaptureError::PermissionDenied));
            assert_eq!(*calls.lock().unwrap(), expected, "{fail}");
        }
        let (ops, calls) = fake(Some("start"));
        let mut chain = Chain::open(ops).unwrap();
        assert!(chain.start().is_err());
        drop(chain);
        assert_eq!(
            *calls.lock().unwrap(),
            [
                "tap",
                "aggregate",
                "proc",
                "start",
                "-proc",
                "-aggregate",
                "-tap"
            ]
        );
    }
}
