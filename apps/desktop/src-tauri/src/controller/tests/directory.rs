use ignis_capture::Lookup;

use super::super::Servers;
use super::{sign_in_request, Rig};
use crate::ui::{SignInLinkRequest, SignInRequest};

const BUILTIN: &str = "https://api.builtin.test";
const FOUND: &str = "https://api.us.ignis.test";

fn with_directory(lookups: Vec<Lookup>) -> Rig {
    let rig = Rig::built_with(Servers::new(
        Some(BUILTIN),
        Some("https://directory.ignis.test"),
        Some("ignis.test"),
    ));
    *rig.script.lookups.lock().unwrap() = lookups;
    rig
}

fn ask_link(rig: &Rig, server_url: &str) -> Result<(), String> {
    rig.script.replies.lock().unwrap().push(Ok(Vec::new()));
    rig.controller
        .request_sign_in_link(SignInLinkRequest {
            server_url: server_url.into(),
            email: "ana@acme.com".into(),
        })
        .map_err(|failure| failure.code)
}

fn paste(rig: &Rig, email: Option<&str>) -> Result<(), String> {
    rig.controller
        .sign_in(SignInRequest {
            email: email.map(str::to_owned),
            ..sign_in_request("")
        })
        .map_err(|failure| failure.code)
}

fn server_of(rig: &Rig) -> Option<String> {
    rig.controller.status().server_url
}

fn link_to(server: &str) -> String {
    format!(r#"Post {server} auth/magic-link token=none {{"email":"ana@acme.com"}}"#)
}

#[test]
fn the_directory_names_the_server_of_the_link_and_of_its_code() {
    let rig = with_directory(vec![Lookup::Found(FOUND.into())]);
    assert!(rig.controller.status().finds_server);
    ask_link(&rig, "").unwrap();
    assert_eq!(rig.log.all(), ["look up acme.com".into(), link_to(FOUND)]);
    // The code goes where the link was asked, without asking the directory again.
    paste(&rig, None).unwrap();
    assert_eq!(server_of(&rig).as_deref(), Some(FOUND));
}

#[test]
fn without_an_answer_the_link_goes_to_the_built_in_server() {
    for lookup in [Lookup::Unlisted, Lookup::Unavailable] {
        let rig = with_directory(vec![lookup]);
        ask_link(&rig, "").unwrap();
        assert!(rig.log.all().contains(&link_to(BUILTIN)));
    }
}

#[test]
fn a_typed_address_is_not_looked_up() {
    let rig = with_directory(Vec::new());
    ask_link(&rig, "https://x.test").unwrap();
    assert_eq!(rig.log.all(), [link_to("https://x.test")]);
}

#[test]
fn a_code_goes_nowhere_that_is_only_a_guess() {
    let rig = with_directory(vec![Lookup::Unavailable]);
    assert_eq!(paste(&rig, None), Err("server_needed".into()));
    assert_eq!(
        paste(&rig, Some("ana@acme.com")),
        Err("server_unreachable".into())
    );
    assert_eq!(server_of(&rig), None);

    for (lookup, server) in [
        (Lookup::Found(FOUND.into()), FOUND),
        (Lookup::Unlisted, BUILTIN),
    ] {
        let rig = with_directory(vec![lookup]);
        paste(&rig, Some("ana@acme.com")).unwrap();
        assert_eq!(server_of(&rig).as_deref(), Some(server));
    }
}

#[test]
fn without_a_directory_the_built_in_server_is_used() {
    let rig = Rig::built_with(Servers::new(Some(BUILTIN), None, None));
    ask_link(&rig, "").unwrap();
    paste(&rig, None).unwrap();
    assert_eq!(rig.log.all()[0], link_to(BUILTIN));
    assert_eq!(server_of(&rig).as_deref(), Some(BUILTIN));

    // A directory without a suffix list is none.
    let servers = Servers::new(Some(BUILTIN), Some("https://d.ignis.test"), None);
    assert!(servers.directory.is_none());
}

#[test]
fn without_a_built_in_server_the_address_must_be_typed() {
    let rig = Rig::signed_out();
    assert!(!rig.controller.status().finds_server);
    assert_eq!(ask_link(&rig, ""), Err("server_needed".into()));
    assert_eq!(
        paste(&rig, Some("ana@acme.com")),
        Err("server_needed".into())
    );
}
