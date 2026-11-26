//! The shared contracts of `AGENTS.md` section 13 for Rust: message types generated from the
//! JSON Schema in `../schema`, and the binary audio frame codec.
//!
//! The types check shape (required and unknown fields, enum values), not `date-time` or `uuid`
//! formats: timestamps and ids are plain strings. String patterns are not checked either.

// Written by examples/generate.rs and compared byte for byte, so rustfmt must leave it alone.
#[rustfmt::skip]
#[allow(clippy::all)]
mod generated;
mod frame;

pub use frame::*;
pub use generated::*;

/// The `v` of every server event (13.1).
pub const PROTOCOL_VERSION: &str = "1.0";
