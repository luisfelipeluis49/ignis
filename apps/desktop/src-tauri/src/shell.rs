//! The Tauri side: commands, events, the floating panel and the tray indicator. Nothing here
//! logs, and the webview has no permission beyond capabilities/main.json.

use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;
use std::time::Duration;

use ignis_capture::platform::{default_call_detector, CallWatcher};
use ignis_capture::StopReason;
use ignis_contracts::{
    CardClearedPayload, Digest, ErrorBody, Me, MeUpdateRequest, NextMeeting, Report, ReportsPage,
    SharedTranscriptConsent, WordsPage,
};
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem};
use tauri::tray::{TrayIcon, TrayIconBuilder};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WindowEvent, Wry};

use crate::controller::{Controller, Servers, Sink};
use crate::engine::Desktop;
use crate::overlay;
use crate::settings::Marker;
use crate::ui::{
    error, names, CapturePhase, CardsRequest, EarRequest, FeedbackRequest, ReportRequest,
    ReportsRequest, ScreenSharingRequest, ShellStatus, SignInLinkRequest, SignInRequest,
    StartRequest, UiEvent, WordsRequest,
};
use crate::vault::Keychain;

const PANEL: &str = "main";
/// The card window (overlay.rs).
const CARDS: &str = "cards";
const CALL_POLL: Duration = Duration::from_secs(2);
const ICON_SIDE: u32 = 32;

type Shared = Arc<Controller>;

/// The controller's blocking work, off the UI thread.
async fn blocking<T: Send + 'static>(
    controller: State<'_, Shared>,
    work: impl FnOnce(Shared) -> T + Send + 'static,
) -> Result<T, ErrorBody> {
    let controller = controller.inner().clone();
    tauri::async_runtime::spawn_blocking(move || work(controller))
        .await
        .map_err(|_| error("internal"))
}

#[tauri::command]
async fn sign_in(controller: State<'_, Shared>, request: SignInRequest) -> Result<(), ErrorBody> {
    blocking(controller, move |c| c.sign_in(request)).await?
}

#[tauri::command]
async fn request_sign_in_link(
    controller: State<'_, Shared>,
    request: SignInLinkRequest,
) -> Result<(), ErrorBody> {
    blocking(controller, move |c| c.request_sign_in_link(request)).await?
}

#[tauri::command]
async fn get_me(controller: State<'_, Shared>) -> Result<Me, ErrorBody> {
    blocking(controller, |c| c.me()).await?
}

#[tauri::command]
async fn update_me(
    controller: State<'_, Shared>,
    request: MeUpdateRequest,
) -> Result<Me, ErrorBody> {
    blocking(controller, move |c| c.update_me(request)).await?
}

#[tauri::command]
async fn get_shared_transcript_consent(
    controller: State<'_, Shared>,
) -> Result<SharedTranscriptConsent, ErrorBody> {
    blocking(controller, |c| c.shared_transcript_consent()).await?
}

#[tauri::command]
async fn sign_out(controller: State<'_, Shared>) -> Result<(), ErrorBody> {
    blocking(controller, |c| c.sign_out()).await?
}

#[tauri::command]
async fn start_session(
    controller: State<'_, Shared>,
    request: StartRequest,
) -> Result<(), ErrorBody> {
    blocking(controller, move |c| c.start(request)).await?
}

#[tauri::command]
async fn start_practice(controller: State<'_, Shared>) -> Result<(), ErrorBody> {
    blocking(controller, |c| c.start_practice()).await?
}

#[tauri::command]
async fn set_say_asked_words(
    controller: State<'_, Shared>,
    request: EarRequest,
) -> Result<(), ErrorBody> {
    blocking(controller, move |c| c.set_say_asked_words(request)).await?
}

#[tauri::command]
async fn stop_session(controller: State<'_, Shared>) -> Result<(), ErrorBody> {
    blocking(controller, |c| c.stop(StopReason::User)).await
}

#[tauri::command]
async fn send_feedback(
    app: AppHandle,
    controller: State<'_, Shared>,
    request: FeedbackRequest,
) -> Result<(), ErrorBody> {
    // An answered card leaves the other window too.
    let cleared = CardClearedPayload {
        intervention_id: request.intervention_id.clone(),
    };
    let _ = app.emit(names::CARD_CLEARED, cleared);
    blocking(controller, move |c| c.feedback(request)).await?
}

#[tauri::command]
async fn get_words(
    controller: State<'_, Shared>,
    request: WordsRequest,
) -> Result<WordsPage, ErrorBody> {
    blocking(controller, move |c| c.words(request)).await?
}

#[tauri::command]
async fn get_reports(
    controller: State<'_, Shared>,
    request: ReportsRequest,
) -> Result<ReportsPage, ErrorBody> {
    blocking(controller, move |c| c.reports(request)).await?
}

#[tauri::command]
async fn get_report(
    controller: State<'_, Shared>,
    request: ReportRequest,
) -> Result<Report, ErrorBody> {
    blocking(controller, move |c| c.report(request)).await?
}

#[tauri::command]
async fn get_next_meeting(controller: State<'_, Shared>) -> Result<NextMeeting, ErrorBody> {
    blocking(controller, |c| c.next_meeting()).await?
}

#[tauri::command]
async fn get_digest(controller: State<'_, Shared>) -> Result<Digest, ErrorBody> {
    blocking(controller, |c| c.digest()).await?
}

#[tauri::command]
async fn get_status(controller: State<'_, Shared>) -> Result<ShellStatus, ErrorBody> {
    blocking(controller, |c| c.status()).await
}

#[tauri::command]
async fn set_screen_sharing(
    controller: State<'_, Shared>,
    request: ScreenSharingRequest,
) -> Result<(), ErrorBody> {
    blocking(controller, move |c| c.set_screen_sharing(request.on)).await
}

/// Not async: it runs on the main thread, which the window calls need.
#[tauri::command]
fn show_cards(app: AppHandle, request: CardsRequest) {
    let Some(window) = app.get_webview_window(CARDS) else {
        return;
    };
    // The screen the panel is on.
    let screen = app
        .get_webview_window(PANEL)
        .and_then(|panel| panel.current_monitor().ok().flatten())
        .or_else(|| window.primary_monitor().ok().flatten());
    // No card on a shared screen, whatever the card window asks for (D-135).
    let sharing = app.state::<Shared>().screen_sharing();
    let height = if sharing { 0.0 } else { request.height };
    overlay::show(&window, height, screen);
}

/// Queues events for the thread that talks to the webview and the tray.
struct Queue(Sender<UiEvent>);

impl Sink for Queue {
    fn emit(&self, event: UiEvent) {
        let _ = self.0.send(event);
    }
}

/// A grey ring while off, a filled green dot while on.
fn tray_image(on: bool) -> Image<'static> {
    let centre = (ICON_SIDE as f32 - 1.0) / 2.0;
    let colour: [u8; 3] = if on { [34, 170, 90] } else { [128, 128, 128] };
    let mut rgba = Vec::new();
    for y in 0..ICON_SIDE {
        for x in 0..ICON_SIDE {
            let from_centre = (x as f32 - centre).hypot(y as f32 - centre) / centre;
            let inside = from_centre <= 0.9 && (on || from_centre >= 0.6);
            rgba.extend_from_slice(&colour);
            rgba.push(if inside { 255 } else { 0 });
        }
    }
    Image::new_owned(rgba, ICON_SIDE, ICON_SIDE)
}

struct Tray {
    icon: TrayIcon,
    status: MenuItem<Wry>,
    stop: MenuItem<Wry>,
    sharing: CheckMenuItem<Wry>,
}

impl Tray {
    fn build(app: &AppHandle) -> tauri::Result<Self> {
        let status = MenuItem::with_id(app, "status", "Ignis is off", false, None::<&str>)?;
        let show = MenuItem::with_id(app, "show", "Show panel", true, None::<&str>)?;
        let stop = MenuItem::with_id(app, "stop", "Stop Ignis", false, None::<&str>)?;
        let quit = MenuItem::with_id(app, "quit", "Quit Ignis", true, None::<&str>)?;
        let sharing = CheckMenuItem::with_id(
            app,
            "sharing",
            "I'm sharing my screen (hide cards)",
            true,
            false,
            None::<&str>,
        )?;
        let menu = Menu::with_items(app, &[&status, &show, &sharing, &stop, &quit])?;
        let icon = TrayIconBuilder::with_id("ignis")
            .icon(tray_image(false))
            .tooltip("Ignis")
            .menu(&menu)
            .on_menu_event(|app, event| match event.id().as_ref() {
                "show" => show_panel(app, true),
                "sharing" => {
                    let controller = app.state::<Shared>().inner().clone();
                    thread::spawn(move || {
                        controller.set_screen_sharing(!controller.screen_sharing());
                    });
                }
                "stop" => {
                    let controller = app.state::<Shared>().inner().clone();
                    thread::spawn(move || controller.stop(StopReason::User));
                }
                // The exit handler stops the session before the process ends.
                "quit" => app.exit(0),
                _ => {}
            })
            .build(app)?;
        Ok(Self {
            icon,
            status,
            stop,
            sharing,
        })
    }

    /// The "Ignis on" indicator outside the panel (F1, 8.3). The title shows in the macOS menu
    /// bar; Windows shows the icon and the tooltip.
    fn show(&self, on: bool) {
        let label = if on { "Ignis on" } else { "Ignis" };
        let _ = self.icon.set_icon(Some(tray_image(on)));
        let _ = self.icon.set_tooltip(Some(label));
        let _ = self.icon.set_title(Some(if on { label } else { "" }));
        let _ = self
            .status
            .set_text(if on { "Ignis on" } else { "Ignis is off" });
        let _ = self.stop.set_enabled(on);
    }
}

/// Whether there is a tray to come back from once the panel is hidden.
struct HasTray(bool);

/// Without `focus`, a panel already on screen is left alone: `show` and `unminimize` can take the
/// keyboard (on macOS `show` makes the window key; on Windows restoring activates it).
fn show_panel(app: &AppHandle, focus: bool) {
    if let Some(window) = app.get_webview_window(PANEL) {
        let on_screen =
            window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(true);
        if !focus && on_screen {
            return;
        }
        let _ = window.unminimize();
        let _ = window.show();
        if focus {
            let _ = window.set_focus();
        }
    }
}

/// Passes the controller's events on, in order, until the app ends.
fn deliver(app: &AppHandle, tray: Option<Tray>, events: Receiver<UiEvent>) {
    let mut was_on = false;
    for event in events {
        // A failed emit has no one to tell; the webview asks for the status when it loads.
        let _ = match event {
            UiEvent::Capture(capture) => {
                let on = capture.phase != CapturePhase::Idle;
                if on != was_on {
                    was_on = on;
                    if let Some(tray) = &tray {
                        tray.show(on);
                    }
                    if let Some(window) = app.get_webview_window(PANEL) {
                        let _ = window.set_minimizable(!on);
                    }
                    if on {
                        show_panel(app, false);
                    } else if let Some(cards) = app.get_webview_window(CARDS) {
                        // No card outlives its session, whatever the card window does.
                        let _ = app.run_on_main_thread(move || overlay::hide(&cards));
                    }
                }
                app.emit(names::CAPTURE, capture)
            }
            UiEvent::Line(line) => app.emit(names::LINE, line),
            UiEvent::Error(failure) => app.emit(names::ERROR, failure),
            UiEvent::CallDetected(call) => {
                // The offer to start (F1), without taking the keyboard from the call.
                show_panel(app, false);
                app.emit(names::CALL_DETECTED, call)
            }
            UiEvent::CallEnded => app.emit(names::CALL_ENDED, ()),
            UiEvent::StoppedByPerson => app.emit(names::STOPPED_BY_PERSON, ()),
            // Cards never touch the panel: showing it could take the keyboard from the call app.
            // The card window shows them above everything (overlay.rs).
            UiEvent::Card(card) => app.emit(names::CARD, card),
            UiEvent::CardCleared(cleared) => app.emit(names::CARD_CLEARED, cleared),
            UiEvent::Suggestion(suggestion) => app.emit(names::SUGGESTION, suggestion),
            UiEvent::Speaking(speaking) => app.emit(names::SPEAKING, speaking),
            UiEvent::ScreenSharing(on) => {
                if let Some(tray) = &tray {
                    let _ = tray.sharing.set_checked(on);
                }
                if on {
                    if let Some(cards) = app.get_webview_window(CARDS) {
                        // At once, without waiting for the card window's own page.
                        let _ = app.run_on_main_thread(move || overlay::hide(&cards));
                    }
                }
                app.emit(names::SCREEN_SHARING, on)
            }
        };
    }
}

pub fn run() {
    let watcher: Arc<Mutex<Option<CallWatcher>>> = Arc::default();
    let watching = watcher.clone();
    let app = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            sign_in,
            sign_out,
            start_session,
            stop_session,
            get_status,
            send_feedback,
            get_words,
            get_reports,
            get_report,
            get_digest,
            get_next_meeting,
            start_practice,
            set_say_asked_words,
            request_sign_in_link,
            get_me,
            update_me,
            get_shared_transcript_consent,
            show_cards,
            set_screen_sharing
        ])
        .setup(move |app| {
            // macOS shows another application's full screen only to windows of an accessory
            // application: no Dock icon. The tray stays.
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            if let Some(cards) = app.get_webview_window(CARDS) {
                overlay::prepare(&cards);
            }
            let (queue, events) = channel();
            let controller = Controller::new(
                Box::new(Desktop),
                Box::new(Keychain),
                Box::new(Queue(queue)),
                app.package_info().version.to_string(),
                Box::new(Marker(app.path().app_config_dir().ok())),
                // Fixed at build time (infra/README.md): nothing at run time can change them.
                Servers::new(
                    option_env!("IGNIS_CLIENT_API_URL"),
                    option_env!("IGNIS_CLIENT_DIRECTORY_URL"),
                    option_env!("IGNIS_CLIENT_API_HOST_SUFFIXES"),
                ),
            );
            app.manage(controller.clone());
            // On Linux the tray library panics when libayatana-appindicator is missing.
            let handle = app.handle().clone();
            let tray = catch_unwind(AssertUnwindSafe(|| Tray::build(&handle)))
                .ok()
                .and_then(Result::ok);
            app.manage(HasTray(tray.is_some()));
            let handle = app.handle().clone();
            thread::spawn(move || deliver(&handle, tray, events));
            // None on Linux: the person starts by hand.
            if let Some(detector) = default_call_detector() {
                let seen = CallWatcher::spawn(detector, CALL_POLL, move |event| {
                    controller.on_call(event);
                });
                *watching.lock().unwrap_or_else(PoisonError::into_inner) = Some(seen);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            let WindowEvent::CloseRequested { api, .. } = event else {
                return;
            };
            api.prevent_close();
            if window.label() != PANEL {
                return;
            }
            // While Ignis is on, the panel and its badge stay up.
            if window.state::<Shared>().is_on() {
                return;
            }
            // Off: stay in the tray to offer the next call, or quit where there may be none.
            if window.state::<HasTray>().0 && cfg!(not(target_os = "linux")) {
                let _ = window.hide();
            } else {
                window.app_handle().exit(0);
            }
        })
        .build(tauri::generate_context!())
        .expect("Ignis could not start");

    app.run(move |app, event| match event {
        RunEvent::Exit => {
            // Waits: the devices are released and the server is told before the process ends.
            if let Some(controller) = app.try_state::<Shared>() {
                controller.stop(StopReason::AppClosing);
            }
            drop(
                watcher
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .take(),
            );
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show_panel(app, true),
        _ => {}
    });
}
