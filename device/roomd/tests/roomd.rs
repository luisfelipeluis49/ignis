//! The service against the capture library's fake gateway, with fake hardware. The array always
//! has sound, so audio flows whenever it is allowed to. The only files written are the tests' own
//! token and identity files, in directories named `ignis-roomd-test-*`.

#[path = "../../../crates/ignis-capture/tests/fake_server/mod.rs"]
#[allow(dead_code)]
mod fake_server;

#[path = "roomd/pairing_and_knocks.rs"]
mod pairing_and_knocks;
#[path = "roomd/rig.rs"]
mod rig;
#[path = "roomd/session.rs"]
mod session;
