//! Voice activity detection: Silero VAD v6.2.1 on ONNX Runtime, in this process (10.4), so that
//! only speech is sent. The model is `../models/silero_vad.onnx` (MIT, `LICENSE.silero-vad`),
//! unchanged from github.com/snakers4/silero-vad at tag v6.2.1,
//! `src/silero_vad/data/silero_vad.onnx`, SHA-256
//! `1a153a22f4509e292a94e67d6f9b85e8deb25b4988682b7e174c65279d8788e3`.

use std::sync::OnceLock;

use ort::environment::Environment;
use ort::session::Session;
use ort::value::Tensor;

/// Samples of 16 kHz audio the detector judges at a time (32 ms).
pub const VAD_WINDOW: usize = 512;
/// Samples of the previous window the model needs in front of each one, as Silero's own wrapper
/// feeds it (`utils_vad.py`, `OnnxWrapper`).
const CONTEXT: usize = 64;
const STATE: usize = 2 * 128;
const MODEL: &[u8] = include_bytes!("../models/silero_vad.onnx");

/// Judges consecutive windows of one source: the probability that the window is speech.
pub trait Vad: Send {
    fn probability(&mut self, window: &[f32; VAD_WINDOW]) -> f32;
}

fn environment() -> Result<&'static Environment, String> {
    static ENVIRONMENT: OnceLock<Result<Environment, String>> = OnceLock::new();
    ENVIRONMENT
        .get_or_init(|| {
            ort::init()
                .with_telemetry(false)
                .build()
                .map_err(|error| error.to_string())
        })
        .as_ref()
        .map_err(Clone::clone)
}

pub struct SileroVad {
    session: Session,
    state: Vec<f32>,
    context: [f32; CONTEXT],
}

impl SileroVad {
    pub fn new() -> Result<Self, String> {
        let session = Session::builder(environment()?)
            .map_err(|e| e.to_string())?
            .with_intra_threads(1)
            .map_err(|e| e.to_string())?
            .with_inter_threads(1)
            .map_err(|e| e.to_string())?
            .commit_from_memory(MODEL)
            .map_err(|e| e.to_string())?;
        Ok(Self {
            session,
            state: vec![0.0; STATE],
            context: [0.0; CONTEXT],
        })
    }

    fn run(&mut self, window: &[f32; VAD_WINDOW]) -> ort::Result<f32> {
        let mut input = Vec::with_capacity(CONTEXT + VAD_WINDOW);
        input.extend_from_slice(&self.context);
        input.extend_from_slice(window);
        self.context
            .copy_from_slice(&window[VAD_WINDOW - CONTEXT..]);
        let input = Tensor::from_array(([1usize, CONTEXT + VAD_WINDOW], input))?;
        let state = Tensor::from_array(([2usize, 1, 128], self.state.clone()))?;
        let rate = Tensor::from_array(([0usize; 0], vec![16_000i64]))?;
        let outputs = self.session.run(ort::inputs![
            "input" => input,
            "state" => state,
            "sr" => rate,
        ])?;
        let (_, next) = outputs["stateN"].try_extract_tensor::<f32>()?;
        self.state.copy_from_slice(next);
        let (_, probability) = outputs["output"].try_extract_tensor::<f32>()?;
        Ok(probability[0])
    }
}

impl Vad for SileroVad {
    /// A failing model counts as speech: the session is on, and losing what was said is worse
    /// than sending a silence.
    fn probability(&mut self, window: &[f32; VAD_WINDOW]) -> f32 {
        self.run(window).unwrap_or(1.0)
    }
}
