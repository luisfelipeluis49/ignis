use std::ffi::CStr;
use std::mem::size_of;
use std::ptr::{addr_of, null, NonNull};
use std::thread;
use std::time::{Duration, Instant};

use objc2::rc::Retained;
use objc2_core_audio::{
    kAudioAggregateDeviceIsPrivateKey, kAudioAggregateDeviceIsStackedKey,
    kAudioAggregateDeviceNameKey, kAudioAggregateDeviceTapAutoStartKey,
    kAudioAggregateDeviceTapListKey, kAudioAggregateDeviceUIDKey, kAudioDevicePermissionsError,
    kAudioDevicePropertyDeviceUID, kAudioDevicePropertyStreamFormat, kAudioDevicePropertyStreams,
    kAudioHardwarePropertyDevices, kAudioHardwarePropertyProcessObjectList,
    kAudioHardwarePropertyTranslatePIDToProcessObject, kAudioObjectPropertyElementMain,
    kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyScopeInput,
    kAudioObjectPropertyScopeOutput, kAudioObjectSystemObject, kAudioObjectUnknown,
    kAudioProcessPropertyBundleID, kAudioProcessPropertyDevices,
    kAudioProcessPropertyIsRunningOutput, kAudioProcessPropertyPID,
    kAudioSubTapDriftCompensationKey, kAudioSubTapUIDKey, kAudioTapPropertyDescription,
    AudioObjectGetPropertyData, AudioObjectID, AudioObjectPropertyAddress,
    AudioObjectSetPropertyData, CATapDescription,
};
use objc2_core_audio_types::AudioStreamBasicDescription;
use objc2_core_foundation::{CFArray, CFBoolean, CFDictionary, CFRetained, CFString, CFType};
use objc2_foundation::{NSArray, NSNumber};

use crate::macos::{ids, number, string};
use crate::tap::{Description, Format};
use crate::{CallAppKind, CaptureError};

const SYSTEM_OBJECT: AudioObjectID = kAudioObjectSystemObject as AudioObjectID;
/// A new aggregate device may take a moment to show its input stream.
const READY: Duration = Duration::from_secs(2);

/// A private aggregate device whose only input is the tap. No sub-device: an output device with
/// inputs (a headset) would bring its microphone with it.
pub(super) fn aggregate_description(
    uid: &str,
    tap_uid: &str,
) -> CFRetained<CFDictionary<CFString, CFType>> {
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
pub(super) fn input_format(aggregate: AudioObjectID) -> Result<Format, CaptureError> {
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

pub(super) fn wait_for_input(aggregate: AudioObjectID) -> Result<Format, CaptureError> {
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
pub(super) fn device_with_uid(uid: &str) -> Option<(AudioObjectID, String)> {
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
pub(super) fn own_process_object() -> Option<AudioObjectID> {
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
pub(super) fn exclude_process(
    tap: AudioObjectID,
    process: AudioObjectID,
) -> Result<(), CaptureError> {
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
pub(super) fn call_app_playing(device: Option<AudioObjectID>) -> bool {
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

pub(super) fn check(status: i32, what: &str) -> Result<(), CaptureError> {
    match status {
        0 => Ok(()),
        status if status == kAudioDevicePermissionsError => Err(CaptureError::PermissionDenied),
        status => Err(CaptureError::Backend(format!("{what}: OSStatus {status}"))),
    }
}
