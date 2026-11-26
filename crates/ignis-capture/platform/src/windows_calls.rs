//! Windows: the Core Audio session list (`IAudioSessionManager2`). An active session on a capture
//! endpoint is a process using a microphone; its active sessions on render endpoints say where it
//! plays. Type-checked from Linux only: never linked or run.

use std::collections::HashMap;

use windows::core::{Interface, PWSTR};
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::Media::Audio::{
    eCapture, eRender, AudioSessionStateActive, EDataFlow, IAudioSessionControl2,
    IAudioSessionManager2, IMMDeviceEnumerator, MMDeviceEnumerator, DEVICE_STATE_ACTIVE,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED,
};
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};

use crate::{CallApp, CallAppKind, CallDetector, DetectError};

#[derive(Default)]
pub(crate) struct WindowsCallDetector;

impl WindowsCallDetector {
    pub(crate) fn new() -> Self {
        Self
    }
}

impl CallDetector for WindowsCallDetector {
    fn poll(&mut self) -> Result<Vec<CallApp>, DetectError> {
        let own = std::process::id();
        let capturing = active_sessions(eCapture).map_err(failed)?;
        // Call apps spawn helpers, so the playing process is matched by app, not by process id.
        let playing = active_sessions(eRender).map_err(failed)?;
        let mut outputs: HashMap<CallAppKind, String> = HashMap::new();
        for session in playing {
            if let Some(kind) = app_of(session.process_id) {
                outputs.entry(kind).or_insert(session.device_id);
            }
        }
        let mut apps: Vec<CallApp> = Vec::new();
        for session in capturing {
            if session.process_id == own {
                continue;
            }
            let Some(kind) = app_of(session.process_id) else {
                continue;
            };
            if apps.iter().all(|app| app.kind != kind) {
                apps.push(CallApp {
                    kind,
                    process_id: session.process_id,
                    output_device: outputs.get(&kind).cloned(),
                });
            }
        }
        Ok(apps)
    }
}

fn failed(error: windows::core::Error) -> DetectError {
    DetectError(format!("HRESULT {:#010x}", error.code().0))
}

struct ActiveSession {
    process_id: u32,
    device_id: String,
}

fn active_sessions(flow: EDataFlow) -> windows::core::Result<Vec<ActiveSession>> {
    let mut sessions = Vec::new();
    // SAFETY: plain COM calls on interfaces this function owns. A thread already initialised in
    // another mode answers with an error that leaves COM usable, so the result is not needed.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let devices = enumerator.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE)?;
        for index in 0..devices.GetCount()? {
            let device = devices.Item(index)?;
            let id = device.GetId()?;
            let device_id = id.to_string().unwrap_or_default();
            CoTaskMemFree(Some(id.0 as *const _));
            let manager: IAudioSessionManager2 = device.Activate(CLSCTX_ALL, None)?;
            let list = manager.GetSessionEnumerator()?;
            for number in 0..list.GetCount()? {
                let control: IAudioSessionControl2 = list.GetSession(number)?.cast()?;
                if control.GetState()? != AudioSessionStateActive {
                    continue;
                }
                // Fails for sessions shared by several processes: those are not call apps.
                let Ok(process_id) = control.GetProcessId() else {
                    continue;
                };
                sessions.push(ActiveSession {
                    process_id,
                    device_id: device_id.clone(),
                });
            }
        }
    }
    Ok(sessions)
}

fn app_of(process_id: u32) -> Option<CallAppKind> {
    let mut buffer = [0u16; 1024];
    let mut length = buffer.len() as u32;
    // SAFETY: the handle is closed below, and the buffer is as long as `length` says.
    let queried = unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process_id).ok()?;
        let queried = QueryFullProcessImageNameW(
            process,
            PROCESS_NAME_WIN32,
            PWSTR(buffer.as_mut_ptr()),
            &mut length,
        );
        let _ = CloseHandle(process);
        queried
    };
    queried.ok()?;
    let path = String::from_utf16_lossy(&buffer[..length as usize]);
    CallAppKind::from_process(path.rsplit('\\').next()?)
}
