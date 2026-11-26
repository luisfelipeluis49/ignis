//! Source audio to Opus packets (10.4): 16 kHz mono, echo cancellation of the microphone, voice
//! activity gating with padding, 20 ms Opus. Everything stays in memory.

use std::collections::VecDeque;

use ignis_capture_platform::{SourceKind, SourceMessage};
use ignis_contracts::{FRAME_DURATION_MS, FRAME_SAMPLE_RATE_HZ};
use opus::{Application, Bitrate, Channels, Encoder};

use crate::echo::{EchoCanceller, ECHO_FRAME};
use crate::resample::To16k;
use crate::vad::{Vad, VAD_WINDOW};

/// Samples in one 20 ms packet.
pub const OPUS_FRAME: usize = (FRAME_SAMPLE_RATE_HZ * FRAME_DURATION_MS / 1000) as usize;
/// Audio sent from before the detector heard speech.
const PREROLL_FRAMES: usize = 15;
/// Silence sent after speech, so that the recogniser can end the sentence.
const HANGOVER_FRAMES: usize = 40;
/// A source that delivers nothing for this long while speaking has ended its speech: Windows
/// loopback can deliver no samples at all while nothing plays.
const STALLED_MS: i64 = 300;
const SPEECH_STARTS: f32 = 0.5;
const SPEECH_ENDS: f32 = 0.35;
const BITRATE: i32 = 24_000;
/// Speech of this length on the microphone, over and again, counts as talking over Ignis (200 ms).
const TALKING_FRAMES: usize = 10;
/// How long after Ignis's last sound the system audio stays muted where it hears Ignis.
const PLAYBACK_TAIL_MS: i64 = 400;
/// Ignis's audio waiting to be mixed into the system's reference (200 ms); more is rendered alone.
const MIX_LIMIT: usize = 3_200;
const MAX_PACKET: usize = 1275;

#[derive(Debug, PartialEq, Eq)]
pub enum Output {
    Packet {
        kind: SourceKind,
        packet: Vec<u8>,
    },
    Vad {
        kind: SourceKind,
        speaking: bool,
        at_ms: i64,
    },
    /// The person has been talking for a while; repeats as they go on.
    Talking,
    Lost(SourceKind),
    Silent(SourceKind),
}

type Frame = Vec<f32>;

struct Channel {
    kind: SourceKind,
    resampler: Option<To16k>,
    /// Resampled audio waiting for a whole echo canceller frame.
    resampled: Vec<f32>,
    frame: Vec<f32>,
    vad: Box<dyn Vad>,
    vad_pending: Vec<f32>,
    voiced: bool,
    voiced_frames: usize,
    speaking: bool,
    quiet_frames: usize,
    preroll: VecDeque<Frame>,
    encoder: Encoder,
    /// When audio last arrived.
    heard_ms: i64,
}

impl Channel {
    fn new(kind: SourceKind, vad: Box<dyn Vad>) -> Result<Self, String> {
        let mut encoder = Encoder::new(FRAME_SAMPLE_RATE_HZ, Channels::Mono, Application::Voip)
            .map_err(|e| e.to_string())?;
        encoder
            .set_bitrate(Bitrate::Bits(BITRATE))
            .map_err(|e| e.to_string())?;
        Ok(Self {
            kind,
            resampler: None,
            resampled: Vec::new(),
            frame: Vec::with_capacity(OPUS_FRAME),
            vad,
            vad_pending: Vec::new(),
            voiced: false,
            voiced_frames: 0,
            speaking: false,
            quiet_frames: 0,
            preroll: VecDeque::new(),
            encoder,
            heard_ms: 0,
        })
    }

    fn encode(&mut self, frame: &[f32], out: &mut Vec<Output>) {
        if let Ok(packet) = self.encoder.encode_vec_float(frame, MAX_PACKET) {
            out.push(Output::Packet {
                kind: self.kind,
                packet,
            });
        }
    }

    /// Ends a speech whose source went quiet without delivering silence, with the usual padding.
    fn end_stalled(&mut self, at_ms: i64, out: &mut Vec<Output>) {
        if !self.speaking || at_ms - self.heard_ms < STALLED_MS {
            return;
        }
        self.frame.clear();
        self.vad_pending.clear();
        let silence = vec![0.0; OPUS_FRAME];
        for _ in self.quiet_frames..HANGOVER_FRAMES {
            self.encode(&silence, out);
        }
        self.voiced = false;
        self.speaking = false;
        out.push(Output::Vad {
            kind: self.kind,
            speaking: false,
            at_ms,
        });
    }

    /// One 20 ms frame through the detector and the gate.
    fn gate(&mut self, frame: Frame, at_ms: i64, out: &mut Vec<Output>) {
        self.vad_pending.extend_from_slice(&frame);
        while self.vad_pending.len() >= VAD_WINDOW {
            let mut window = [0.0; VAD_WINDOW];
            window.copy_from_slice(&self.vad_pending[..VAD_WINDOW]);
            self.vad_pending.drain(..VAD_WINDOW);
            let probability = self.vad.probability(&window);
            if probability >= SPEECH_STARTS {
                self.voiced = true;
            } else if probability < SPEECH_ENDS {
                self.voiced = false;
            }
        }
        if self.voiced && self.kind == SourceKind::Mic {
            self.voiced_frames += 1;
            if self.voiced_frames.is_multiple_of(TALKING_FRAMES) {
                out.push(Output::Talking);
            }
        } else {
            self.voiced_frames = 0;
        }
        if self.voiced {
            self.quiet_frames = 0;
            if !self.speaking {
                self.speaking = true;
                out.push(Output::Vad {
                    kind: self.kind,
                    speaking: true,
                    at_ms,
                });
                for earlier in std::mem::take(&mut self.preroll) {
                    self.encode(&earlier, out);
                }
            }
            self.encode(&frame, out);
        } else if self.speaking {
            self.encode(&frame, out);
            self.quiet_frames += 1;
            if self.quiet_frames >= HANGOVER_FRAMES {
                self.speaking = false;
                out.push(Output::Vad {
                    kind: self.kind,
                    speaking: false,
                    at_ms,
                });
            }
        } else {
            self.preroll.push_back(frame);
            if self.preroll.len() > PREROLL_FRAMES {
                self.preroll.pop_front();
            }
        }
    }
}

pub struct Pipeline {
    echo: Box<dyn EchoCanceller>,
    channels: Vec<Channel>,
    /// Ignis's own audio not yet given to the echo canceller.
    played: VecDeque<f32>,
    /// True where the system audio includes what Ignis plays (Windows loopback; the macOS tap
    /// leaves this process out). The other side is then not heard while Ignis speaks.
    system_hears_ignis: bool,
    mute_system_until: i64,
}

impl Pipeline {
    /// One channel per source, each with its own detector.
    pub fn new(
        sources: Vec<(SourceKind, Box<dyn Vad>)>,
        echo: Box<dyn EchoCanceller>,
    ) -> Result<Self, String> {
        let channels = sources
            .into_iter()
            .map(|(kind, vad)| Channel::new(kind, vad))
            .collect::<Result<_, _>>()?;
        Ok(Self {
            echo,
            channels,
            played: VecDeque::new(),
            system_hears_ignis: cfg!(windows),
            mute_system_until: 0,
        })
    }

    /// What Ignis plays is reference for the echo canceller: mixed into the system's where there
    /// is one, on its own otherwise.
    fn played(&mut self, samples: Vec<f32>, at_ms: i64) {
        if self.system_hears_ignis && samples.iter().any(|s| s.abs() > 1e-4) {
            self.mute_system_until = at_ms + PLAYBACK_TAIL_MS;
        }
        self.played.extend(samples);
        let keep = if self.channels.iter().any(|c| c.kind == SourceKind::System) {
            MIX_LIMIT
        } else {
            0
        };
        while self.played.len() >= keep + ECHO_FRAME {
            let block: Vec<f32> = self.played.drain(..ECHO_FRAME).collect();
            self.echo.render(&block);
        }
    }

    /// Call a few times a second, so that a source which stopped delivering is not left speaking.
    pub fn tick(&mut self, at_ms: i64, out: &mut Vec<Output>) {
        for channel in &mut self.channels {
            channel.end_stalled(at_ms, out);
        }
    }

    /// `at_ms`: milliseconds since capture started.
    pub fn process(&mut self, message: SourceMessage, at_ms: i64, out: &mut Vec<Output>) {
        let (kind, sample_rate, mut samples) = match message {
            SourceMessage::Audio {
                kind,
                sample_rate,
                samples,
            } => (kind, sample_rate, samples),
            SourceMessage::Played(samples) => {
                self.played(samples, at_ms);
                return;
            }
            SourceMessage::Lost(kind) => {
                out.push(Output::Lost(kind));
                return;
            }
            SourceMessage::Silent(kind) => {
                out.push(Output::Silent(kind));
                return;
            }
        };
        if kind == SourceKind::System && at_ms < self.mute_system_until {
            samples.fill(0.0);
        }
        let Self {
            echo,
            channels,
            played,
            ..
        } = self;
        let Some(channel) = channels.iter_mut().find(|c| c.kind == kind) else {
            return;
        };
        channel.heard_ms = at_ms;
        if channel
            .resampler
            .as_ref()
            .is_none_or(|r| r.input_rate() != sample_rate)
        {
            channel.resampler = To16k::new(sample_rate).ok();
        }
        let Some(resampler) = &mut channel.resampler else {
            return;
        };
        resampler.push(&samples, &mut channel.resampled);

        let whole = channel.resampled.len() / ECHO_FRAME * ECHO_FRAME;
        let mut ready: Vec<f32> = channel.resampled.drain(..whole).collect();
        for block in ready.chunks_exact_mut(ECHO_FRAME) {
            match kind {
                SourceKind::Mic => echo.capture(block),
                SourceKind::System => {
                    // The reference is what the speakers play: theirs and Ignis's.
                    let mut mixed = [0.0; ECHO_FRAME];
                    for (out, sample) in mixed.iter_mut().zip(block.iter()) {
                        *out = (sample + played.pop_front().unwrap_or(0.0)).clamp(-1.0, 1.0);
                    }
                    echo.render(&mixed);
                }
                // The desktop opens no room source: the array cancels its own echo.
                SourceKind::Room => {}
            }
        }
        for sample in ready {
            channel.frame.push(sample.clamp(-1.0, 1.0));
            if channel.frame.len() == OPUS_FRAME {
                let frame = std::mem::replace(&mut channel.frame, Vec::with_capacity(OPUS_FRAME));
                channel.gate(frame, at_ms, out);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::echo::PassThrough;

    /// Speech for the windows in the range, silence otherwise.
    struct Scripted {
        window: usize,
        speech: std::ops::Range<usize>,
    }

    impl Vad for Scripted {
        fn probability(&mut self, _window: &[f32; VAD_WINDOW]) -> f32 {
            let speech = self.speech.contains(&self.window);
            self.window += 1;
            if speech {
                0.9
            } else {
                0.0
            }
        }
    }

    fn run(speech: std::ops::Range<usize>, seconds: usize) -> Vec<Output> {
        let vad = Box::new(Scripted { window: 0, speech });
        let mut pipeline =
            Pipeline::new(vec![(SourceKind::Mic, vad)], Box::new(PassThrough)).unwrap();
        let mut out = Vec::new();
        for i in 0..seconds * 100 {
            let message = SourceMessage::Audio {
                kind: SourceKind::Mic,
                sample_rate: 48_000,
                samples: vec![0.1; 480],
            };
            pipeline.process(message, i as i64 * 10, &mut out);
        }
        out
    }

    #[test]
    fn silence_sends_nothing() {
        assert!(run(0..0, 3).is_empty());
    }

    #[test]
    fn speech_is_sent_with_padding_on_both_sides() {
        // Windows 50 to 80 are 1.6 s to 2.56 s.
        let out = run(50..81, 5);
        let marks: Vec<(bool, i64)> = out
            .iter()
            .filter_map(|o| match o {
                Output::Vad {
                    speaking, at_ms, ..
                } => Some((*speaking, *at_ms)),
                _ => None,
            })
            .collect();
        assert_eq!(marks.iter().map(|m| m.0).collect::<Vec<_>>(), [true, false]);
        assert!(matches!(out[0], Output::Vad { speaking: true, .. }));
        let packets = out
            .iter()
            .filter(|o| matches!(o, Output::Packet { .. }))
            .count();
        // About 48 frames of speech, 15 before and 40 after.
        assert!((100..=106).contains(&packets), "{packets} packets");
    }

    #[test]
    fn packets_are_20_ms_of_opus() {
        let out = run(0..usize::MAX, 1);
        let mut decoder = opus::Decoder::new(16_000, Channels::Mono).unwrap();
        let mut pcm = [0.0f32; 5760];
        let mut packets = 0;
        for output in out {
            if let Output::Packet { packet, .. } = output {
                assert_eq!(
                    decoder.decode_float(&packet, &mut pcm, false).unwrap(),
                    OPUS_FRAME
                );
                packets += 1;
            }
        }
        assert!((45..=50).contains(&packets), "{packets} packets");
    }

    #[test]
    fn a_source_that_stops_delivering_stops_speaking() {
        let vad = Box::new(Scripted {
            window: 0,
            speech: 0..usize::MAX,
        });
        let mut pipeline =
            Pipeline::new(vec![(SourceKind::System, vad)], Box::new(PassThrough)).unwrap();
        let mut out = Vec::new();
        for i in 0..50 {
            let message = SourceMessage::Audio {
                kind: SourceKind::System,
                sample_rate: 16_000,
                samples: vec![0.1; 160],
            };
            pipeline.process(message, i * 10, &mut out);
        }
        out.clear();
        pipeline.tick(600, &mut out);
        assert!(out.is_empty(), "too early");
        pipeline.tick(800, &mut out);
        assert_eq!(out.len(), HANGOVER_FRAMES + 1);
        assert!(matches!(
            out.last(),
            Some(Output::Vad {
                speaking: false,
                ..
            })
        ));
        out.clear();
        pipeline.tick(2_000, &mut out);
        assert!(out.is_empty());
    }

    /// Records what reaches the canceller as reference.
    #[derive(Clone, Default)]
    struct Rendered(std::sync::Arc<std::sync::Mutex<Vec<f32>>>);

    impl EchoCanceller for Rendered {
        fn render(&mut self, frame: &[f32]) {
            self.0.lock().unwrap().extend_from_slice(frame);
        }
        fn capture(&mut self, _frame: &mut [f32]) {}
        fn cancels_echo(&self) -> bool {
            true
        }
    }

    fn rendering(kind: SourceKind, hears_ignis: bool) -> (Pipeline, Rendered) {
        let rendered = Rendered::default();
        let vad = Box::new(Scripted {
            window: 0,
            speech: 0..0,
        });
        let mut pipeline = Pipeline::new(vec![(kind, vad)], Box::new(rendered.clone())).unwrap();
        pipeline.system_hears_ignis = hears_ignis;
        (pipeline, rendered)
    }

    fn system_audio() -> SourceMessage {
        SourceMessage::Audio {
            kind: SourceKind::System,
            sample_rate: 16_000,
            samples: vec![0.5; ECHO_FRAME],
        }
    }

    #[test]
    fn what_ignis_plays_is_the_echo_reference() {
        let (mut pipeline, rendered) = rendering(SourceKind::Mic, false);
        pipeline.process(SourceMessage::Played(vec![0.25; 400]), 0, &mut Vec::new());
        assert_eq!(*rendered.0.lock().unwrap(), vec![0.25; 2 * ECHO_FRAME]);
    }

    #[test]
    fn what_ignis_plays_is_mixed_into_the_system_reference() {
        let (mut pipeline, rendered) = rendering(SourceKind::System, false);
        let mut out = Vec::new();
        pipeline.process(SourceMessage::Played(vec![0.25; ECHO_FRAME]), 0, &mut out);
        assert!(rendered.0.lock().unwrap().is_empty());
        pipeline.process(system_audio(), 10, &mut out);
        assert_eq!(*rendered.0.lock().unwrap(), vec![0.75; ECHO_FRAME]);
    }

    #[test]
    fn system_audio_that_hears_ignis_is_muted_while_ignis_speaks() {
        for (hears, expected) in [(true, 0.0), (false, 0.5)] {
            let (mut pipeline, rendered) = rendering(SourceKind::System, hears);
            let mut out = Vec::new();
            // Silence from the output mutes nothing.
            pipeline.process(SourceMessage::Played(vec![0.0; 10]), 0, &mut out);
            assert_eq!(pipeline.mute_system_until, 0);
            pipeline.process(SourceMessage::Played(vec![0.1; 10]), 100, &mut out);
            pipeline.played.clear();
            pipeline.process(system_audio(), 200, &mut out);
            assert_eq!(rendered.0.lock().unwrap()[0], expected, "hears: {hears}");
            pipeline.process(system_audio(), 600, &mut out);
            assert_eq!(*rendered.0.lock().unwrap().last().unwrap(), 0.5);
        }
    }

    #[test]
    fn talking_is_told_after_a_while_and_again() {
        let out = run(0..usize::MAX, 1);
        let talking = out.iter().filter(|o| **o == Output::Talking).count();
        assert!((3..=5).contains(&talking), "{talking}");
        assert!(!run(0..0, 1).contains(&Output::Talking));
    }

    #[test]
    fn a_lost_device_is_reported() {
        let mut pipeline = Pipeline::new(Vec::new(), Box::new(PassThrough)).unwrap();
        let mut out = Vec::new();
        pipeline.process(SourceMessage::Lost(SourceKind::System), 0, &mut out);
        assert_eq!(out, [Output::Lost(SourceKind::System)]);
        out.clear();
        pipeline.process(SourceMessage::Silent(SourceKind::System), 0, &mut out);
        assert_eq!(out, [Output::Silent(SourceKind::System)]);
    }
}
