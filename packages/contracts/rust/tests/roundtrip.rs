//! Every example file is read into its generated type and written back unchanged.

use std::{collections::BTreeSet, fs, path::Path};

use ignis_contracts::*;
use serde::{de::DeserializeOwned, Serialize};
use serde_json::Value;

type RoundTrip = fn(&Value) -> Result<Value, serde_json::Error>;

fn through<T: DeserializeOwned + Serialize>(value: &Value) -> Result<Value, serde_json::Error> {
    serde_json::to_value(serde_json::from_value::<T>(value.clone())?)
}

/// Each example and its type. The unions also assert which variant it becomes.
fn cases() -> Vec<(&'static str, RoundTrip)> {
    macro_rules! union {
        ($name:literal, $union:ident :: $variant:ident) => {
            (
                $name,
                (|value| {
                    let parsed: $union = serde_json::from_value(value.clone())?;
                    assert!(matches!(parsed, $union::$variant(_)), "{}", $name);
                    serde_json::to_value(parsed)
                }) as RoundTrip,
            )
        };
    }
    vec![
        union!("client/session.start", ClientMessage::SessionStartMessage),
        union!("client/session.stop", ClientMessage::SessionStopMessage),
        union!("client/vad", ClientMessage::VadMessage),
        union!("client/doa", ClientMessage::DoaMessage),
        union!("client/card.feedback", ClientMessage::CardFeedbackMessage),
        union!("client/interrupt", ClientMessage::InterruptMessage),
        union!("client/seat.claim", ClientMessage::SeatClaimMessage),
        union!("client/join.accept", ClientMessage::JoinAcceptMessage),
        union!("events/session.state", ServerEvent::SessionStateEvent),
        union!("events/transcript.line", ServerEvent::TranscriptLineEvent),
        union!("events/card.shown", ServerEvent::CardShownEvent),
        union!("events/card.cleared", ServerEvent::CardClearedEvent),
        union!("events/suggestion.shown", ServerEvent::SuggestionShownEvent),
        union!("events/translation", ServerEvent::TranslationEvent),
        union!("events/ignis.speaking", ServerEvent::IgnisSpeakingEvent),
        union!(
            "events/ignis.speaking.ended",
            ServerEvent::IgnisSpeakingEndedEvent
        ),
        union!(
            "events/learning_event.updated",
            ServerEvent::LearningEventUpdatedEvent
        ),
        union!("events/report.ready", ServerEvent::ReportReadyEvent),
        union!("events/error", ServerEvent::ServerErrorEvent),
        union!("events/seat.state", ServerEvent::SeatStateEvent),
        union!("events/join.requested", ServerEvent::JoinRequestedEvent),
        ("card", through::<Card>),
        ("learning-event", through::<LearningEvent>),
        ("report-body", through::<ReportBody>),
        ("error-body", through::<ErrorBody>),
        ("session-created", through::<SessionCreated>),
        ("practice-start-request", through::<PracticeStartRequest>),
        ("dev-say-request", through::<DevSayRequest>),
        ("frame-header", through::<FrameHeader>),
        ("words-page", through::<WordsPage>),
        ("reports-page", through::<ReportsPage>),
        ("report", through::<Report>),
        ("digest", through::<Digest>),
        ("next-meeting", through::<NextMeeting>),
        ("plan-summary", through::<PlanSummary>),
        ("magic-link-request", through::<MagicLinkRequest>),
        ("magic-link-accepted", through::<MagicLinkAccepted>),
        (
            "magic-link-exchange-request",
            through::<MagicLinkExchangeRequest>,
        ),
        ("auth-token", through::<AuthToken>),
        ("me", through::<Me>),
        ("me-update-request", through::<MeUpdateRequest>),
        ("member", through::<Member>),
        ("members-page", through::<MembersPage>),
        ("member-create-request", through::<MemberCreateRequest>),
        ("member-update-request", through::<MemberUpdateRequest>),
        ("term", through::<Term>),
        ("terms-page", through::<TermsPage>),
        ("term-create-request", through::<TermCreateRequest>),
        ("terms-import-result", through::<TermsImportResult>),
        ("integration-redirect", through::<IntegrationRedirect>),
        ("integrations-list", through::<IntegrationsList>),
        ("company-settings", through::<CompanySettings>),
        ("room-create-request", through::<RoomCreateRequest>),
        ("room", through::<Room>),
        ("rooms-list", through::<RoomsList>),
        ("room-update-request", through::<RoomUpdateRequest>),
        ("device-pair-request", through::<DevicePairRequest>),
        ("device-paired", through::<DevicePaired>),
        ("device-token-request", through::<DeviceTokenRequest>),
        ("device-token", through::<DeviceToken>),
        ("device-session-request", through::<DeviceSessionRequest>),
        ("room-join-request", through::<RoomJoinRequest>),
        ("meeting-session-created", through::<MeetingSessionCreated>),
        ("guest-create-request", through::<GuestCreateRequest>),
        ("guest-created", through::<GuestCreated>),
        ("voiceprint", through::<Voiceprint>),
        ("voiceprint-enrol-request", through::<VoiceprintEnrolRequest>),
        ("consent-update-request", through::<ConsentUpdateRequest>),
        ("shared-transcript-consent", through::<SharedTranscriptConsent>),
        ("meetings-page", through::<MeetingsPage>),
        ("shared-transcript", through::<SharedTranscript>),
        ("lines-page", through::<LinesPage>),
        ("data-export-request", through::<DataExportRequest>),
        ("data-delete-request", through::<DataDeleteRequest>),
        ("job-accepted", through::<JobAccepted>),
        ("job", through::<Job>),
        ("company-insights", through::<CompanyInsights>),
        ("audit-page", through::<AuditPage>),
        ("sso-start-request", through::<SsoStartRequest>),
        ("sso-started", through::<SsoStarted>),
        ("sso-exchange-request", through::<SsoExchangeRequest>),
        ("company-sso", through::<CompanySso>),
        ("company-sso-update-request", through::<CompanySsoUpdateRequest>),
        ("sso-portal-link-request", through::<SsoPortalLinkRequest>),
        ("sso-portal-link", through::<SsoPortalLink>),
        ("directory-entry", through::<DirectoryEntry>),
    ]
}

fn examples_dir() -> &'static Path {
    Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../examples"))
}

fn example(name: &str) -> Value {
    let path = examples_dir().join(format!("{name}.json"));
    serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap()
}

fn files(dir: &Path, found: &mut BTreeSet<String>) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            files(&path, found);
        } else if path.extension().is_some_and(|e| e == "json") {
            let name = path
                .strip_prefix(examples_dir())
                .unwrap()
                .with_extension("");
            found.insert(name.to_string_lossy().replace('\\', "/"));
        }
    }
}

/// Equal JSON, where `212` and `212.0` are the same number.
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(a), Value::Number(b)) => a.as_f64() == b.as_f64(),
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same(a, b))
        }
        (Value::Object(a), Value::Object(b)) => {
            a.len() == b.len() && a.iter().all(|(k, a)| b.get(k).is_some_and(|b| same(a, b)))
        }
        _ => a == b,
    }
}

#[test]
fn there_is_one_case_per_example_file() {
    let mut found = BTreeSet::new();
    files(examples_dir(), &mut found);
    let named: BTreeSet<String> = cases().iter().map(|c| c.0.to_string()).collect();
    assert_eq!(found, named);
}

#[test]
fn every_example_round_trips() {
    for (name, round_trip) in cases() {
        let original = example(name);
        let written = round_trip(&original).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert!(same(&original, &written), "{name}: {written}");
    }
}

/// Fields a request may leave out (docs/plans/M6-formats.md).
fn optional(name: &str) -> &'static [&'static str] {
    match name {
        "me-update-request" => &["display_name", "native_language", "learning_language"],
        "member-create-request" => &["team"],
        "member-update-request" => &["role", "status"],
        "term-create-request" => &["plain"],
        "room-update-request" => &["name", "profile", "interpreter_allowed", "greeting_on"],
        _ => &[],
    }
}

/// At the top level of every example. A missing field that is required but may be null is
/// refused too, not read as null.
#[test]
fn unknown_and_missing_fields_are_rejected() {
    for (name, round_trip) in cases() {
        let original = example(name);
        let mut extra = original.clone();
        extra["not_in_the_contract"] = 1.into();
        assert!(round_trip(&extra).is_err(), "{name}: extra field");
        for field in original.as_object().unwrap().keys() {
            let mut missing = original.clone();
            missing.as_object_mut().unwrap().remove(field);
            let allowed = optional(name).contains(&field.as_str());
            assert_eq!(
                round_trip(&missing).is_ok(),
                allowed,
                "{name}: without {field}"
            );
        }
    }
}

#[test]
fn unknown_enum_values_are_rejected() {
    let mut event = example("events/card.cleared");
    event["v"] = "2.0".into();
    assert!(serde_json::from_value::<ServerEvent>(event).is_err());

    let mut card = example("card");
    card["tier"] = 3.into();
    assert!(serde_json::from_value::<Card>(card).is_err());

    let mut header = example("frame-header");
    header["source"] = 4.into();
    assert!(serde_json::from_value::<FrameHeader>(header).is_err());

    let mut start = example("client/session.start");
    start["mode"] = "not_a_value".into();
    assert!(serde_json::from_value::<ClientMessage>(start).is_err());
}

#[test]
fn a_session_start_may_have_no_sources() {
    let mut start = example("client/session.start");
    start["sources"] = Value::Array(Vec::new());
    assert!(serde_json::from_value::<ClientMessage>(start).is_ok());
}

#[test]
fn a_payload_of_another_event_is_rejected() {
    let mut event = example("events/card.cleared");
    event["type"] = "card.shown".into();
    assert!(serde_json::from_value::<ServerEvent>(event).is_err());
}
