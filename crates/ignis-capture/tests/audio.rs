//! The real detector and echo canceller.

use ignis_capture::{SileroVad, Vad, VAD_WINDOW};

fn speech_windows(samples: &[f32]) -> (usize, usize) {
    let mut vad = SileroVad::new().expect("the detector");
    let mut speech = 0;
    let mut total = 0;
    for chunk in samples.chunks_exact(VAD_WINDOW) {
        let mut window = [0.0; VAD_WINDOW];
        window.copy_from_slice(chunk);
        total += 1;
        if vad.probability(&window) >= 0.5 {
            speech += 1;
        }
    }
    (speech, total)
}

/// White noise from a fixed seed.
fn noise(length: usize, level: f32) -> Vec<f32> {
    let mut state = 0x2545_f491u32;
    (0..length)
        .map(|_| {
            state ^= state << 13;
            state ^= state >> 17;
            state ^= state << 5;
            (state as f32 / u32::MAX as f32 - 0.5) * 2.0 * level
        })
        .collect()
}

#[test]
fn silero_hears_no_speech_in_silence_or_hiss() {
    assert_eq!(speech_windows(&vec![0.0; 16_000 * 2]).0, 0);
    assert_eq!(speech_windows(&noise(16_000 * 2, 0.01)).0, 0);
}

/// `IGNIS_SPEECH_WAV`: any speech file; check.sh synthesises one. Skipped without it.
#[test]
fn silero_hears_speech() {
    let Ok(path) = std::env::var("IGNIS_SPEECH_WAV") else {
        eprintln!("skipped: IGNIS_SPEECH_WAV is not set");
        return;
    };
    let mut reader = hound::WavReader::open(path).unwrap();
    let rate = reader.spec().sample_rate;
    let samples: Vec<f32> = reader
        .samples::<i16>()
        .map(|s| f32::from(s.unwrap()) / 32_768.0)
        .collect();
    let mut at_16k = Vec::new();
    ignis_capture::To16k::new(rate)
        .unwrap()
        .push(&samples, &mut at_16k);
    let (speech, total) = speech_windows(&at_16k);
    assert!(speech * 2 > total, "{speech} of {total} windows");
}

#[cfg(all(feature = "aec", not(windows)))]
#[test]
fn the_echo_of_the_system_audio_is_removed_from_the_microphone() {
    use ignis_capture::{EchoCanceller, WebRtcEcho, ECHO_FRAME};

    const SECONDS: usize = 8;
    const DELAY: usize = 16_000 / 50;
    let far = noise(16_000 * SECONDS, 0.3);
    let mut echo = WebRtcEcho::new().expect("the canceller");
    let (mut before, mut after) = (0.0f64, 0.0f64);
    for start in (0..far.len()).step_by(ECHO_FRAME) {
        echo.render(&far[start..start + ECHO_FRAME]);
        // The microphone hears the speakers 20 ms later, quieter.
        let mut mic: Vec<f32> = (start..start + ECHO_FRAME)
            .map(|i| i.checked_sub(DELAY).map_or(0.0, |j| far[j] * 0.5))
            .collect();
        let power = |frame: &[f32]| frame.iter().map(|s| f64::from(s * s)).sum::<f64>();
        let heard = power(&mic);
        echo.capture(&mut mic);
        // Judged once the canceller has had time to adapt.
        if start >= 16_000 * (SECONDS - 2) {
            before += heard;
            after += power(&mic);
        }
    }
    assert!(after < before * 0.1, "echo left: {:.3}", after / before);
}
