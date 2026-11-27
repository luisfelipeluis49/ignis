//! The region directory (D-095): which server a company's sign-in goes to. Only the domain of an
//! address is sent, with no token. Its answer decides where an email and later a token go, so it
//! is taken only for an `https` address under a suffix fixed when the app was built.
//!
//! The rules are those of `apps/web/src/directory.ts`: change both together.

use std::time::Duration;

use ignis_contracts::DirectoryEntry;

use crate::net::{check_server_url, reply, FetchError};

const TIMEOUT: Duration = Duration::from_secs(3);

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Lookup {
    /// The company's server, as `https://host`.
    Found(String),
    /// The directory does not list the domain.
    Unlisted,
    /// No answer, or one that is refused.
    Unavailable,
}

#[derive(Clone, Debug)]
pub struct Directory {
    url: String,
    suffixes: Vec<String>,
}

fn is_label(label: &str) -> bool {
    !label.is_empty()
        && label
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// A host name that is not an IP address: its last label starts with a letter.
fn is_host_name(host: &str) -> bool {
    let labels: Vec<&str> = host.split('.').collect();
    labels.len() >= 2
        && labels.iter().all(|label| is_label(label))
        && labels
            .last()
            .is_some_and(|last| last.starts_with(|c: char| c.is_ascii_lowercase()))
}

/// The text after the last `@`: all of an address that the directory is ever told.
pub fn domain_of(email: &str) -> Option<&str> {
    let (_, domain) = email.trim().rsplit_once('@')?;
    let plain = !domain.chars().any(|c| c.is_whitespace() || c.is_control());
    (plain && domain.contains('.')).then_some(domain)
}

impl Directory {
    /// `suffixes` is comma-separated host names. `None`, so no lookup at all, without a usable
    /// directory address or without a single usable suffix.
    pub fn new(url: &str, suffixes: &str) -> Option<Self> {
        let suffixes: Vec<String> = suffixes
            .split(',')
            .map(|suffix| suffix.trim().to_ascii_lowercase())
            .map(|suffix| {
                let bare = suffix.strip_prefix("*.").or(suffix.strip_prefix('.'));
                bare.unwrap_or(&suffix).to_owned()
            })
            .filter(|suffix| is_host_name(suffix))
            .collect();
        let url = check_server_url(url).ok()?;
        (!suffixes.is_empty()).then_some(Self { url, suffixes })
    }

    /// An answer's `api_url` as `https://host`, or `None` when it is refused: another scheme, a
    /// user, a port, a path, a query, an IP address or a host outside the suffixes.
    pub fn allowed(&self, api_url: &str) -> Option<String> {
        if !api_url.is_ascii() {
            return None;
        }
        let lower = api_url.to_ascii_lowercase();
        let rest = lower.strip_prefix("https://")?;
        let host = rest.strip_suffix('/').unwrap_or(rest);
        let under = |suffix: &String| host == suffix || host.ends_with(&format!(".{suffix}"));
        (is_host_name(host) && self.suffixes.iter().any(under)).then(|| format!("https://{host}"))
    }

    /// Asks for one domain. Blocks; not to be called from an async context.
    pub fn look_up(&self, domain: &str) -> Lookup {
        match self.ask(domain) {
            Ok(body) => serde_json::from_slice::<DirectoryEntry>(&body)
                .ok()
                .and_then(|entry| self.allowed(&entry.api_url))
                .map_or(Lookup::Unavailable, Lookup::Found),
            Err(FetchError::NotFound) => Lookup::Unlisted,
            Err(_) => Lookup::Unavailable,
        }
    }

    fn ask(&self, domain: &str) -> Result<Vec<u8>, FetchError> {
        // Fails only when a provider is already installed, which is just as good.
        let _ = rustls::crypto::ring::default_provider().install_default();
        let mut url = reqwest::Url::parse(&format!("{}/v1/directory", self.url))
            .map_err(|_| FetchError::Rejected)?;
        url.query_pairs_mut().append_pair("domain", domain);
        let http = reqwest::Client::builder()
            .timeout(TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| FetchError::Rejected)?;
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|_| FetchError::Rejected)?
            .block_on(reply(http.get(url)))
    }
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread;

    use super::*;

    fn directory() -> Directory {
        Directory::new(
            "https://directory.example.test",
            " .Ignis.Test, other.example ",
        )
        .unwrap()
    }

    #[test]
    fn only_https_hosts_under_a_suffix_are_taken() {
        let d = directory();
        for (answer, taken) in [
            ("https://api.br.ignis.test", "https://api.br.ignis.test"),
            ("https://API.Ignis.test/", "https://api.ignis.test"),
            ("https://ignis.test", "https://ignis.test"),
        ] {
            assert_eq!(d.allowed(answer).as_deref(), Some(taken), "{answer}");
        }
        for answer in [
            "http://api.ignis.test",
            "wss://api.ignis.test",
            "https://evilignis.test",
            "https://api.ignis.test.evil.example.com",
            "https://evil.example/api.ignis.test",
            "https://evil.example#.ignis.test",
            "https://evil.example?.ignis.test",
            "https://api.ignis.test@evil.example",
            "https://evil.example@api.ignis.test",
            "https://evil.example\\@api.ignis.test",
            "https://api.ignis.test:8443",
            "https://api.ignis.test.",
            "https://api.ignis.test/v1",
            "https://api%2eignis.test",
            "https://127.0.0.1",
            "https://[::1]",
            " https://api.ignis.test",
        ] {
            assert_eq!(d.allowed(answer), None, "{answer}");
        }
    }

    #[test]
    fn without_a_usable_suffix_or_address_there_is_no_directory() {
        for suffixes in ["", " , ", "test", "*", "10.0.0.1"] {
            assert!(Directory::new("https://d.example.test", suffixes).is_none());
        }
        assert!(Directory::new("http://d.example.test", "ignis.test").is_none());
        assert!(Directory::new("", "ignis.test").is_none());
    }

    #[test]
    fn only_the_domain_of_an_address_is_used() {
        assert_eq!(domain_of(" ana@acme.com "), Some("acme.com"));
        assert_eq!(domain_of("\"a@b\"@acme.com"), Some("acme.com"));
        for not_one in ["acme.com", "ana@", "ana@acme", "ana@ac me.com"] {
            assert_eq!(domain_of(not_one), None, "{not_one}");
        }
    }

    /// One request on this machine: what was asked, and a fixed reply.
    fn answering(status: &str, body: &str) -> (Directory, thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let reply = format!(
            "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\
             location: http://127.0.0.1:1/\r\n\r\n{body}",
            body.len()
        );
        let asked = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut request = Vec::new();
            let mut chunk = [0; 1024];
            while !request.windows(4).any(|w| w == b"\r\n\r\n") {
                let n = socket.read(&mut chunk).unwrap();
                assert!(n > 0);
                request.extend_from_slice(&chunk[..n]);
            }
            socket.write_all(reply.as_bytes()).unwrap();
            String::from_utf8(request).unwrap()
        });
        (Directory::new(&url, "ignis.test").unwrap(), asked)
    }

    #[test]
    fn the_lookup_sends_the_domain_alone_and_reads_the_answer() {
        let entry = r#"{"region":"us-east-1","api_url":"https://api.us.ignis.test"}"#;
        let (d, asked) = answering("200 OK", entry);
        assert_eq!(
            d.look_up(domain_of("ana@acme.com").unwrap()),
            Lookup::Found("https://api.us.ignis.test".into())
        );
        let request = asked.join().unwrap().to_ascii_lowercase();
        assert!(request.starts_with("get /v1/directory?domain=acme.com http/1.1\r\n"));
        assert!(!request.contains("ana") && !request.contains("authorization"));

        let elsewhere = r#"{"region":"us-east-1","api_url":"https://evil.example.com"}"#;
        for (status, body, found) in [
            ("404 Not Found", "{}", Lookup::Unlisted),
            ("429 Too Many Requests", "", Lookup::Unavailable),
            ("302 Found", "", Lookup::Unavailable),
            ("200 OK", "not json", Lookup::Unavailable),
            ("200 OK", elsewhere, Lookup::Unavailable),
        ] {
            let (d, asked) = answering(status, body);
            assert_eq!(d.look_up("acme.com"), found, "{status} {body}");
            asked.join().unwrap();
        }
    }
}
