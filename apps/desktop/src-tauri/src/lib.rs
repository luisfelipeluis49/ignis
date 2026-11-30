//! The Ignis desktop shell (milestone M1, T5). [`controller`] holds the behaviour and is tested
//! without a webview; [`run`] puts Tauri around it.
//!
//! Compile status: built and tested on Linux only. The Windows and macOS builds of this crate have
//! never been compiled.

pub mod controller;
pub mod engine;
mod overlay;
pub mod settings;
mod shell;
pub mod ui;
mod vault;

pub use shell::run;
