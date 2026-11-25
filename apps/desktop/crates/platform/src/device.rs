//! Real devices through `cpal`: the default microphone, and the system's output captured as
//! loopback (WASAPI on Windows; a Core Audio process tap on macOS, which cpal 0.18 supports from
//! macOS 14.6). A device is touched only by `open`, and released when the stream is dropped.

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{Device, ErrorKind, FromSample, Sample, SampleFormat, SizedSample, Stream};

use crate::{AudioSink, AudioSource, CaptureError, SourceKind};

/// The default microphone.
#[derive(Default)]
pub struct MicSource {
    stream: Option<Stream>,
}

impl MicSource {
    pub fn new() -> Self {
        Self::default()
    }
}

impl AudioSource for MicSource {
    fn kind(&self) -> SourceKind {
        SourceKind::Mic
    }

    fn open(&mut self, sink: AudioSink) -> Result<(), CaptureError> {
        self.close();
        let device = cpal::default_host()
            .default_input_device()
            .ok_or(CaptureError::NoDevice)?;
        let config = device.default_input_config().map_err(backend)?;
        self.stream = Some(build(&device, config, sink)?);
        Ok(())
    }

    fn play(&mut self) -> Result<(), CaptureError> {
        let stream = self.stream.as_ref().ok_or(CaptureError::NoDevice)?;
        stream.play().map_err(backend)
    }

    fn close(&mut self) {
        self.stream = None;
    }
}

/// What an output device plays, which includes the far end of a call. Not available on Linux.
pub struct SystemSource {
    device_id: Option<String>,
    stream: Option<Stream>,
}

impl SystemSource {
    /// `device_id`: the output device the call app uses ([`crate::OutputChoice`]), or `None` for
    /// the default output device.
    pub fn new(device_id: Option<String>) -> Self {
        Self {
            device_id,
            stream: None,
        }
    }

    fn output_device(&self) -> Result<Device, CaptureError> {
        let host = cpal::default_host();
        let wanted = self.device_id.as_deref().and_then(|id| {
            host.output_devices()
                .ok()?
                .find(|device| device.id().is_ok_and(|found| found.id() == id))
        });
        wanted
            .or_else(|| host.default_output_device())
            .ok_or(CaptureError::NoDevice)
    }
}

impl AudioSource for SystemSource {
    fn kind(&self) -> SourceKind {
        SourceKind::System
    }

    fn open(&mut self, sink: AudioSink) -> Result<(), CaptureError> {
        self.close();
        if !cfg!(any(windows, target_os = "macos")) {
            return Err(CaptureError::Unsupported(
                "system audio is captured on Windows and macOS only",
            ));
        }
        let device = self.output_device()?;
        // cpal opens a macOS device that also has inputs as an ordinary input, not as loopback:
        // that would send a microphone labelled as system audio.
        if cfg!(target_os = "macos") && device.supports_input() {
            return Err(CaptureError::Unsupported(
                "the output device also has inputs; its audio cannot be captured as loopback",
            ));
        }
        let config = device.default_output_config().map_err(backend)?;
        self.stream = Some(build(&device, config, sink)?);
        Ok(())
    }

    fn play(&mut self) -> Result<(), CaptureError> {
        let stream = self.stream.as_ref().ok_or(CaptureError::NoDevice)?;
        stream.play().map_err(backend)
    }

    fn close(&mut self) {
        self.stream = None;
    }
}

/// The id of the default output device, comparable with [`crate::CallApp::output_device`].
pub fn default_output_device_id() -> Option<String> {
    let device = cpal::default_host().default_output_device()?;
    Some(device.id().ok()?.id().to_owned())
}

fn backend(error: cpal::Error) -> CaptureError {
    match error.kind() {
        ErrorKind::PermissionDenied => CaptureError::PermissionDenied,
        ErrorKind::DeviceNotAvailable => CaptureError::NoDevice,
        _ => CaptureError::Backend(error.to_string()),
    }
}

fn build(
    device: &Device,
    config: cpal::SupportedStreamConfig,
    sink: AudioSink,
) -> Result<Stream, CaptureError> {
    match config.sample_format() {
        SampleFormat::F32 => typed::<f32>(device, config.into(), sink),
        SampleFormat::I16 => typed::<i16>(device, config.into(), sink),
        SampleFormat::U16 => typed::<u16>(device, config.into(), sink),
        SampleFormat::I32 => typed::<i32>(device, config.into(), sink),
        SampleFormat::I24 => typed::<cpal::I24>(device, config.into(), sink),
        _ => Err(CaptureError::Unsupported("sample format of the device")),
    }
}

fn typed<T>(
    device: &Device,
    config: cpal::StreamConfig,
    sink: AudioSink,
) -> Result<Stream, CaptureError>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    let channels = usize::from(config.channels.max(1));
    let rate = config.sample_rate;
    let errors = sink.clone();
    device
        .build_input_stream(
            config,
            move |data: &[T], _| {
                let mono = data
                    .chunks_exact(channels)
                    .map(|frame| {
                        frame.iter().map(|s| f32::from_sample(*s)).sum::<f32>() / channels as f32
                    })
                    .collect();
                sink.push(rate, mono);
            },
            move |error: cpal::Error| {
                // Overruns and automatic device changes leave the stream running.
                if !matches!(
                    error.kind(),
                    ErrorKind::Xrun | ErrorKind::RealtimeDenied | ErrorKind::DeviceChanged
                ) {
                    errors.lost();
                }
            },
            None,
        )
        .map_err(backend)
}
