//! F1 and the socket client against a fake gateway, with fake sources and a detector that always
//! hears speech, so that audio is flowing whenever it is allowed to.

mod fake_server;
#[path = "session/lifecycle.rs"]
mod lifecycle;
#[path = "session/modes.rs"]
mod modes;
#[path = "session/reconnect.rs"]
mod reconnect;
#[path = "session/support.rs"]
mod support;
