//! systemd's notification socket (`sd_notify`): ready, watchdog, stopping.

use std::os::linux::net::SocketAddrExt;
use std::os::unix::net::{SocketAddr, UnixDatagram};

pub struct Notify(Option<(UnixDatagram, SocketAddr)>);

impl Notify {
    /// `name` is `$NOTIFY_SOCKET`: a path, or `@name` in the abstract namespace. Without it,
    /// nothing is sent.
    pub fn new(name: Option<String>) -> Self {
        Self(name.and_then(|name| {
            let address = match name.strip_prefix('@') {
                Some(name) => SocketAddr::from_abstract_name(name),
                None => SocketAddr::from_pathname(&name),
            };
            Some((UnixDatagram::unbound().ok()?, address.ok()?))
        }))
    }

    pub fn send(&self, state: &str) {
        if let Some((socket, address)) = &self.0 {
            let _ = socket.send_to_addr(state.as_bytes(), address);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_watchdog_datagram_arrives() {
        let name = format!("ignis-roomd-notify-{}", std::process::id());
        let address = SocketAddr::from_abstract_name(&name).unwrap();
        let listener = UnixDatagram::bind_addr(&address).unwrap();
        Notify::new(Some(format!("@{name}"))).send("WATCHDOG=1");
        let mut buffer = [0; 32];
        let read = listener.recv(&mut buffer).unwrap();
        assert_eq!(&buffer[..read], b"WATCHDOG=1");
        Notify::new(None).send("WATCHDOG=1");
    }
}
