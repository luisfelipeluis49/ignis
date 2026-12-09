//! The HTTP calls (13.5) and the stream socket (13.1).
//!
//! The socket is a type state: a `Link` can only send `session.start`; only the `Streaming`
//! it becomes once the server answers `active` can send audio and `vad`; `stop` consumes it. So no
//! audio can leave before a session starts or after it stops.

mod http;
mod socket;

pub use http::{check_server_url, fetch, send, FetchError, Verb};
pub(crate) use http::{reply, Api, Failure};
pub(crate) use socket::{Incoming, Streaming};

#[cfg(test)]
mod tests;
