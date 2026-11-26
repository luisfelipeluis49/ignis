//! Which call app is using the microphone (F1), and which output device it plays on (10.4).
//! Detection only reads the operating system's session list: it opens no audio device.

use std::collections::VecDeque;
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::thread::{self, JoinHandle};
use std::time::Duration;

/// The apps of F1. A browser counts: Google Meet runs in one, and the operating system does not
/// say which page holds the microphone.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum CallAppKind {
    Zoom,
    Teams,
    Slack,
    WhatsApp,
    Browser,
}

impl CallAppKind {
    /// For the person (the offer to start, F1).
    pub fn name(self) -> &'static str {
        match self {
            Self::Zoom => "Zoom",
            Self::Teams => "Microsoft Teams",
            Self::Slack => "Slack",
            Self::WhatsApp => "WhatsApp",
            Self::Browser => "your browser",
        }
    }

    /// From a Windows executable name (`zoom.exe`) or a macOS bundle id (`us.zoom.xos`).
    pub fn from_process(name: &str) -> Option<Self> {
        let name = name.to_ascii_lowercase();
        let name = name.strip_suffix(".exe").unwrap_or(&name);
        let exact = match name {
            "zoom" | "cpthost" => Some(Self::Zoom),
            "teams" | "ms-teams" | "msteams" => Some(Self::Teams),
            "slack" => Some(Self::Slack),
            "whatsapp" | "whatsapp.root" => Some(Self::WhatsApp),
            "chrome" | "msedge" | "firefox" | "brave" | "opera" | "arc" => Some(Self::Browser),
            _ => None,
        };
        // Bundle ids, and their helper processes (`com.google.Chrome.helper`).
        const BUNDLES: [(&str, CallAppKind); 12] = [
            ("us.zoom.", CallAppKind::Zoom),
            ("com.microsoft.teams", CallAppKind::Teams),
            ("com.tinyspeck.slackmacgap", CallAppKind::Slack),
            ("net.whatsapp.", CallAppKind::WhatsApp),
            ("com.google.chrome", CallAppKind::Browser),
            ("com.microsoft.edgemac", CallAppKind::Browser),
            ("org.mozilla.", CallAppKind::Browser),
            ("com.brave.browser", CallAppKind::Browser),
            ("com.operasoftware.opera", CallAppKind::Browser),
            ("company.thebrowser.", CallAppKind::Browser),
            ("com.apple.safari", CallAppKind::Browser),
            ("com.apple.webkit.gpu", CallAppKind::Browser),
        ];
        exact.or_else(|| {
            BUNDLES
                .iter()
                .find(|(prefix, _)| name.starts_with(prefix))
                .map(|(_, kind)| *kind)
        })
    }
}

/// A call app that holds the microphone now.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CallApp {
    pub kind: CallAppKind,
    pub process_id: u32,
    /// The output device it plays on, when the operating system says; comparable with
    /// [`crate::default_output_device_id`].
    pub output_device: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DetectError(pub String);

impl std::fmt::Display for DetectError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "call detection failed: {}", self.0)
    }
}

impl std::error::Error for DetectError {}

pub trait CallDetector: Send {
    /// The call apps using the microphone now, never this process.
    fn poll(&mut self) -> Result<Vec<CallApp>, DetectError>;
}

/// Answers from a script; the last answer repeats.
#[derive(Default)]
pub struct FakeCallDetector {
    answers: VecDeque<Vec<CallApp>>,
}

impl FakeCallDetector {
    pub fn new(answers: impl IntoIterator<Item = Vec<CallApp>>) -> Self {
        Self {
            answers: answers.into_iter().collect(),
        }
    }
}

impl CallDetector for FakeCallDetector {
    fn poll(&mut self) -> Result<Vec<CallApp>, DetectError> {
        if self.answers.len() > 1 {
            Ok(self.answers.pop_front().unwrap_or_default())
        } else {
            Ok(self.answers.front().cloned().unwrap_or_default())
        }
    }
}

/// Where to capture system audio, given the call app (10.4: follow it, warn otherwise).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OutputChoice {
    /// For [`crate::SystemSource::new`]; `None` is the default output device.
    pub device_id: Option<String>,
    /// The operating system did not say where the call plays: if it is not the default device,
    /// the other side is missed. The person should be told.
    pub warn: bool,
}

pub fn output_choice(app: Option<&CallApp>) -> OutputChoice {
    let device_id = app.and_then(|app| app.output_device.clone());
    OutputChoice {
        warn: device_id.is_none(),
        device_id,
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CallEvent {
    /// Offer to start (F1). Never start by itself.
    Started(CallApp),
    /// The call app plays on another device than before: a running capture may be missing it.
    OutputChanged(CallApp),
    /// No call app holds the microphone any more: a stop trigger (F1).
    Ended,
}

/// Turns polls into events. A call ends only after several empty polls in a row, so that an app
/// that reopens its stream does not stop a session.
pub struct CallMonitor {
    current: Option<CallApp>,
    empty_polls: u32,
    polls_to_end: u32,
}

impl CallMonitor {
    pub fn new(polls_to_end: u32) -> Self {
        Self {
            current: None,
            empty_polls: 0,
            polls_to_end: polls_to_end.max(1),
        }
    }

    pub fn observe(&mut self, apps: &[CallApp]) -> Option<CallEvent> {
        // Keep following the same app; otherwise take a dedicated app before a browser.
        let found = self
            .current
            .as_ref()
            .and_then(|current| apps.iter().find(|app| app.kind == current.kind))
            .or_else(|| apps.iter().find(|app| app.kind != CallAppKind::Browser))
            .or_else(|| apps.first());
        let Some(app) = found else {
            self.current.as_ref()?;
            self.empty_polls += 1;
            if self.empty_polls < self.polls_to_end {
                return None;
            }
            self.current = None;
            return Some(CallEvent::Ended);
        };
        self.empty_polls = 0;
        let before = self.current.replace(app.clone());
        match before {
            None => Some(CallEvent::Started(app.clone())),
            Some(before) if before.output_device != app.output_device => {
                Some(CallEvent::OutputChanged(app.clone()))
            }
            Some(_) => None,
        }
    }
}

/// Polls a detector on its own thread until dropped.
pub struct CallWatcher {
    stop: Option<Sender<()>>,
    thread: Option<JoinHandle<()>>,
}

impl CallWatcher {
    pub fn spawn(
        mut detector: Box<dyn CallDetector>,
        interval: Duration,
        mut on_event: impl FnMut(CallEvent) + Send + 'static,
    ) -> Self {
        let (stop, stopped) = channel::<()>();
        let thread = thread::spawn(move || {
            let mut monitor = CallMonitor::new(3);
            loop {
                // A failed poll says nothing about the call: it is not counted.
                if let Ok(apps) = detector.poll() {
                    if let Some(event) = monitor.observe(&apps) {
                        on_event(event);
                    }
                }
                if stopped.recv_timeout(interval) != Err(RecvTimeoutError::Timeout) {
                    return;
                }
            }
        });
        Self {
            stop: Some(stop),
            thread: Some(thread),
        }
    }
}

impl Drop for CallWatcher {
    fn drop(&mut self) {
        self.stop.take();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(kind: CallAppKind, output: Option<&str>) -> CallApp {
        CallApp {
            kind,
            process_id: 7,
            output_device: output.map(str::to_owned),
        }
    }

    #[test]
    fn process_names() {
        for (name, kind) in [
            ("Zoom.exe", CallAppKind::Zoom),
            ("us.zoom.xos", CallAppKind::Zoom),
            ("ms-teams.exe", CallAppKind::Teams),
            ("com.microsoft.teams2", CallAppKind::Teams),
            ("slack.exe", CallAppKind::Slack),
            ("net.whatsapp.WhatsApp", CallAppKind::WhatsApp),
            ("com.google.Chrome.helper", CallAppKind::Browser),
            ("msedge.exe", CallAppKind::Browser),
        ] {
            assert_eq!(CallAppKind::from_process(name), Some(kind), "{name}");
        }
        assert_eq!(CallAppKind::from_process("spotify.exe"), None);
        assert_eq!(CallAppKind::from_process("ignis.exe"), None);
    }

    #[test]
    fn a_call_starts_changes_output_and_ends() {
        let mut monitor = CallMonitor::new(2);
        assert_eq!(monitor.observe(&[]), None);
        let zoom = app(CallAppKind::Zoom, Some("a"));
        assert_eq!(
            monitor.observe(std::slice::from_ref(&zoom)),
            Some(CallEvent::Started(zoom.clone()))
        );
        assert_eq!(monitor.observe(std::slice::from_ref(&zoom)), None);
        let moved = app(CallAppKind::Zoom, Some("b"));
        assert_eq!(
            monitor.observe(std::slice::from_ref(&moved)),
            Some(CallEvent::OutputChanged(moved.clone()))
        );
        assert_eq!(monitor.observe(&[]), None);
        assert_eq!(monitor.observe(std::slice::from_ref(&moved)), None);
        assert_eq!(monitor.observe(&[]), None);
        assert_eq!(monitor.observe(&[]), Some(CallEvent::Ended));
        assert_eq!(monitor.observe(&[]), None);
    }

    #[test]
    fn output_is_followed_or_warned_about() {
        let known = app(CallAppKind::Teams, Some("headset"));
        assert_eq!(
            output_choice(Some(&known)),
            OutputChoice {
                device_id: Some("headset".into()),
                warn: false
            }
        );
        assert!(output_choice(Some(&app(CallAppKind::Teams, None))).warn);
        assert!(output_choice(None).warn);
    }

    #[test]
    fn the_watcher_reports_the_fake_detector() {
        let zoom = app(CallAppKind::Zoom, None);
        let detector = FakeCallDetector::new([vec![zoom.clone()], vec![]]);
        let (seen, events) = channel();
        let watcher = CallWatcher::spawn(Box::new(detector), Duration::from_millis(2), move |e| {
            let _ = seen.send(e);
        });
        let wait = Duration::from_secs(2);
        assert_eq!(events.recv_timeout(wait), Ok(CallEvent::Started(zoom)));
        assert_eq!(events.recv_timeout(wait), Ok(CallEvent::Ended));
        drop(watcher);
    }
}
