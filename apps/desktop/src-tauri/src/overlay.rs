//! The card window: private cards above every other application, without taking the keyboard from
//! the call. It is excluded from screen capture where the system allows that (tauri.conf.json,
//! `contentProtected`).
//!
//! Showing and hiding is native on macOS and Windows, because `Window::show` can activate the
//! window there. Only this file does it, so that the two stay consistent.

use tauri::{LogicalSize, Monitor, PhysicalPosition, WebviewWindow};

pub const WIDTH: f64 = 340.0;
const MIN_HEIGHT: f64 = 60.0;
const MAX_HEIGHT: f64 = 620.0;
/// From the top right corner of the screen's work area, in logical pixels.
const MARGIN: f64 = 16.0;

/// Once, on the main thread, before the first card.
pub fn prepare(window: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    with_ns_window(window, |ns| {
        use objc2_app_kit::{NSStatusWindowLevel, NSWindowCollectionBehavior};
        // Every Space, and over another application's full screen.
        ns.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::FullScreenAuxiliary,
        );
        ns.setLevel(NSStatusWindowLevel);
    });
    #[cfg(not(target_os = "macos"))]
    let _ = window;
}

/// Shows the window at `height` logical pixels on `screen`, or hides it for a height of 0. Main
/// thread only.
pub fn show(window: &WebviewWindow, height: f64, screen: Option<Monitor>) {
    if height <= 0.0 || !height.is_finite() {
        return hide(window);
    }
    let _ = window.set_size(LogicalSize::new(
        WIDTH,
        height.clamp(MIN_HEIGHT, MAX_HEIGHT),
    ));
    if let Some(screen) = screen {
        let scale = screen.scale_factor();
        let area = screen.work_area();
        let x = f64::from(area.position.x) + f64::from(area.size.width) - (WIDTH + MARGIN) * scale;
        let y = f64::from(area.position.y) + MARGIN * scale;
        let _ = window.set_position(PhysicalPosition::new(x, y));
    }
    raise(window);
}

#[cfg(target_os = "macos")]
fn with_ns_window(window: &WebviewWindow, work: impl FnOnce(&objc2_app_kit::NSWindow)) {
    let Ok(pointer) = window.ns_window() else {
        return;
    };
    // SAFETY: Tauri gives the NSWindow of a live window, and the callers are on the main thread.
    if let Some(ns) = unsafe { pointer.cast::<objc2_app_kit::NSWindow>().as_ref() } {
        work(ns);
    }
}

#[cfg(target_os = "macos")]
fn raise(window: &WebviewWindow) {
    // In front of the active application, without becoming it.
    with_ns_window(window, |ns| ns.orderFrontRegardless());
}

#[cfg(target_os = "macos")]
pub fn hide(window: &WebviewWindow) {
    with_ns_window(window, |ns| ns.orderOut(None));
}

#[cfg(windows)]
mod user32 {
    use std::ffi::c_void;

    pub const TOPMOST: isize = -1;
    pub const NO_SIZE: u32 = 0x0001;
    pub const NO_MOVE: u32 = 0x0002;
    pub const NO_ACTIVATE: u32 = 0x0010;
    pub const SHOW: u32 = 0x0040;
    pub const HIDE: u32 = 0x0080;

    #[link(name = "user32")]
    extern "system" {
        pub fn SetWindowPos(
            window: *mut c_void,
            after: isize,
            x: i32,
            y: i32,
            width: i32,
            height: i32,
            flags: u32,
        ) -> i32;
    }
}

#[cfg(windows)]
fn position(window: &WebviewWindow, flags: u32) {
    let Ok(handle) = window.hwnd() else {
        return;
    };
    let flags = flags | user32::NO_SIZE | user32::NO_MOVE | user32::NO_ACTIVATE;
    // SAFETY: the handle of a live window; no pointer is passed besides it.
    unsafe {
        user32::SetWindowPos(handle.0.cast(), user32::TOPMOST, 0, 0, 0, 0, flags);
    }
}

#[cfg(windows)]
fn raise(window: &WebviewWindow) {
    position(window, user32::SHOW);
}

#[cfg(windows)]
pub fn hide(window: &WebviewWindow) {
    position(window, user32::HIDE);
}

#[cfg(not(any(target_os = "macos", windows)))]
fn raise(window: &WebviewWindow) {
    let _ = window.show();
}

#[cfg(not(any(target_os = "macos", windows)))]
pub fn hide(window: &WebviewWindow) {
    let _ = window.hide();
}
