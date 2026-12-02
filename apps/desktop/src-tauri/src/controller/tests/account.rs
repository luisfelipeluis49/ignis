use std::sync::atomic::Ordering;

use ignis_capture::FetchError;
use ignis_contracts::{AudioSource, MeUpdateRequest};
use serde_json::{json, Value};

use super::fakes::TOKEN;
use super::{code, reply, sign_in_request, Rig, IDLE};
use crate::ui::{
    names, ReportRequest, ReportsRequest, SignInLinkRequest, SignInRequest, StartRequest,
    WordsRequest,
};

#[test]
fn sign_in_keeps_the_token_in_the_vault_and_refuses_a_weak_server() {
    let rig = Rig::signed_out();
    for bad in [
        "http://api.example.test",
        "http://localhost.example.test",
        "ws://localhost",
        "api.example.test",
        "",
    ] {
        assert!(
            rig.controller.sign_in(sign_in_request(bad)).is_err(),
            "{bad}"
        );
        assert!(rig.vault.stored.lock().unwrap().is_none());
    }
    for good in [
        "http://127.0.0.1:8080",
        "http://localhost:8080",
        "https://x.test",
    ] {
        rig.controller.sign_in(sign_in_request(good)).unwrap();
    }
    assert_eq!(
        rig.vault.stored.lock().unwrap().as_ref().unwrap().token,
        TOKEN
    );
    let status = serde_json::to_string(&rig.controller.status()).unwrap();
    assert!(status.contains("\"signed_in\":true") && status.contains("https://x.test"));
    assert!(!status.contains(TOKEN));
}

#[test]
fn the_code_of_the_sign_in_email_is_exchanged_for_a_session_token() {
    let rig = Rig::signed_out();
    // The shape of 32 random bytes in base64url.
    let code = "a".repeat(40) + "-_9";
    let request = || SignInRequest {
        server_url: "https://x.test".into(),
        token: format!(" {code}\n"),
        email: None,
    };
    let replies = &rig.script.replies;
    replies.lock().unwrap().push(Err(FetchError::Unauthorized));
    let refused = rig.controller.sign_in(request()).unwrap_err();
    assert_eq!(refused.code, "unauthorized");
    assert!(rig.vault.stored.lock().unwrap().is_none());

    replies.lock().unwrap().push(Ok(
        br#"{"token":"body.mac","expires_at":"2026-11-27T00:00:00.000Z"}"#.to_vec(),
    ));
    rig.controller.sign_in(request()).unwrap();
    assert_eq!(
        rig.vault.stored.lock().unwrap().as_ref().unwrap().token,
        "body.mac"
    );
    assert_eq!(
        rig.log.all().last().unwrap(),
        &format!(
            "Post https://x.test auth/magic-link/exchange token=none {{\"token\":\"{code}\"}}"
        )
    );
}

#[test]
fn a_sign_in_link_and_the_profile_go_through_the_shell() {
    let rig = Rig::signed_out();
    let replies = &rig.script.replies;
    let link = |url: &str| SignInLinkRequest {
        server_url: url.into(),
        email: " ana@example.test ".into(),
    };
    assert!(rig
        .controller
        .request_sign_in_link(link("http://api.example.test"))
        .is_err());
    assert!(rig.log.all().is_empty());
    replies.lock().unwrap().push(Ok(b"{}".to_vec()));
    rig.controller
        .request_sign_in_link(link("https://x.test"))
        .unwrap();
    assert_eq!(
        rig.log.all().last().unwrap(),
        "Post https://x.test auth/magic-link token=none {\"email\":\"ana@example.test\"}"
    );
    replies.lock().unwrap().push(Err(FetchError::RateLimited));
    let slow_down = rig
        .controller
        .request_sign_in_link(link("https://x.test"))
        .unwrap_err();
    assert_eq!(slow_down.code, "rate_limited");

    let signed_out = rig.controller.update_me(MeUpdateRequest::default());
    assert_eq!(signed_out.unwrap_err().code, "unauthorized");
    rig.controller
        .sign_in(sign_in_request("https://x.test"))
        .unwrap();
    replies.lock().unwrap().push(Err(FetchError::Forbidden));
    let change = MeUpdateRequest {
        display_name: Some("Ana".into()),
        ..Default::default()
    };
    assert_eq!(
        rig.controller.update_me(change).unwrap_err().code,
        "forbidden"
    );
    assert_eq!(
        rig.log.all().last().unwrap(),
        &format!("Patch https://x.test me token={TOKEN} {{\"display_name\":\"Ana\"}}")
    );
}

#[test]
fn reads_whether_the_person_shares_their_words() {
    let rig = Rig::signed_out();
    let signed_out = rig.controller.shared_transcript_consent();
    assert_eq!(signed_out.unwrap_err().code, "unauthorized");
}

#[test]
fn without_a_keychain_signing_in_fails() {
    let rig = Rig::signed_out();
    rig.vault.broken.store(true, Ordering::SeqCst);
    assert!(!rig.controller.status().signed_in);
    let failed = rig.controller.sign_in(sign_in_request("https://x.test"));
    assert_eq!(failed.unwrap_err().code, "internal");
    assert!(!rig.controller.status().signed_in);
}

#[test]
fn sign_out_stops_and_then_forgets_the_token() {
    let rig = Rig::new();
    rig.start_both();
    rig.controller.sign_out().unwrap();
    assert!(rig.log.position(IDLE) < rig.log.position("token deleted"));
    assert!(
        rig.log.position("token deleted")
            < rig.log.position(&format!(
                "Post https://api.example.test auth/sign-out token={TOKEN} "
            ))
    );
    assert!(rig.vault.stored.lock().unwrap().is_none());
    assert!(!rig.controller.status().signed_in);
    assert_eq!(rig.start(&[AudioSource::Mic]), Err("unauthorized".into()));

    let offline = Rig::new();
    *offline.script.sign_out_reply.lock().unwrap() = Some(Err(FetchError::Unreachable));
    offline.controller.sign_out().unwrap();
    assert!(!offline.controller.status().signed_in);
}

#[test]
fn a_token_that_cannot_be_deleted_is_reported() {
    let rig = Rig::new();
    rig.vault.broken.store(true, Ordering::SeqCst);
    assert_eq!(rig.controller.sign_out().unwrap_err().code, "internal");
    assert!(rig.controller.status().signed_in);
}

/// The names and shapes must be those of the webview's side of the bridge.
#[test]
fn the_shapes_are_the_bridges() {
    let webview = include_str!("../../../../src/tauri-bridge.ts");
    for name in [
        names::CAPTURE,
        names::LINE,
        names::ERROR,
        names::CALL_DETECTED,
        names::CALL_ENDED,
        names::STOPPED_BY_PERSON,
        "sign_in",
        "sign_out",
        "start_session",
        "stop_session",
        "get_status",
        names::SPEAKING,
        "start_practice",
        "set_say_asked_words",
        names::SCREEN_SHARING,
        "set_screen_sharing",
    ] {
        assert!(webview.contains(&format!("\"{name}\"")), "{name}");
    }
    let rig = Rig::new();
    assert_eq!(
        serde_json::to_value(rig.controller.status()).unwrap(),
        json!({
            "signed_in": true,
            "server_url": "https://api.example.test",
            "capture": { "phase": "idle", "sources": [], "warnings": [], "practice": false },
            "call": null,
            "say_asked_words": false,
            "screen_sharing": false,
            "finds_server": false
        })
    );
    // As the webview sends it.
    let request: StartRequest =
        serde_json::from_value(json!({ "cross_language": true, "sources": ["mic", "system"] }))
            .unwrap();
    assert_eq!(request.sources, [AudioSource::Mic, AudioSource::System]);
}

const WORDS: &str = include_str!("../../../../../../packages/contracts/examples/words-page.json");
const REPORTS: &str =
    include_str!("../../../../../../packages/contracts/examples/reports-page.json");
const REPORT: &str = include_str!("../../../../../../packages/contracts/examples/report.json");
const DIGEST: &str = include_str!("../../../../../../packages/contracts/examples/digest.json");

#[test]
fn own_data_is_read_with_the_token_and_passed_on_in_the_contract_shapes() {
    let rig = Rig::new();
    for body in [WORDS, REPORTS, REPORT, DIGEST] {
        reply(&rig, body);
    }
    let words = rig.controller.words(WordsRequest {
        state: Some(serde_json::from_value(json!("USED_INDEPENDENTLY")).unwrap()),
        cursor: Some("cur&1".into()),
    });
    assert_eq!(words.unwrap().items.len(), 1);
    let reports = rig.controller.reports(ReportsRequest::default()).unwrap();
    assert_eq!(reports.items.len(), 1);
    let report = rig.controller.report(ReportRequest {
        report_id: "rep_001".into(),
    });
    let sent = serde_json::to_value(report.unwrap()).unwrap();
    assert_eq!(sent, serde_json::from_str::<Value>(REPORT).unwrap());
    assert_eq!(rig.controller.digest().unwrap().meetings, 3);
    for expected in [
        "get me/words state=USED_INDEPENDENTLY&cursor=cur&1",
        "get me/reports ",
        "get me/reports/rep_001 ",
        "get me/digest ",
    ] {
        rig.log.position(expected);
    }
}

#[test]
fn a_failed_or_refused_read_gives_a_code_and_nothing_else() {
    let rig = Rig::new();
    for (failure, expected) in [
        (FetchError::Unauthorized, "unauthorized"),
        (FetchError::Forbidden, "forbidden"),
        (FetchError::NotFound, "not_found"),
        (FetchError::Unreachable, "server_unreachable"),
        (FetchError::Rejected, "internal"),
    ] {
        rig.script.replies.lock().unwrap().push(Err(failure));
        assert_eq!(code(rig.controller.digest()), expected);
    }
    reply(&rig, r#"{"week":1}"#);
    assert_eq!(code(rig.controller.digest()), "internal");
    for bad in ["", "..", ".", "a/b", "a?b=1"] {
        let request = ReportRequest {
            report_id: bad.into(),
        };
        assert_eq!(code(rig.controller.report(request)), "not_found");
    }
    assert_eq!(code(Rig::signed_out().controller.digest()), "unauthorized");
}

#[test]
fn a_reply_that_arrives_after_a_sign_out_is_dropped() {
    let rig = Rig::new();
    reply(&rig, DIGEST);
    *rig.script.sign_out_during_read.lock().unwrap() = Some(rig.controller.clone());
    assert_eq!(code(rig.controller.digest()), "unauthorized");
}
