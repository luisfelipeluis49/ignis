mod lifecycle;

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::sync::mpsc::Receiver;
use std::sync::Arc;

use super::format::{
    frames, mix, Buffer, Description, Format, SampleType, FLAG_BIG_ENDIAN, FLAG_FLOAT,
    FLAG_NON_INTERLEAVED, FLAG_SIGNED_INTEGER, FORMAT_LINEAR_PCM,
};
use super::gate::{Gate, SPARE, SPARE_FRAMES};
use crate::{source_queue, AudioSink, SourceKind, SourceMessage};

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
    assert_eq!(gate.spare_count(), SPARE);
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
