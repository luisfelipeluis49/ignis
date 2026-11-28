//! macOS system audio (10.4): a private Core Audio process tap (macOS 14.2) inside a private
//! aggregate device that has the tap and no sub-device, read by an IOProc. With a chosen output
//! device, what is played to that device is tapped; otherwise everything the system plays. The
//! person still hears the call (the tap does not mute). Headsets work: their microphone is not
//! part of the aggregate device.
//!
//! The order of creation and destruction, the gate to the sink and the conversion are in
//! `tap.rs`. Type-checked from Linux only: never linked or run.
//!
//! References for the sequence of calls (no code copied): Apple, "Capturing system audio with
//! Core Audio taps"; insidegui/AudioCap (BSD-2-Clause); makeusabrew/audiotee (MIT); cpal's
//! loopback (Apache-2.0), including its tap auto-start.

use std::ffi::{c_void, CStr};
use std::mem::size_of;
use std::ptr::{addr_of, null, NonNull};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use objc2::rc::Retained;
use objc2::AnyThread;
use objc2_core_audio::{
    kAudioAggregateDeviceIsPrivateKey, kAudioAggregateDeviceIsStackedKey,
    kAudioAggregateDeviceNameKey, kAudioAggregateDeviceTapAutoStartKey,
    kAudioAggregateDeviceTapListKey, kAudioAggregateDeviceUIDKey, kAudioDevicePermissionsError,
    kAudioDevicePropertyDeviceIsAlive, kAudioDevicePropertyDeviceUID,
    kAudioDevicePropertyStreamFormat, kAudioDevicePropertyStreams, kAudioHardwarePropertyDevices,
    kAudioHardwarePropertyProcessObjectList, kAudioHardwarePropertyTranslatePIDToProcessObject,
    kAudioObjectPropertyElementMain, kAudioObjectPropertyScopeGlobal,
    kAudioObjectPropertyScopeInput, kAudioObjectPropertyScopeOutput, kAudioObjectSystemObject,
    kAudioObjectUnknown, kAudioProcessPropertyBundleID, kAudioProcessPropertyDevices,
    kAudioProcessPropertyIsRunningOutput, kAudioProcessPropertyPID,
    kAudioSubTapDriftCompensationKey, kAudioSubTapUIDKey, kAudioTapPropertyDescription,
    kAudioTapPropertyUID, AudioDeviceCreateIOProcID, AudioDeviceDestroyIOProcID,
    AudioDeviceIOProcID, AudioDeviceStart, AudioDeviceStop, AudioHardwareCreateAggregateDevice,
    AudioHardwareCreateProcessTap, AudioHardwareDestroyAggregateDevice,
    AudioHardwareDestroyProcessTap, AudioObjectGetPropertyData, AudioObjectID,
    AudioObjectPropertyAddress, AudioObjectSetPropertyData, CATapDescription, CATapMuteBehavior,
};
use objc2_core_audio_types::{
    kAudioFormatFlagIsBigEndian, kAudioFormatFlagIsFloat, kAudioFormatFlagIsNonInterleaved,
    kAudioFormatFlagIsSignedInteger, kAudioFormatLinearPCM,
    kLinearPCMFormatFlagsSampleFractionMask, AudioBuffer, AudioBufferList,
    AudioStreamBasicDescription, AudioTimeStamp,
};
use objc2_core_foundation::{CFArray, CFBoolean, CFDictionary, CFRetained, CFString, CFType};
use objc2_foundation::{NSArray, NSInteger, NSNumber, NSString};

use crate::macos::{ids, number, string};
use crate::tap::{
    self, Buffer, Chain, Description, Format, Gate, OwnExclusion, SilenceWatch, TapOps,
};
use crate::{AudioSink, AudioSource, CallAppKind, CaptureError, SourceKind};

const _: () = {
    assert!(kAudioFormatLinearPCM == tap::FORMAT_LINEAR_PCM);
    assert!(kAudioFormatFlagIsFloat == tap::FLAG_FLOAT);
    assert!(kAudioFormatFlagIsBigEndian == tap::FLAG_BIG_ENDIAN);
    assert!(kAudioFormatFlagIsSignedInteger == tap::FLAG_SIGNED_INTEGER);
    assert!(kAudioFormatFlagIsNonInterleaved == tap::FLAG_NON_INTERLEAVED);
    assert!(kLinearPCMFormatFlagsSampleFractionMask == tap::FLAG_FRACTION_MASK);
};

const SYSTEM_OBJECT: AudioObjectID = kAudioObjectSystemObject as AudioObjectID;
/// How often the format, the devices and the silence are looked at while capturing.
const WATCH: Duration = Duration::from_millis(500);
/// How often spare buffers are made and this process is kept out of the tap.
const TICK: Duration = Duration::from_millis(50);
/// Looks in a row at a format that cannot be read before the source counts as lost.
const UNREADABLE: u32 = 4;
/// A new aggregate device may take a moment to show its input stream.
const READY: Duration = Duration::from_secs(2);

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

/// The Core Audio objects of one tap. [`Chain`] decides the order of the calls.
struct CoreAudio {
    sink: Option<AudioSink>,
    /// The tapped output device and its UID.
    device: Option<(AudioObjectID, String)>,
    tap: AudioObjectID,
    tap_uid: String,
    /// This process's object, if the tap was made without it.
    excluded: Option<AudioObjectID>,
    aggregate: AudioObjectID,
    io_proc: AudioDeviceIOProcID,
    /// The IOProc's client data: kept alive for as long as the IOProc is registered.
    gate: Option<Arc<Gate>>,
}

impl CoreAudio {
    fn new(sink: AudioSink, device: Option<(AudioObjectID, String)>) -> Self {
        Self {
            sink: Some(sink),
            device,
            tap: kAudioObjectUnknown,
            tap_uid: String::new(),
            excluded: None,
            aggregate: kAudioObjectUnknown,
            io_proc: None,
            gate: None,
        }
    }

    fn gate(&self) -> Result<Arc<Gate>, CaptureError> {
        self.gate.clone().ok_or(CaptureError::NoDevice)
    }
}

impl TapOps for CoreAudio {
    fn create_tap(&mut self) -> Result<(), CaptureError> {
        // Ignis's own sound is never "the other side". This process may not be a process
        // object yet: `play` and its watch exclude it once it is.
        self.excluded = own_process_object();
        let own: Vec<Retained<NSNumber>> =
            self.excluded.into_iter().map(NSNumber::new_u32).collect();
        let excluded = NSArray::from_retained_slice(&own);
        // SAFETY: plain initialisers and setters of CATapDescription with objects that live
        // across the calls.
        let description = unsafe {
            let description = match &self.device {
                Some((_, uid)) => CATapDescription::initExcludingProcesses_andDeviceUID_withStream(
                    CATapDescription::alloc(),
                    &excluded,
                    &NSString::from_str(uid),
                    0 as NSInteger,
                ),
                None => CATapDescription::initMonoGlobalTapButExcludeProcesses(
                    CATapDescription::alloc(),
                    &excluded,
                ),
            };
            description.setName(&NSString::from_str("Ignis system audio"));
            // Seen by this process only, and gone with it.
            description.setPrivate(true);
            // The person keeps hearing the call.
            description.setMuteBehavior(CATapMuteBehavior::Unmuted);
            description
        };
        let mut tap = kAudioObjectUnknown;
        // SAFETY: the description and the out pointer live across the call.
        let status = unsafe { AudioHardwareCreateProcessTap(Some(&description), &mut tap) };
        check(status, "create the process tap")?;
        // As the created tap reports it (Apple's sample), not as the description says.
        let Some(uid) = string(tap, kAudioTapPropertyUID) else {
            // The chain does not know of a tap whose creation failed: destroy it here.
            // SAFETY: the id just returned by the create call.
            unsafe { AudioHardwareDestroyProcessTap(tap) };
            return Err(CaptureError::Backend("the tap has no UID".into()));
        };
        self.tap = tap;
        self.tap_uid = uid;
        Ok(())
    }

    fn create_aggregate(&mut self) -> Result<(), CaptureError> {
        static INSTANCE: AtomicU32 = AtomicU32::new(0);
        // Unique, also against a device left by a process that crashed.
        let uid = format!(
            "com.ignistalks.ignis.tap.{}.{}.{}",
            std::process::id(),
            INSTANCE.fetch_add(1, Ordering::Relaxed),
            self.tap_uid
        );
        let description = aggregate_description(&uid, &self.tap_uid);
        let mut aggregate = kAudioObjectUnknown;
        // SAFETY: the keys are those of AudioHardware.h with values of their documented types;
        // the out pointer lives across the call.
        let status = unsafe {
            AudioHardwareCreateAggregateDevice(
                description.as_opaque(),
                NonNull::from(&mut aggregate),
            )
        };
        check(status, "create the aggregate device")?;
        let format = wait_for_input(aggregate).and_then(|format| {
            let sink = self.sink.take().ok_or(CaptureError::NoDevice)?;
            self.gate = Some(Arc::new(Gate::new(sink, format)));
            Ok(())
        });
        if let Err(error) = format {
            // The chain does not know of a device whose creation failed: destroy it here.
            // SAFETY: the id just returned by the create call.
            unsafe { AudioHardwareDestroyAggregateDevice(aggregate) };
            return Err(error);
        }
        self.aggregate = aggregate;
        Ok(())
    }

    fn create_io_proc(&mut self) -> Result<(), CaptureError> {
        let gate = self.gate()?;
        let client = Arc::as_ptr(&gate).cast_mut().cast::<c_void>();
        let mut io_proc: AudioDeviceIOProcID = None;
        // SAFETY: `io_proc_callback` has the signature of AudioDeviceIOProc; `client` points to
        // the gate that `self` holds until the IOProc is destroyed.
        let status = unsafe {
            AudioDeviceCreateIOProcID(
                self.aggregate,
                Some(io_proc_callback),
                client,
                NonNull::from(&mut io_proc),
            )
        };
        check(status, "register the audio callback")?;
        self.io_proc = io_proc;
        Ok(())
    }

    fn start(&mut self) -> Result<(), CaptureError> {
        // SAFETY: the device and the IOProc id made above. The first start of an app asks the
        // person for the System Audio Recording permission.
        let status = unsafe { AudioDeviceStart(self.aggregate, self.io_proc) };
        check(status, "start the capture")
    }

    fn stop(&mut self) {
        // SAFETY: the device and IOProc that were started.
        unsafe { AudioDeviceStop(self.aggregate, self.io_proc) };
    }

    fn destroy_io_proc(&mut self) {
        // SAFETY: the IOProc registered on this device.
        let status = unsafe { AudioDeviceDestroyIOProcID(self.aggregate, self.io_proc) };
        self.io_proc = None;
        if status != 0 {
            // Core Audio may still call it: its client data must outlive us. The gate is shut,
            // so it holds no sink.
            std::mem::forget(self.gate.clone());
        }
    }

    fn destroy_aggregate(&mut self) {
        // SAFETY: the aggregate device made above.
        unsafe { AudioHardwareDestroyAggregateDevice(self.aggregate) };
        self.aggregate = kAudioObjectUnknown;
    }

    fn destroy_tap(&mut self) {
        // SAFETY: the tap made above.
        unsafe { AudioHardwareDestroyProcessTap(self.tap) };
        self.tap = kAudioObjectUnknown;
    }
}

/// The audio callback. Runs on Core Audio's thread: no panics, no waiting.
unsafe extern "C-unwind" fn io_proc_callback(
    _device: AudioObjectID,
    _now: NonNull<AudioTimeStamp>,
    input: NonNull<AudioBufferList>,
    _input_time: NonNull<AudioTimeStamp>,
    _output: NonNull<AudioBufferList>,
    _output_time: NonNull<AudioTimeStamp>,
    client: *mut c_void,
) -> i32 {
    // SAFETY: `client` is the gate given at registration, alive while registered.
    let Some(gate) = (unsafe { client.cast::<Gate>().as_ref() }) else {
        return 0;
    };
    let list = input.as_ptr();
    // SAFETY: an AudioBufferList holds `mNumberBuffers` buffers, although it is declared with
    // one; it is valid for the duration of the callback.
    let buffers = unsafe {
        std::slice::from_raw_parts(
            addr_of!((*list).mBuffers).cast::<AudioBuffer>(),
            (*list).mNumberBuffers as usize,
        )
    };
    // No collection: this thread must not allocate.
    let filled = buffers.iter().filter(|buffer| !buffer.mData.is_null());
    gate.deliver(filled.map(|buffer| Buffer {
        channels: buffer.mNumberChannels,
        // SAFETY: `mData` holds `mDataByteSize` bytes during the callback.
        bytes: unsafe {
            std::slice::from_raw_parts(buffer.mData.cast::<u8>(), buffer.mDataByteSize as usize)
        },
    }));
    0
}

/// A private aggregate device whose only input is the tap. No sub-device: an output device with
/// inputs (a headset) would bring its microphone with it.
fn aggregate_description(uid: &str, tap_uid: &str) -> CFRetained<CFDictionary<CFString, CFType>> {
    let key = |key: &CStr| CFString::from_str(&key.to_string_lossy());
    let yes: &CFType = CFBoolean::new(true).as_ref();
    let no: &CFType = CFBoolean::new(false).as_ref();

    let (uid_key, drift_key) = (
        key(kAudioSubTapUIDKey),
        key(kAudioSubTapDriftCompensationKey),
    );
    let tap_uid = CFString::from_str(tap_uid);
    let tap = CFDictionary::<CFString, CFType>::from_slices(
        &[&*uid_key, &*drift_key],
        &[(*tap_uid).as_ref(), yes],
    );
    let taps = CFArray::from_objects(&[&*tap]);

    let keys = [
        key(kAudioAggregateDeviceNameKey),
        key(kAudioAggregateDeviceUIDKey),
        key(kAudioAggregateDeviceIsPrivateKey),
        key(kAudioAggregateDeviceIsStackedKey),
        key(kAudioAggregateDeviceTapListKey),
        key(kAudioAggregateDeviceTapAutoStartKey),
    ];
    let name = CFString::from_str("Ignis system audio");
    let uid = CFString::from_str(uid);
    let keys: Vec<&CFString> = keys.iter().map(|key| &**key).collect();
    CFDictionary::<CFString, CFType>::from_slices(
        &keys,
        &[
            (*name).as_ref(),
            (*uid).as_ref(),
            yes,
            no,
            (*taps).as_ref(),
            yes,
        ],
    )
}

/// The format the IOProc receives: that of the aggregate device's one input stream.
fn input_format(aggregate: AudioObjectID) -> Result<Format, CaptureError> {
    let mut address = AudioObjectPropertyAddress {
        mSelector: kAudioDevicePropertyStreamFormat,
        mScope: kAudioObjectPropertyScopeInput,
        mElement: kAudioObjectPropertyElementMain,
    };
    let mut value = AudioStreamBasicDescription {
        mSampleRate: 0.0,
        mFormatID: 0,
        mFormatFlags: 0,
        mBytesPerPacket: 0,
        mFramesPerPacket: 0,
        mBytesPerFrame: 0,
        mChannelsPerFrame: 0,
        mBitsPerChannel: 0,
        mReserved: 0,
    };
    let mut size = size_of::<AudioStreamBasicDescription>() as u32;
    // SAFETY: `value` is `size` bytes; the address and size live across the call.
    let status = unsafe {
        AudioObjectGetPropertyData(
            aggregate,
            NonNull::from(&mut address),
            0,
            null(),
            NonNull::from(&mut size),
            NonNull::from(&mut value).cast(),
        )
    };
    check(status, "read the tap's format")?;
    Format::from_description(Description {
        sample_rate: value.mSampleRate,
        format_id: value.mFormatID,
        flags: value.mFormatFlags,
        bytes_per_frame: value.mBytesPerFrame,
        channels: value.mChannelsPerFrame,
        bits: value.mBitsPerChannel,
    })
}

fn wait_for_input(aggregate: AudioObjectID) -> Result<Format, CaptureError> {
    let deadline = Instant::now() + READY;
    loop {
        let streams = ids(
            aggregate,
            kAudioDevicePropertyStreams,
            kAudioObjectPropertyScopeInput,
        )
        .map_or(0, |streams| streams.len());
        // More than the tap's stream would be something else sent as system audio.
        if streams > 1 {
            return Err(CaptureError::Unsupported(
                "the tap device has more than one input stream",
            ));
        }
        let format = input_format(aggregate);
        if (streams == 1 && format.is_ok()) || Instant::now() >= deadline {
            return match streams {
                1 => format,
                _ => Err(CaptureError::NoDevice),
            };
        }
        thread::sleep(Duration::from_millis(20));
    }
}

/// The output device with this UID, if it is there.
fn device_with_uid(uid: &str) -> Option<(AudioObjectID, String)> {
    ids(
        SYSTEM_OBJECT,
        kAudioHardwarePropertyDevices,
        kAudioObjectPropertyScopeGlobal,
    )?
    .into_iter()
    .find(|device| string(*device, kAudioDevicePropertyDeviceUID).as_deref() == Some(uid))
    .map(|device| (device, uid.to_owned()))
}

/// This process as a Core Audio process object, if it is one.
fn own_process_object() -> Option<AudioObjectID> {
    let mut address = AudioObjectPropertyAddress {
        mSelector: kAudioHardwarePropertyTranslatePIDToProcessObject,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain,
    };
    // `pid_t`, the property's qualifier.
    let pid = std::process::id() as i32;
    let mut object = kAudioObjectUnknown;
    let mut size = size_of::<AudioObjectID>() as u32;
    // SAFETY: the qualifier is 4 bytes, `object` is `size` bytes, and all live across the call.
    let status = unsafe {
        AudioObjectGetPropertyData(
            SYSTEM_OBJECT,
            NonNull::from(&mut address),
            size_of::<i32>() as u32,
            addr_of!(pid).cast(),
            NonNull::from(&mut size),
            NonNull::from(&mut object).cast(),
        )
    };
    (status == 0 && object != kAudioObjectUnknown).then_some(object)
}

/// Makes `process` the one process a running tap leaves out: reads the tap's description,
/// changes its list and sets it back, so the tap keeps its UID and scope. The calls are those of
/// Chromium's `catap_audio_input_stream.mm`.
fn exclude_process(tap: AudioObjectID, process: AudioObjectID) -> Result<(), CaptureError> {
    let mut address = AudioObjectPropertyAddress {
        mSelector: kAudioTapPropertyDescription,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain,
    };
    let mut value: *mut CATapDescription = std::ptr::null_mut();
    let mut size = size_of::<*mut CATapDescription>() as u32;
    // SAFETY: the property writes one object pointer into `value`, which is `size` bytes.
    let status = unsafe {
        AudioObjectGetPropertyData(
            tap,
            NonNull::from(&mut address),
            0,
            null(),
            NonNull::from(&mut size),
            NonNull::from(&mut value).cast(),
        )
    };
    check(status, "read the tap's description")?;
    // SAFETY: the object is returned with a reference that the caller owns.
    let description = unsafe { Retained::from_raw(value) }
        .ok_or_else(|| CaptureError::Backend("the tap has no description".into()))?;
    let excluded = NSArray::from_retained_slice(&[NSNumber::new_u32(process)]);
    // SAFETY: a setter of CATapDescription; the array lives across the call.
    unsafe { description.setProcesses(&excluded) };
    // SAFETY: `value` still points to the object that `description` holds; the call takes a
    // pointer to that pointer, and no ownership.
    let status = unsafe {
        AudioObjectSetPropertyData(
            tap,
            NonNull::from(&mut address),
            0,
            null(),
            size,
            NonNull::from(&mut value).cast(),
        )
    };
    check(status, "exclude Ignis from the tap")
}

/// Whether a call app is playing now (on `device`, when one is tapped).
fn call_app_playing(device: Option<AudioObjectID>) -> bool {
    let own = std::process::id();
    ids(
        SYSTEM_OBJECT,
        kAudioHardwarePropertyProcessObjectList,
        kAudioObjectPropertyScopeGlobal,
    )
    .unwrap_or_default()
    .into_iter()
    .any(|process| {
        number(process, kAudioProcessPropertyIsRunningOutput) == Some(1)
            && number(process, kAudioProcessPropertyPID) != Some(own)
            && string(process, kAudioProcessPropertyBundleID)
                .is_some_and(|bundle| CallAppKind::from_process(&bundle).is_some())
            && device.is_none_or(|device| {
                ids(
                    process,
                    kAudioProcessPropertyDevices,
                    kAudioObjectPropertyScopeOutput,
                )
                .is_some_and(|devices| devices.contains(&device))
            })
    })
}

fn check(status: i32, what: &str) -> Result<(), CaptureError> {
    match status {
        0 => Ok(()),
        status if status == kAudioDevicePermissionsError => Err(CaptureError::PermissionDenied),
        status => Err(CaptureError::Backend(format!("{what}: OSStatus {status}"))),
    }
}
