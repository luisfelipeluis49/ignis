//! Echo cancellation of the microphone, with the system audio as reference (10.4).

/// Samples in 10 ms at 16 kHz: the only frame length the canceller takes.
pub const ECHO_FRAME: usize = 160;

pub trait EchoCanceller: Send {
    /// What the speakers are playing.
    fn render(&mut self, frame: &[f32]);
    /// The microphone, cleaned in place.
    fn capture(&mut self, frame: &mut [f32]);
    /// False when the microphone passes through unchanged: the person should use headphones.
    fn cancels_echo(&self) -> bool;
}

pub struct PassThrough;

impl EchoCanceller for PassThrough {
    fn render(&mut self, _frame: &[f32]) {}
    fn capture(&mut self, _frame: &mut [f32]) {}
    fn cancels_echo(&self) -> bool {
        false
    }
}

#[cfg(all(feature = "aec", not(windows)))]
mod webrtc {
    use webrtc_audio_processing::config::EchoCanceller as Aec;
    use webrtc_audio_processing::{Config, Processor};

    use super::{EchoCanceller, ECHO_FRAME};

    /// WebRTC's AEC3.
    pub struct WebRtcEcho {
        processor: Processor,
    }

    impl WebRtcEcho {
        pub fn new() -> Option<Self> {
            let processor = Processor::new(16_000).ok()?;
            processor.set_config(Config {
                echo_canceller: Some(Aec::default()),
                ..Config::default()
            });
            Some(Self { processor })
        }
    }

    impl EchoCanceller for WebRtcEcho {
        fn render(&mut self, frame: &[f32]) {
            if frame.len() == ECHO_FRAME {
                let _ = self.processor.analyze_render_frame([frame]);
            }
        }

        fn capture(&mut self, frame: &mut [f32]) {
            if frame.len() == ECHO_FRAME {
                let _ = self.processor.process_capture_frame([frame]);
            }
        }

        fn cancels_echo(&self) -> bool {
            true
        }
    }
}

#[cfg(all(feature = "aec", not(windows)))]
pub use webrtc::WebRtcEcho;

/// WebRTC where it is built, otherwise pass-through.
pub fn default_echo_canceller() -> Box<dyn EchoCanceller> {
    #[cfg(all(feature = "aec", not(windows)))]
    if let Some(echo) = WebRtcEcho::new() {
        return Box::new(echo);
    }
    Box::new(PassThrough)
}
