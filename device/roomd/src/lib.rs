//! The room device service (`AGENTS.md` F15, F1, 8.3, 10.6). The audio pipeline, Opus and the
//! socket are `ignis-capture`'s, so that nothing can be sent before the server accepts a session or
//! after it stops. The hardware is behind the ports of [`ports`]; only fakes exist so far.
//!
//! Privacy rules (8.2): the only file written is the device's token; no audio or transcript is
//! written or logged. Log lines are fixed words and error codes.

pub mod audio;
pub mod auth;
pub mod config;
pub mod fake;
pub mod light;
pub mod notify;
pub mod ports;
pub mod service;

/// One line in the journal. Never given anything anyone said, a secret or a token.
pub(crate) fn note(what: impl std::fmt::Display) {
    eprintln!("ignis-roomd: {what}");
}
