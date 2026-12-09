//! macOS system audio (10.4): a private Core Audio process tap (macOS 14.2) inside a private
//! aggregate device that has the tap and no sub-device, read by an IOProc. With a chosen output
//! device, what is played to that device is tapped; otherwise everything the system plays. The
//! person still hears the call (the tap does not mute). Headsets work: their microphone is not
//! part of the aggregate device.
//!
//! The order of creation and destruction, the gate to the sink and the conversion are in
//! `tap`. Type-checked from Linux only: never linked or run.
//!
//! References for the sequence of calls (no code copied): Apple, "Capturing system audio with
//! Core Audio taps"; insidegui/AudioCap (BSD-2-Clause); makeusabrew/audiotee (MIT); cpal's
//! loopback (Apache-2.0), including its tap auto-start.

mod core_audio;
mod probe;

use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use objc2_core_audio::kAudioDevicePropertyDeviceIsAlive;
use objc2_core_audio_types::{
    kAudioFormatFlagIsBigEndian, kAudioFormatFlagIsFloat, kAudioFormatFlagIsNonInterleaved,
    kAudioFormatFlagIsSignedInteger, kAudioFormatLinearPCM,
    kLinearPCMFormatFlagsSampleFractionMask,
};

use self::core_audio::CoreAudio;
use self::probe::{
    call_app_playing, device_with_uid, exclude_process, input_format, own_process_object,
};
use crate::macos::number;
use crate::tap::{self, Chain, OwnExclusion, SilenceWatch};
use crate::{AudioSink, AudioSource, CaptureError, SourceKind};

const _: () = {
    assert!(kAudioFormatLinearPCM == tap::FORMAT_LINEAR_PCM);
    assert!(kAudioFormatFlagIsFloat == tap::FLAG_FLOAT);
    assert!(kAudioFormatFlagIsBigEndian == tap::FLAG_BIG_ENDIAN);
    assert!(kAudioFormatFlagIsSignedInteger == tap::FLAG_SIGNED_INTEGER);
    assert!(kAudioFormatFlagIsNonInterleaved == tap::FLAG_NON_INTERLEAVED);
    assert!(kLinearPCMFormatFlagsSampleFractionMask == tap::FLAG_FRACTION_MASK);
};

/// How often the format, the devices and the silence are looked at while capturing.
const WATCH: Duration = Duration::from_millis(500);
/// How often spare buffers are made and this process is kept out of the tap.
const TICK: Duration = Duration::from_millis(50);
/// Looks in a row at a format that cannot be read before the source counts as lost.
const UNREADABLE: u32 = 4;

/// What the system plays, which includes the far end of a call.
pub struct SystemSource {
    device_id: Option<String>,
    tap: Option<Tap>,
}

struct Tap {
    chain: Chain<CoreAudio>,
    watch: Option<(Sender<()>, JoinHandle<()>)>,
}

impl SystemSource {
    /// `device_id`: the UID of the output device the call app uses ([`crate::OutputChoice`]), or
    /// `None` to tap what is played to any device.
    pub fn new(device_id: Option<String>) -> Self {
        Self {
            device_id,
            tap: None,
        }
    }
}

impl AudioSource for SystemSource {
    fn kind(&self) -> SourceKind {
        SourceKind::System
    }

    fn open(&mut self, sink: AudioSink) -> Result<(), CaptureError> {
        self.close();
        // A chosen device that is gone is an error: the session then runs without system audio
        // and says so.
        let device = tap::chosen_device(self.device_id.as_deref(), device_with_uid)?;
        let chain = Chain::open(CoreAudio::new(sink, device))?;
        self.tap = Some(Tap { chain, watch: None });
        Ok(())
    }

    fn play(&mut self) -> Result<(), CaptureError> {
        let tap = self.tap.as_mut().ok_or(CaptureError::NoDevice)?;
        let ops = tap.chain.ops();
        let (gate, aggregate) = (ops.gate()?, ops.aggregate);
        let device = ops.device.as_ref().map(|(device, _)| *device);
        let (tapped, mut own) = (ops.tap, OwnExclusion::new(ops.excluded));
        let mut keep_out = move || {
            own.keep(own_process_object(), |object| {
                exclude_process(tapped, object).is_ok()
            })
        };
        // Before anything passes: opening the other sources may have made this process one
        // that Core Audio knows.
        keep_out();
        gate.play();
        tap.chain.start()?;
        if tap.watch.is_none() {
            let (stop, stopped) = channel();
            let thread = thread::Builder::new()
                .name("ignis-tap-watch".into())
                .spawn(move || {
                    let mut silence = SilenceWatch::default();
                    let mut last = Instant::now();
                    let mut unreadable = 0;
                    let mut looked = Instant::now();
                    while stopped.recv_timeout(TICK) == Err(RecvTimeoutError::Timeout) {
                        gate.refill();
                        // Ignis may first play or record long after the tap was made.
                        if !keep_out() {
                            gate.lost();
                            gate.shut();
                            return;
                        }
                        if looked.elapsed() < WATCH {
                            continue;
                        }
                        looked = Instant::now();
                        let alive =
                            |object| number(object, kAudioDevicePropertyDeviceIsAlive) != Some(0);
                        // A headset that switches to call mode changes the rate.
                        match input_format(aggregate) {
                            Ok(format) => {
                                unreadable = 0;
                                gate.set_format(format);
                            }
                            Err(_) => unreadable += 1,
                        }
                        // A device being reconfigured may not answer for a moment.
                        if unreadable >= UNREADABLE
                            || !alive(aggregate)
                            || !device.is_none_or(alive)
                        {
                            gate.lost();
                            // The person is told there is no system audio: let none through.
                            gate.shut();
                            return;
                        }
                        let elapsed = last.elapsed();
                        last = Instant::now();
                        let playing = !gate.heard() && call_app_playing(device);
                        if silence.tick(elapsed, playing, gate.heard()) {
                            gate.silent();
                        }
                    }
                })
                .map_err(|_| CaptureError::Backend("no thread".into()))?;
            tap.watch = Some((stop, thread));
        }
        Ok(())
    }

    fn close(&mut self) {
        let Some(mut tap) = self.tap.take() else {
            return;
        };
        // First: once this returns nothing more reaches the sink, whatever Core Audio does.
        if let Ok(gate) = tap.chain.ops().gate() {
            gate.shut();
        }
        if let Some((stop, thread)) = tap.watch.take() {
            drop(stop);
            let _ = thread.join();
        }
        tap.chain.close();
    }
}

impl Drop for SystemSource {
    fn drop(&mut self) {
        self.close();
    }
}
