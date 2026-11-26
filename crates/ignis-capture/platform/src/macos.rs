//! macOS: Core Audio process objects (macOS 14.2 and later). A process whose input is running
//! holds a microphone; its output devices say where it plays. Type-checked from Linux only: never
//! linked or run.

use std::ffi::c_void;
use std::mem::size_of;
use std::ptr::{null, NonNull};

use objc2_core_audio::{
    kAudioDevicePropertyDeviceUID, kAudioHardwarePropertyProcessObjectList,
    kAudioObjectPropertyElementMain, kAudioObjectPropertyScopeGlobal,
    kAudioObjectPropertyScopeOutput, kAudioObjectSystemObject, kAudioProcessPropertyBundleID,
    kAudioProcessPropertyDevices, kAudioProcessPropertyIsRunningInput, kAudioProcessPropertyPID,
    AudioObjectGetPropertyData, AudioObjectGetPropertyDataSize, AudioObjectID,
    AudioObjectPropertyAddress, AudioObjectPropertyScope, AudioObjectPropertySelector,
};
use objc2_core_foundation::{CFRetained, CFString};

use crate::{CallApp, CallAppKind, CallDetector, DetectError};

#[derive(Default)]
pub(crate) struct MacCallDetector;

impl MacCallDetector {
    pub(crate) fn new() -> Self {
        Self
    }
}

impl CallDetector for MacCallDetector {
    fn poll(&mut self) -> Result<Vec<CallApp>, DetectError> {
        let own = std::process::id();
        let processes = ids(
            kAudioObjectSystemObject as AudioObjectID,
            kAudioHardwarePropertyProcessObjectList,
            kAudioObjectPropertyScopeGlobal,
        )
        .ok_or_else(|| DetectError("no process list (needs macOS 14.2)".into()))?;
        let mut apps: Vec<CallApp> = Vec::new();
        // Helpers play what their app captures, so the outputs of every process of an app count.
        let mut outputs: Vec<(CallAppKind, AudioObjectID)> = Vec::new();
        for process in processes {
            let Some(kind) = string(process, kAudioProcessPropertyBundleID)
                .and_then(|bundle| CallAppKind::from_process(&bundle))
            else {
                continue;
            };
            let devices = ids(
                process,
                kAudioProcessPropertyDevices,
                kAudioObjectPropertyScopeOutput,
            );
            if let Some(device) = devices.and_then(|devices| devices.first().copied()) {
                outputs.push((kind, device));
            }
            let pid = number(process, kAudioProcessPropertyPID).unwrap_or(0);
            let capturing = number(process, kAudioProcessPropertyIsRunningInput) == Some(1);
            if capturing && pid != own && apps.iter().all(|app| app.kind != kind) {
                apps.push(CallApp {
                    kind,
                    process_id: pid,
                    output_device: None,
                });
            }
        }
        for app in &mut apps {
            app.output_device = outputs
                .iter()
                .find(|(kind, _)| *kind == app.kind)
                .and_then(|(_, device)| string(*device, kAudioDevicePropertyDeviceUID));
        }
        Ok(apps)
    }
}

fn address(
    selector: AudioObjectPropertySelector,
    scope: AudioObjectPropertyScope,
) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress {
        mSelector: selector,
        mScope: scope,
        mElement: kAudioObjectPropertyElementMain,
    }
}

/// Reads at most `size` bytes of a property into `out`; returns the bytes written.
///
/// # Safety
/// `out` must be valid for `size` bytes.
unsafe fn read(
    object: AudioObjectID,
    selector: AudioObjectPropertySelector,
    scope: AudioObjectPropertyScope,
    out: NonNull<c_void>,
    mut size: u32,
) -> Option<u32> {
    let mut address = address(selector, scope);
    // SAFETY: the address and size live across the call; `out` is the caller's promise.
    let status = unsafe {
        AudioObjectGetPropertyData(
            object,
            NonNull::from(&mut address),
            0,
            null(),
            NonNull::from(&mut size),
            out,
        )
    };
    (status == 0).then_some(size)
}

pub(crate) fn ids(
    object: AudioObjectID,
    selector: AudioObjectPropertySelector,
    scope: AudioObjectPropertyScope,
) -> Option<Vec<AudioObjectID>> {
    let mut address = address(selector, scope);
    let mut size = 0u32;
    // SAFETY: the address and size live across the call.
    let status = unsafe {
        AudioObjectGetPropertyDataSize(
            object,
            NonNull::from(&mut address),
            0,
            null(),
            NonNull::from(&mut size),
        )
    };
    if status != 0 {
        return None;
    }
    let mut list: Vec<AudioObjectID> = vec![0; size as usize / size_of::<AudioObjectID>()];
    if list.is_empty() {
        return Some(list);
    }
    let out = NonNull::new(list.as_mut_ptr())?.cast();
    // SAFETY: `list` holds `size` bytes.
    let written = unsafe { read(object, selector, scope, out, size)? };
    list.truncate(written as usize / size_of::<AudioObjectID>());
    Some(list)
}

pub(crate) fn number(object: AudioObjectID, selector: AudioObjectPropertySelector) -> Option<u32> {
    let mut value = 0u32;
    let out = NonNull::from(&mut value).cast();
    // SAFETY: `value` is 4 bytes, which is what is asked for.
    unsafe { read(object, selector, kAudioObjectPropertyScopeGlobal, out, 4)? };
    Some(value)
}

pub(crate) fn string(
    object: AudioObjectID,
    selector: AudioObjectPropertySelector,
) -> Option<String> {
    let mut value: *mut CFString = std::ptr::null_mut();
    let out = NonNull::from(&mut value).cast();
    let size = size_of::<*mut CFString>() as u32;
    // SAFETY: these properties write one CFString pointer into `value`.
    unsafe { read(object, selector, kAudioObjectPropertyScopeGlobal, out, size)? };
    // SAFETY: the string is returned under the create rule: this takes over that reference.
    let value = unsafe { CFRetained::from_raw(NonNull::new(value)?) };
    Some(value.to_string())
}
