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
    let mut pipeline = Pipeline::new(vec![(SourceKind::Mic, vad)], Box::new(PassThrough)).unwrap();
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
