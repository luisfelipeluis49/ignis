use super::http::{
    check_server_url, check_stream_url, fetch, is_practice_path, send, FetchError, Verb,
};
use crate::config::Token;

#[test]
fn the_token_does_not_travel_in_the_clear() {
    assert_eq!(
        check_server_url("https://api.example.com/").unwrap(),
        "https://api.example.com"
    );
    assert!(check_server_url("http://127.0.0.1:8080").is_ok());
    assert!(check_server_url("http://localhost:8080").is_ok());
    for bad in [
        "http://api.example.com",
        "http://localhost.example.com",
        "ws://localhost",
        "api.example.com",
    ] {
        assert!(check_server_url(bad).is_err(), "{bad}");
    }
}

#[test]
fn the_token_only_goes_to_the_configured_server() {
    let https = "https://api.example.com";
    let on_port = "https://api.example.com:8443";
    let local = "http://127.0.0.1:8080";
    for (base, stream) in [
        (https, "wss://api.example.com/v1/stream?session=s"),
        (https, "wss://API.example.com:443/v1/stream"),
        (on_port, "wss://api.example.com:8443/v1/stream"),
        (local, "ws://127.0.0.1:8080/v1/stream"),
        (local, "wss://127.0.0.1:8080/v1/stream"),
    ] {
        assert!(check_stream_url(base, stream).is_ok(), "{base} {stream}");
    }
    for (base, stream) in [
        (https, "ws://api.example.com/v1/stream"),
        (https, "ws://127.0.0.1/v1/stream"),
        (https, "https://api.example.com/v1/stream"),
        (https, "wss://other.example.com/v1/stream"),
        (https, "wss://api.example.com.evil.test/v1/stream"),
        (https, "wss://api.example.com:8443/v1/stream"),
        (https, "wss://api.example.com@evil.test/v1/stream"),
        (https, "wss://user:pass@api.example.com/v1/stream"),
        (https, "not a URL"),
        (on_port, "wss://api.example.com/v1/stream"),
        (local, "ws://127.0.0.1:9999/v1/stream"),
        (local, "ws://127.0.0.1/v1/stream"),
        (local, "ws://localhost:8080/v1/stream"),
        (local, "ws://api.example.com:8080/v1/stream"),
    ] {
        assert!(check_stream_url(base, stream).is_err(), "{base} {stream}");
    }
    // A backslash is a slash to the checker; the socket gets the URL the checker read.
    assert_eq!(
        check_stream_url(https, r"wss://api.example.com\@evil.test/v1").unwrap(),
        "wss://api.example.com/@evil.test/v1"
    );
}

#[test]
fn a_practice_streams_on_its_own_path() {
    assert!(is_practice_path(
        "wss://a.test/v1/practice/stream?session=s"
    ));
    assert!(!is_practice_path("wss://a.test/v1/stream?session=s"));
}

#[test]
fn a_sign_in_request_carries_no_token() {
    use std::io::{BufRead, BufReader, Write};

    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        let lines: Vec<String> = BufReader::new(socket.try_clone().unwrap())
            .lines()
            .map(Result::unwrap)
            .take_while(|line| !line.is_empty())
            .collect();
        write!(
            socket,
            "HTTP/1.1 429 Too Many Requests\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
        )
        .unwrap();
        lines.join("\n").to_lowercase()
    });
    assert_eq!(
        send(
            &url,
            None,
            Verb::Post,
            &["auth", "magic-link"],
            b"{}".to_vec()
        ),
        Err(FetchError::RateLimited)
    );
    let asked = server.join().unwrap();
    assert!(asked.starts_with("post /v1/auth/magic-link http/1.1"));
    assert!(!asked.contains("authorization"));
}

#[test]
fn a_read_sends_the_token_and_encodes_what_it_is_given() {
    use std::io::{BufRead, BufReader, Write};

    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        let mut asked = Vec::new();
        for reply in ["200 OK", "404 Not Found"] {
            let (mut socket, _) = listener.accept().unwrap();
            let lines: Vec<String> = BufReader::new(socket.try_clone().unwrap())
                .lines()
                .map(Result::unwrap)
                .take_while(|line| !line.is_empty())
                .collect();
            asked.push(lines.join("\n"));
            write!(
                socket,
                "HTTP/1.1 {reply}\r\ncontent-length: 2\r\nconnection: close\r\n\r\n{{}}"
            )
            .unwrap();
        }
        asked
    });
    let get =
        |segments: &[&str], query: &[(&str, &str)]| fetch(&url, Token::new("t0k"), segments, query);
    assert_eq!(
        get(&["me", "words"], &[("cursor", "a&b=c")]),
        Ok(b"{}".to_vec())
    );
    assert_eq!(get(&["me", "a/b"], &[]), Err(FetchError::NotFound));
    let asked = server.join().unwrap();
    assert!(asked[0].starts_with("GET /v1/me/words?cursor=a%26b%3Dc HTTP/1.1"));
    assert!(asked[0]
        .to_lowercase()
        .contains("authorization: bearer t0k"));
    assert!(asked[1].starts_with("GET /v1/me/a%2Fb HTTP/1.1"));
}
