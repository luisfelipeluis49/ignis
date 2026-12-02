use std::ffi::c_void;
use std::ptr::{addr_of, NonNull};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

use objc2::rc::Retained;
use objc2::AnyThread;
use objc2_core_audio::{
    kAudioObjectUnknown, kAudioTapPropertyUID, AudioDeviceCreateIOProcID,
    AudioDeviceDestroyIOProcID, AudioDeviceIOProcID, AudioDeviceStart, AudioDeviceStop,
    AudioHardwareCreateAggregateDevice, AudioHardwareCreateProcessTap,
    AudioHardwareDestroyAggregateDevice, AudioHardwareDestroyProcessTap, AudioObjectID,
    CATapDescription, CATapMuteBehavior,
};
use objc2_core_audio_types::{AudioBuffer, AudioBufferList, AudioTimeStamp};
use objc2_foundation::{NSArray, NSInteger, NSNumber, NSString};

use super::probe::{aggregate_description, check, own_process_object, wait_for_input};
use crate::macos::string;
use crate::tap::{Buffer, Gate, TapOps};
use crate::{AudioSink, CaptureError};

/// The Core Audio objects of one tap. [`Chain`] decides the order of the calls.
pub(super) struct CoreAudio {
    sink: Option<AudioSink>,
    /// The tapped output device and its UID.
    pub(super) device: Option<(AudioObjectID, String)>,
    pub(super) tap: AudioObjectID,
    tap_uid: String,
    /// This process's object, if the tap was made without it.
    pub(super) excluded: Option<AudioObjectID>,
    pub(super) aggregate: AudioObjectID,
    io_proc: AudioDeviceIOProcID,
    /// The IOProc's client data: kept alive for as long as the IOProc is registered.
    gate: Option<Arc<Gate>>,
}

impl CoreAudio {
    pub(super) fn new(sink: AudioSink, device: Option<(AudioObjectID, String)>) -> Self {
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

    pub(super) fn gate(&self) -> Result<Arc<Gate>, CaptureError> {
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
