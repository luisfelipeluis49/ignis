// Generated from ../schema/*.schema.json by examples/generate.rs. Do not edit.
// Regenerate with: pnpm --filter @ignis/contracts run generate

///`AudioSource`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum AudioSource {
    #[serde(rename = "mic")]
    Mic,
    #[serde(rename = "system")]
    System,
    #[serde(rename = "room")]
    Room,
}
impl ::std::fmt::Display for AudioSource {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Mic => f.write_str("mic"),
            Self::System => f.write_str("system"),
            Self::Room => f.write_str("room"),
        }
    }
}
impl ::std::str::FromStr for AudioSource {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "mic" => Ok(Self::Mic),
            "system" => Ok(Self::System),
            "room" => Ok(Self::Room),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for AudioSource {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for AudioSource {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`AuthToken`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct AuthToken {
    pub expires_at: ::std::string::String,
    pub token: ::std::string::String,
}
///`Card`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Card {
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub candidates: ::std::option::Option<::std::vec::Vec<CardCandidate>>,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub example: ::std::option::Option<::std::string::String>,
    pub expires_at: ::std::string::String,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub expression: ::std::option::Option<::std::string::String>,
    pub intervention_id: ::std::string::String,
    pub kind: CardKind,
    pub language: Language,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub meaning: ::std::option::Option<::std::string::String>,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub meaning_source: ::std::option::Option<MeaningSource>,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub plain: ::std::option::Option<::std::string::String>,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub said: ::std::option::Option<::std::string::String>,
    pub signal: Signal,
    pub targets: ::std::vec::Vec<::std::string::String>,
    pub tier: CardTier,
}
///`CardCandidate`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct CardCandidate {
    pub expression: ::std::string::String,
    pub meaning: ::std::string::String,
}
///`CardClearedEvent`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct CardClearedEvent {
    pub at: ::std::string::String,
    pub event_id: ::std::string::String,
    pub payload: CardClearedPayload,
    pub seq: u64,
    pub session_id: ::std::string::String,
    #[serde(rename = "type")]
    pub type_: CardClearedEventType,
    pub v: CardClearedEventV,
}
///`CardClearedEventType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum CardClearedEventType {
    #[serde(rename = "card.cleared")]
    CardCleared,
}
impl ::std::fmt::Display for CardClearedEventType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::CardCleared => f.write_str("card.cleared"),
        }
    }
}
impl ::std::str::FromStr for CardClearedEventType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "card.cleared" => Ok(Self::CardCleared),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for CardClearedEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CardClearedEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`CardClearedEventV`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum CardClearedEventV {
    #[serde(rename = "1.0")]
    X10,
}
impl ::std::fmt::Display for CardClearedEventV {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::X10 => f.write_str("1.0"),
        }
    }
}
impl ::std::str::FromStr for CardClearedEventV {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "1.0" => Ok(Self::X10),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for CardClearedEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CardClearedEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`CardClearedPayload`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct CardClearedPayload {
    pub intervention_id: ::std::string::String,
}
///`CardFeedbackMessage`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct CardFeedbackMessage {
    pub intervention_id: ::std::string::String,
    #[serde(rename = "type")]
    pub type_: CardFeedbackMessageType,
    pub verdict: FeedbackVerdict,
}
///`CardFeedbackMessageType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum CardFeedbackMessageType {
    #[serde(rename = "card.feedback")]
    CardFeedback,
}
impl ::std::fmt::Display for CardFeedbackMessageType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::CardFeedback => f.write_str("card.feedback"),
        }
    }
}
impl ::std::str::FromStr for CardFeedbackMessageType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "card.feedback" => Ok(Self::CardFeedback),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for CardFeedbackMessageType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CardFeedbackMessageType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`CardKind`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum CardKind {
    #[serde(rename = "word_hint")]
    WordHint,
    #[serde(rename = "asked_answer")]
    AskedAnswer,
    #[serde(rename = "listener_explain")]
    ListenerExplain,
    #[serde(rename = "misread_alert")]
    MisreadAlert,
}
impl ::std::fmt::Display for CardKind {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::WordHint => f.write_str("word_hint"),
            Self::AskedAnswer => f.write_str("asked_answer"),
            Self::ListenerExplain => f.write_str("listener_explain"),
            Self::MisreadAlert => f.write_str("misread_alert"),
        }
    }
}
impl ::std::str::FromStr for CardKind {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "word_hint" => Ok(Self::WordHint),
            "asked_answer" => Ok(Self::AskedAnswer),
            "listener_explain" => Ok(Self::ListenerExplain),
            "misread_alert" => Ok(Self::MisreadAlert),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for CardKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CardKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`CardShownEvent`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct CardShownEvent {
    pub at: ::std::string::String,
    pub event_id: ::std::string::String,
    pub payload: Card,
    pub seq: u64,
    pub session_id: ::std::string::String,
    #[serde(rename = "type")]
    pub type_: CardShownEventType,
    pub v: CardShownEventV,
}
///`CardShownEventType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum CardShownEventType {
    #[serde(rename = "card.shown")]
    CardShown,
}
impl ::std::fmt::Display for CardShownEventType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::CardShown => f.write_str("card.shown"),
        }
    }
}
impl ::std::str::FromStr for CardShownEventType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "card.shown" => Ok(Self::CardShown),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for CardShownEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CardShownEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`CardShownEventV`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum CardShownEventV {
    #[serde(rename = "1.0")]
    X10,
}
impl ::std::fmt::Display for CardShownEventV {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::X10 => f.write_str("1.0"),
        }
    }
}
impl ::std::str::FromStr for CardShownEventV {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "1.0" => Ok(Self::X10),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for CardShownEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CardShownEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`CardTier`
#[derive(::serde::Serialize, Clone, Debug)]
#[serde(transparent)]
pub struct CardTier(i64);
impl ::std::ops::Deref for CardTier {
    type Target = i64;
    fn deref(&self) -> &i64 {
        &self.0
    }
}
impl ::std::convert::From<CardTier> for i64 {
    fn from(value: CardTier) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for CardTier {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value
            .parse::<i64>()
            .map_err(|e| ::std::string::ToString::to_string(&e).into())
            .and_then(Self::try_from)
    }
}
impl ::std::convert::TryFrom<i64> for CardTier {
    type Error = self::error::ConversionError;
    fn try_from(
        value: i64,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if ![1_i64, 2_i64].contains(&value) {
            Err("invalid value".into())
        } else {
            Ok(Self(value))
        }
    }
}
impl<'de> ::serde::Deserialize<'de> for CardTier {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        Self::try_from(<i64>::deserialize(deserializer)?)
            .map_err(|e| { <D::Error as ::serde::de::Error>::custom(e.to_string()) })
    }
}
///`ClientInfo`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct ClientInfo {
    pub kind: ::std::string::String,
    pub os: ::std::string::String,
    pub version: ::std::string::String,
}
///`ClientMessage`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(untagged)]
pub enum ClientMessage {
    SessionStartMessage(SessionStartMessage),
    SessionStopMessage(SessionStopMessage),
    VadMessage(VadMessage),
    DoaMessage(DoaMessage),
    CardFeedbackMessage(CardFeedbackMessage),
    InterruptMessage(InterruptMessage),
    SeatClaimMessage(SeatClaimMessage),
    JoinAcceptMessage(JoinAcceptMessage),
}
impl ::std::convert::From<SessionStartMessage> for ClientMessage {
    fn from(value: SessionStartMessage) -> Self {
        Self::SessionStartMessage(value)
    }
}
impl ::std::convert::From<SessionStopMessage> for ClientMessage {
    fn from(value: SessionStopMessage) -> Self {
        Self::SessionStopMessage(value)
    }
}
impl ::std::convert::From<VadMessage> for ClientMessage {
    fn from(value: VadMessage) -> Self {
        Self::VadMessage(value)
    }
}
impl ::std::convert::From<DoaMessage> for ClientMessage {
    fn from(value: DoaMessage) -> Self {
        Self::DoaMessage(value)
    }
}
impl ::std::convert::From<CardFeedbackMessage> for ClientMessage {
    fn from(value: CardFeedbackMessage) -> Self {
        Self::CardFeedbackMessage(value)
    }
}
impl ::std::convert::From<InterruptMessage> for ClientMessage {
    fn from(value: InterruptMessage) -> Self {
        Self::InterruptMessage(value)
    }
}
impl ::std::convert::From<SeatClaimMessage> for ClientMessage {
    fn from(value: SeatClaimMessage) -> Self {
        Self::SeatClaimMessage(value)
    }
}
impl ::std::convert::From<JoinAcceptMessage> for ClientMessage {
    fn from(value: JoinAcceptMessage) -> Self {
        Self::JoinAcceptMessage(value)
    }
}
///`CompanySettings`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct CompanySettings {
    pub listener_help_enabled: bool,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub listener_help_hours_cap: ::std::option::Option<f64>,
    pub notice_required: bool,
    pub reports_enabled: bool,
    pub retention_days: i64,
}
///`DevSayRequest`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct DevSayRequest {
    pub source: AudioSource,
    pub speaker_user_id: ::std::string::String,
    pub text: ::std::string::String,
}
///`DevicePairRequest`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct DevicePairRequest {
    pub pairing_code: ::std::string::String,
    pub room_id: ::std::string::String,
}
///`DevicePaired`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct DevicePaired {
    pub device_id: ::std::string::String,
}
///`DeviceSessionRequest`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct DeviceSessionRequest {
    pub mode: DeviceSessionRequestMode,
}
///`DeviceSessionRequestMode`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum DeviceSessionRequestMode {
    #[serde(rename = "meeting")]
    Meeting,
}
impl ::std::fmt::Display for DeviceSessionRequestMode {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Meeting => f.write_str("meeting"),
        }
    }
}
impl ::std::str::FromStr for DeviceSessionRequestMode {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "meeting" => Ok(Self::Meeting),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for DeviceSessionRequestMode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for DeviceSessionRequestMode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`DeviceToken`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct DeviceToken {
    pub device_token: ::std::string::String,
    pub room_id: ::std::string::String,
}
///`DeviceTokenRequest`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct DeviceTokenRequest {
    pub secret: ::std::string::String,
    pub serial: ::std::string::String,
}
///`Digest`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Digest {
    pub encouragement: ::std::string::String,
    pub meetings: i64,
    pub moved: ::std::vec::Vec<DigestMove>,
    pub week: ::std::string::String,
    pub words_needed: ::std::vec::Vec<ReportWordNeeded>,
}
///`DigestMove`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct DigestMove {
    pub expression: ::std::string::String,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub from: ::std::option::Option<LearningState>,
    pub language: Language,
    pub to: LearningState,
}
///`DoaMessage`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct DoaMessage {
    pub angle_deg: f64,
    pub at_ms: i64,
    pub energy: f64,
    #[serde(rename = "type")]
    pub type_: DoaMessageType,
}
///`DoaMessageType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum DoaMessageType {
    #[serde(rename = "doa")]
    Doa,
}
impl ::std::fmt::Display for DoaMessageType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Doa => f.write_str("doa"),
        }
    }
}
impl ::std::str::FromStr for DoaMessageType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "doa" => Ok(Self::Doa),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for DoaMessageType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for DoaMessageType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`ErrorBody`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct ErrorBody {
    pub code: ::std::string::String,
    pub message: ::std::string::String,
}
///`FeedbackVerdict`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum FeedbackVerdict {
    #[serde(rename = "helpful")]
    Helpful,
    #[serde(rename = "wrong")]
    Wrong,
    #[serde(rename = "dismissed")]
    Dismissed,
}
impl ::std::fmt::Display for FeedbackVerdict {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Helpful => f.write_str("helpful"),
            Self::Wrong => f.write_str("wrong"),
            Self::Dismissed => f.write_str("dismissed"),
        }
    }
}
impl ::std::str::FromStr for FeedbackVerdict {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "helpful" => Ok(Self::Helpful),
            "wrong" => Ok(Self::Wrong),
            "dismissed" => Ok(Self::Dismissed),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for FeedbackVerdict {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for FeedbackVerdict {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`FrameHeader`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct FrameHeader {
    pub sequence: u32,
    pub source: FrameHeaderSource,
}
///`FrameHeaderSource`
#[derive(::serde::Serialize, Clone, Debug)]
#[serde(transparent)]
pub struct FrameHeaderSource(i64);
impl ::std::ops::Deref for FrameHeaderSource {
    type Target = i64;
    fn deref(&self) -> &i64 {
        &self.0
    }
}
impl ::std::convert::From<FrameHeaderSource> for i64 {
    fn from(value: FrameHeaderSource) -> Self {
        value.0
    }
}
impl ::std::str::FromStr for FrameHeaderSource {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value
            .parse::<i64>()
            .map_err(|e| ::std::string::ToString::to_string(&e).into())
            .and_then(Self::try_from)
    }
}
impl ::std::convert::TryFrom<i64> for FrameHeaderSource {
    type Error = self::error::ConversionError;
    fn try_from(
        value: i64,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if ![1_i64, 2_i64, 3_i64, 16_i64].contains(&value) {
            Err("invalid value".into())
        } else {
            Ok(Self(value))
        }
    }
}
impl<'de> ::serde::Deserialize<'de> for FrameHeaderSource {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        Self::try_from(<i64>::deserialize(deserializer)?)
            .map_err(|e| { <D::Error as ::serde::de::Error>::custom(e.to_string()) })
    }
}
///`GuestCreateRequest`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct GuestCreateRequest {
    pub display_name: ::std::string::String,
    pub email: ::std::string::String,
    pub learning_language: Language,
    pub native_language: Language,
}
///`GuestCreated`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct GuestCreated {
    pub user_id: ::std::string::String,
}
///`IgnisSpeakingEndedEvent`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct IgnisSpeakingEndedEvent {
    pub at: ::std::string::String,
    pub event_id: ::std::string::String,
    pub payload: IgnisSpeakingEndedPayload,
    pub seq: u64,
    pub session_id: ::std::string::String,
    #[serde(rename = "type")]
    pub type_: IgnisSpeakingEndedEventType,
    pub v: IgnisSpeakingEndedEventV,
}
///`IgnisSpeakingEndedEventType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum IgnisSpeakingEndedEventType {
    #[serde(rename = "ignis.speaking.ended")]
    IgnisSpeakingEnded,
}
impl ::std::fmt::Display for IgnisSpeakingEndedEventType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::IgnisSpeakingEnded => f.write_str("ignis.speaking.ended"),
        }
    }
}
impl ::std::str::FromStr for IgnisSpeakingEndedEventType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "ignis.speaking.ended" => Ok(Self::IgnisSpeakingEnded),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for IgnisSpeakingEndedEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for IgnisSpeakingEndedEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`IgnisSpeakingEndedEventV`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum IgnisSpeakingEndedEventV {
    #[serde(rename = "1.0")]
    X10,
}
impl ::std::fmt::Display for IgnisSpeakingEndedEventV {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::X10 => f.write_str("1.0"),
        }
    }
}
impl ::std::str::FromStr for IgnisSpeakingEndedEventV {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "1.0" => Ok(Self::X10),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for IgnisSpeakingEndedEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for IgnisSpeakingEndedEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`IgnisSpeakingEndedPayload`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct IgnisSpeakingEndedPayload {
    pub interrupted: bool,
    pub reason: SpeakingReason,
}
///`IgnisSpeakingEvent`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct IgnisSpeakingEvent {
    pub at: ::std::string::String,
    pub event_id: ::std::string::String,
    pub payload: IgnisSpeakingPayload,
    pub seq: u64,
    pub session_id: ::std::string::String,
    #[serde(rename = "type")]
    pub type_: IgnisSpeakingEventType,
    pub v: IgnisSpeakingEventV,
}
///`IgnisSpeakingEventType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum IgnisSpeakingEventType {
    #[serde(rename = "ignis.speaking")]
    IgnisSpeaking,
}
impl ::std::fmt::Display for IgnisSpeakingEventType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::IgnisSpeaking => f.write_str("ignis.speaking"),
        }
    }
}
impl ::std::str::FromStr for IgnisSpeakingEventType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "ignis.speaking" => Ok(Self::IgnisSpeaking),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for IgnisSpeakingEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for IgnisSpeakingEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`IgnisSpeakingEventV`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum IgnisSpeakingEventV {
    #[serde(rename = "1.0")]
    X10,
}
impl ::std::fmt::Display for IgnisSpeakingEventV {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::X10 => f.write_str("1.0"),
        }
    }
}
impl ::std::str::FromStr for IgnisSpeakingEventV {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "1.0" => Ok(Self::X10),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for IgnisSpeakingEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for IgnisSpeakingEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`IgnisSpeakingPayload`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct IgnisSpeakingPayload {
    pub language: Language,
    pub reason: SpeakingReason,
    pub text: ::std::string::String,
}
///`Integration`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Integration {
    pub provider: IntegrationProvider,
    pub status: IntegrationStatus,
}
///`IntegrationProvider`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum IntegrationProvider {
    #[serde(rename = "google")]
    Google,
    #[serde(rename = "microsoft")]
    Microsoft,
    #[serde(rename = "slack")]
    Slack,
}
impl ::std::fmt::Display for IntegrationProvider {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Google => f.write_str("google"),
            Self::Microsoft => f.write_str("microsoft"),
            Self::Slack => f.write_str("slack"),
        }
    }
}
impl ::std::str::FromStr for IntegrationProvider {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "google" => Ok(Self::Google),
            "microsoft" => Ok(Self::Microsoft),
            "slack" => Ok(Self::Slack),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for IntegrationProvider {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for IntegrationProvider {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`IntegrationRedirect`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct IntegrationRedirect {
    pub redirect_url: ::std::string::String,
}
///`IntegrationStatus`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum IntegrationStatus {
    #[serde(rename = "connected")]
    Connected,
    #[serde(rename = "pending")]
    Pending,
    #[serde(rename = "error")]
    Error,
}
impl ::std::fmt::Display for IntegrationStatus {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Connected => f.write_str("connected"),
            Self::Pending => f.write_str("pending"),
            Self::Error => f.write_str("error"),
        }
    }
}
impl ::std::str::FromStr for IntegrationStatus {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "connected" => Ok(Self::Connected),
            "pending" => Ok(Self::Pending),
            "error" => Ok(Self::Error),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for IntegrationStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for IntegrationStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`IntegrationsList`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct IntegrationsList {
    pub items: ::std::vec::Vec<Integration>,
}
///`InterruptMessage`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct InterruptMessage {
    #[serde(rename = "type")]
    pub type_: InterruptMessageType,
}
///`InterruptMessageType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum InterruptMessageType {
    #[serde(rename = "interrupt")]
    Interrupt,
}
impl ::std::fmt::Display for InterruptMessageType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Interrupt => f.write_str("interrupt"),
        }
    }
}
impl ::std::str::FromStr for InterruptMessageType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "interrupt" => Ok(Self::Interrupt),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for InterruptMessageType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for InterruptMessageType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`JoinAcceptMessage`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct JoinAcceptMessage {
    #[serde(rename = "type")]
    pub type_: JoinAcceptMessageType,
}
///`JoinAcceptMessageType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum JoinAcceptMessageType {
    #[serde(rename = "join.accept")]
    JoinAccept,
}
impl ::std::fmt::Display for JoinAcceptMessageType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::JoinAccept => f.write_str("join.accept"),
        }
    }
}
impl ::std::str::FromStr for JoinAcceptMessageType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "join.accept" => Ok(Self::JoinAccept),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for JoinAcceptMessageType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for JoinAcceptMessageType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`JoinRequestedEvent`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct JoinRequestedEvent {
    pub at: ::std::string::String,
    pub event_id: ::std::string::String,
    pub payload: JoinRequestedPayload,
    pub seq: u64,
    pub session_id: ::std::string::String,
    #[serde(rename = "type")]
    pub type_: JoinRequestedEventType,
    pub v: JoinRequestedEventV,
}
///`JoinRequestedEventType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum JoinRequestedEventType {
    #[serde(rename = "join.requested")]
    JoinRequested,
}
impl ::std::fmt::Display for JoinRequestedEventType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::JoinRequested => f.write_str("join.requested"),
        }
    }
}
impl ::std::str::FromStr for JoinRequestedEventType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "join.requested" => Ok(Self::JoinRequested),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for JoinRequestedEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for JoinRequestedEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`JoinRequestedEventV`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum JoinRequestedEventV {
    #[serde(rename = "1.0")]
    X10,
}
impl ::std::fmt::Display for JoinRequestedEventV {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::X10 => f.write_str("1.0"),
        }
    }
}
impl ::std::str::FromStr for JoinRequestedEventV {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "1.0" => Ok(Self::X10),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for JoinRequestedEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for JoinRequestedEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`JoinRequestedPayload`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct JoinRequestedPayload {
    pub count: u64,
}
///`Language`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum Language {
    #[serde(rename = "en")]
    En,
    #[serde(rename = "pt-BR")]
    PtBr,
    #[serde(rename = "es-419")]
    Es419,
}
impl ::std::fmt::Display for Language {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::En => f.write_str("en"),
            Self::PtBr => f.write_str("pt-BR"),
            Self::Es419 => f.write_str("es-419"),
        }
    }
}
impl ::std::str::FromStr for Language {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "en" => Ok(Self::En),
            "pt-BR" => Ok(Self::PtBr),
            "es-419" => Ok(Self::Es419),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for Language {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Language {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`LearningEvent`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct LearningEvent {
    pub expression: ::std::string::String,
    pub first_signal: Signal,
    pub language: Language,
    pub learning_event_id: ::std::string::String,
    pub learning_state: LearningState,
    pub meaning: ::std::string::String,
    pub moments: i64,
    pub state_history: ::std::vec::Vec<StateHistoryEntry>,
    pub user_id: ::std::string::String,
}
///`LearningEventUpdatedEvent`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct LearningEventUpdatedEvent {
    pub at: ::std::string::String,
    pub event_id: ::std::string::String,
    pub payload: LearningEvent,
    pub seq: u64,
    pub session_id: ::std::string::String,
    #[serde(rename = "type")]
    pub type_: LearningEventUpdatedEventType,
    pub v: LearningEventUpdatedEventV,
}
///`LearningEventUpdatedEventType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum LearningEventUpdatedEventType {
    #[serde(rename = "learning_event.updated")]
    LearningEventUpdated,
}
impl ::std::fmt::Display for LearningEventUpdatedEventType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::LearningEventUpdated => f.write_str("learning_event.updated"),
        }
    }
}
impl ::std::str::FromStr for LearningEventUpdatedEventType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "learning_event.updated" => Ok(Self::LearningEventUpdated),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for LearningEventUpdatedEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LearningEventUpdatedEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`LearningEventUpdatedEventV`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum LearningEventUpdatedEventV {
    #[serde(rename = "1.0")]
    X10,
}
impl ::std::fmt::Display for LearningEventUpdatedEventV {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::X10 => f.write_str("1.0"),
        }
    }
}
impl ::std::str::FromStr for LearningEventUpdatedEventV {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "1.0" => Ok(Self::X10),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for LearningEventUpdatedEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LearningEventUpdatedEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`LearningState`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum LearningState {
    #[serde(rename = "DISCOVERED")]
    Discovered,
    #[serde(rename = "ASSISTED")]
    Assisted,
    #[serde(rename = "REINFORCED")]
    Reinforced,
    #[serde(rename = "USED_INDEPENDENTLY")]
    UsedIndependently,
}
impl ::std::fmt::Display for LearningState {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Discovered => f.write_str("DISCOVERED"),
            Self::Assisted => f.write_str("ASSISTED"),
            Self::Reinforced => f.write_str("REINFORCED"),
            Self::UsedIndependently => f.write_str("USED_INDEPENDENTLY"),
        }
    }
}
impl ::std::str::FromStr for LearningState {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "DISCOVERED" => Ok(Self::Discovered),
            "ASSISTED" => Ok(Self::Assisted),
            "REINFORCED" => Ok(Self::Reinforced),
            "USED_INDEPENDENTLY" => Ok(Self::UsedIndependently),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for LearningState {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for LearningState {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`MagicLinkAccepted`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug, Default)]
#[serde(deny_unknown_fields)]
pub struct MagicLinkAccepted {}
///`MagicLinkExchangeRequest`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct MagicLinkExchangeRequest {
    pub token: ::std::string::String,
}
///`MagicLinkRequest`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct MagicLinkRequest {
    pub email: ::std::string::String,
}
///`Me`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Me {
    pub company_id: ::std::string::String,
    pub display_name: ::std::string::String,
    pub email: ::std::string::String,
    pub learning_language: Language,
    pub native_language: Language,
    pub notice_required: bool,
    pub role: Role,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub team: ::std::option::Option<::std::string::String>,
    pub user_id: ::std::string::String,
}
///`MeUpdateRequest`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug, Default)]
#[serde(deny_unknown_fields)]
pub struct MeUpdateRequest {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub display_name: ::std::option::Option<::std::string::String>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub learning_language: ::std::option::Option<Language>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub native_language: ::std::option::Option<Language>,
}
///`MeaningSource`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum MeaningSource {
    #[serde(rename = "glossary")]
    Glossary,
    #[serde(rename = "model")]
    Model,
}
impl ::std::fmt::Display for MeaningSource {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Glossary => f.write_str("glossary"),
            Self::Model => f.write_str("model"),
        }
    }
}
impl ::std::str::FromStr for MeaningSource {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "glossary" => Ok(Self::Glossary),
            "model" => Ok(Self::Model),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for MeaningSource {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for MeaningSource {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`MeetingHint`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct MeetingHint {
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub calendar_event_id: ::std::option::Option<::std::string::String>,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub join_code: ::std::option::Option<::std::string::String>,
}
///`MeetingSessionCreated`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct MeetingSessionCreated {
    pub meeting_id: ::std::string::String,
    pub profile: Profile,
    pub session_id: ::std::string::String,
    pub stream_url: ::std::string::String,
}
///`Member`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Member {
    pub display_name: ::std::string::String,
    pub email: ::std::string::String,
    pub role: Role,
    pub status: MemberStatus,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub team: ::std::option::Option<::std::string::String>,
    pub user_id: ::std::string::String,
}
///`MemberCreateRequest`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct MemberCreateRequest {
    pub display_name: ::std::string::String,
    pub email: ::std::string::String,
    pub learning_language: Language,
    pub native_language: Language,
    pub role: Role,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub team: ::std::option::Option<::std::string::String>,
}
///`MemberStatus`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum MemberStatus {
    #[serde(rename = "active")]
    Active,
    #[serde(rename = "deactivated")]
    Deactivated,
}
impl ::std::fmt::Display for MemberStatus {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Active => f.write_str("active"),
            Self::Deactivated => f.write_str("deactivated"),
        }
    }
}
impl ::std::str::FromStr for MemberStatus {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "active" => Ok(Self::Active),
            "deactivated" => Ok(Self::Deactivated),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for MemberStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for MemberStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`MemberUpdateRequest`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug, Default)]
#[serde(deny_unknown_fields)]
pub struct MemberUpdateRequest {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub role: ::std::option::Option<Role>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub status: ::std::option::Option<MemberStatus>,
}
///`MembersPage`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct MembersPage {
    pub items: ::std::vec::Vec<Member>,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub next_cursor: ::std::option::Option<::std::string::String>,
}
///`MistakeKind`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum MistakeKind {
    #[serde(rename = "grammar")]
    Grammar,
    #[serde(rename = "word_choice")]
    WordChoice,
    #[serde(rename = "false_friend")]
    FalseFriend,
}
impl ::std::fmt::Display for MistakeKind {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Grammar => f.write_str("grammar"),
            Self::WordChoice => f.write_str("word_choice"),
            Self::FalseFriend => f.write_str("false_friend"),
        }
    }
}
impl ::std::str::FromStr for MistakeKind {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "grammar" => Ok(Self::Grammar),
            "word_choice" => Ok(Self::WordChoice),
            "false_friend" => Ok(Self::FalseFriend),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for MistakeKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for MistakeKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`MistakeTopic`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum MistakeTopic {
    #[serde(rename = "verb_tense")]
    VerbTense,
    #[serde(rename = "verb_form")]
    VerbForm,
    #[serde(rename = "agreement")]
    Agreement,
    #[serde(rename = "articles")]
    Articles,
    #[serde(rename = "prepositions")]
    Prepositions,
    #[serde(rename = "pronouns")]
    Pronouns,
    #[serde(rename = "plurals")]
    Plurals,
    #[serde(rename = "word_order")]
    WordOrder,
    #[serde(rename = "word_choice")]
    WordChoice,
    #[serde(rename = "false_friend")]
    FalseFriend,
    #[serde(rename = "other")]
    Other,
}
impl ::std::fmt::Display for MistakeTopic {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::VerbTense => f.write_str("verb_tense"),
            Self::VerbForm => f.write_str("verb_form"),
            Self::Agreement => f.write_str("agreement"),
            Self::Articles => f.write_str("articles"),
            Self::Prepositions => f.write_str("prepositions"),
            Self::Pronouns => f.write_str("pronouns"),
            Self::Plurals => f.write_str("plurals"),
            Self::WordOrder => f.write_str("word_order"),
            Self::WordChoice => f.write_str("word_choice"),
            Self::FalseFriend => f.write_str("false_friend"),
            Self::Other => f.write_str("other"),
        }
    }
}
impl ::std::str::FromStr for MistakeTopic {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "verb_tense" => Ok(Self::VerbTense),
            "verb_form" => Ok(Self::VerbForm),
            "agreement" => Ok(Self::Agreement),
            "articles" => Ok(Self::Articles),
            "prepositions" => Ok(Self::Prepositions),
            "pronouns" => Ok(Self::Pronouns),
            "plurals" => Ok(Self::Plurals),
            "word_order" => Ok(Self::WordOrder),
            "word_choice" => Ok(Self::WordChoice),
            "false_friend" => Ok(Self::FalseFriend),
            "other" => Ok(Self::Other),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for MistakeTopic {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for MistakeTopic {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`Participant`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Participant {
    pub display_name: ::std::string::String,
    pub on_ignis: bool,
    pub user_id: ::std::string::String,
}
///`PersonalIntegrationProvider`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum PersonalIntegrationProvider {
    #[serde(rename = "google")]
    Google,
    #[serde(rename = "microsoft")]
    Microsoft,
}
impl ::std::fmt::Display for PersonalIntegrationProvider {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Google => f.write_str("google"),
            Self::Microsoft => f.write_str("microsoft"),
        }
    }
}
impl ::std::str::FromStr for PersonalIntegrationProvider {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "google" => Ok(Self::Google),
            "microsoft" => Ok(Self::Microsoft),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for PersonalIntegrationProvider {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for PersonalIntegrationProvider {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`PracticeStartRequest`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug, Default)]
#[serde(deny_unknown_fields)]
pub struct PracticeStartRequest {}
///`Profile`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum Profile {
    #[serde(rename = "team")]
    Team,
    #[serde(rename = "boardroom")]
    Boardroom,
}
impl ::std::fmt::Display for Profile {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Team => f.write_str("team"),
            Self::Boardroom => f.write_str("boardroom"),
        }
    }
}
impl ::std::str::FromStr for Profile {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "team" => Ok(Self::Team),
            "boardroom" => Ok(Self::Boardroom),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for Profile {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Profile {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`Report`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Report {
    pub body: ReportBody,
    pub created_at: ::std::string::String,
    pub report_id: ::std::string::String,
    pub session_id: ::std::string::String,
}
///`ReportBody`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct ReportBody {
    pub focus_next: ::std::string::String,
    pub mistakes: ::std::vec::Vec<ReportMistake>,
    pub my_sentences: ::std::vec::Vec<ReportSentence>,
    pub went_well: ::std::vec::Vec<::std::string::String>,
    pub words_needed: ::std::vec::Vec<ReportWordNeeded>,
}
///`ReportMistake`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct ReportMistake {
    pub better: ::std::string::String,
    pub count: i64,
    pub kind: MistakeKind,
    pub said: ::std::string::String,
    pub topic: MistakeTopic,
    pub why: ::std::string::String,
}
///`ReportReadyEvent`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct ReportReadyEvent {
    pub at: ::std::string::String,
    pub event_id: ::std::string::String,
    pub payload: ReportReadyPayload,
    pub seq: u64,
    pub session_id: ::std::string::String,
    #[serde(rename = "type")]
    pub type_: ReportReadyEventType,
    pub v: ReportReadyEventV,
}
///`ReportReadyEventType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum ReportReadyEventType {
    #[serde(rename = "report.ready")]
    ReportReady,
}
impl ::std::fmt::Display for ReportReadyEventType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::ReportReady => f.write_str("report.ready"),
        }
    }
}
impl ::std::str::FromStr for ReportReadyEventType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "report.ready" => Ok(Self::ReportReady),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for ReportReadyEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ReportReadyEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`ReportReadyEventV`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum ReportReadyEventV {
    #[serde(rename = "1.0")]
    X10,
}
impl ::std::fmt::Display for ReportReadyEventV {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::X10 => f.write_str("1.0"),
        }
    }
}
impl ::std::str::FromStr for ReportReadyEventV {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "1.0" => Ok(Self::X10),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for ReportReadyEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ReportReadyEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`ReportReadyPayload`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct ReportReadyPayload {
    pub report_id: ::std::string::String,
    pub session_id: ::std::string::String,
}
///`ReportSentence`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct ReportSentence {
    pub better: ::std::string::String,
    pub segment_id: ::std::string::String,
    pub text: ::std::string::String,
    pub topic: MistakeTopic,
}
///`ReportSummary`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct ReportSummary {
    pub created_at: ::std::string::String,
    pub report_id: ::std::string::String,
    pub session_id: ::std::string::String,
}
///`ReportWordNeeded`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct ReportWordNeeded {
    pub expression: ::std::string::String,
    pub meaning: ::std::string::String,
    pub times: i64,
}
///`ReportsPage`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct ReportsPage {
    pub items: ::std::vec::Vec<ReportSummary>,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub next_cursor: ::std::option::Option<::std::string::String>,
}
///`Role`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum Role {
    #[serde(rename = "admin")]
    Admin,
    #[serde(rename = "member")]
    Member,
    #[serde(rename = "guest")]
    Guest,
}
impl ::std::fmt::Display for Role {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Admin => f.write_str("admin"),
            Self::Member => f.write_str("member"),
            Self::Guest => f.write_str("guest"),
        }
    }
}
impl ::std::str::FromStr for Role {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "admin" => Ok(Self::Admin),
            "member" => Ok(Self::Member),
            "guest" => Ok(Self::Guest),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for Role {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Role {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`Room`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Room {
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub device_id: ::std::option::Option<::std::string::String>,
    pub greeting_on: bool,
    pub interpreter_allowed: bool,
    pub join_code: ::std::string::String,
    pub name: ::std::string::String,
    pub profile: Profile,
    pub room_id: ::std::string::String,
}
///`RoomCreateRequest`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct RoomCreateRequest {
    pub name: ::std::string::String,
}
///`RoomJoinRequest`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug, Default)]
#[serde(deny_unknown_fields)]
pub struct RoomJoinRequest {}
///`RoomUpdateRequest`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug, Default)]
#[serde(deny_unknown_fields)]
pub struct RoomUpdateRequest {
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub greeting_on: ::std::option::Option<bool>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub interpreter_allowed: ::std::option::Option<bool>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub name: ::std::option::Option<::std::string::String>,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub profile: ::std::option::Option<Profile>,
}
///`RoomsList`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct RoomsList {
    pub items: ::std::vec::Vec<Room>,
}
///`SeatClaimMessage`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct SeatClaimMessage {
    #[serde(rename = "type")]
    pub type_: SeatClaimMessageType,
}
///`SeatClaimMessageType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum SeatClaimMessageType {
    #[serde(rename = "seat.claim")]
    SeatClaim,
}
impl ::std::fmt::Display for SeatClaimMessageType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::SeatClaim => f.write_str("seat.claim"),
        }
    }
}
impl ::std::str::FromStr for SeatClaimMessageType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "seat.claim" => Ok(Self::SeatClaim),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for SeatClaimMessageType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for SeatClaimMessageType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`SeatStateEvent`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct SeatStateEvent {
    pub at: ::std::string::String,
    pub event_id: ::std::string::String,
    pub payload: SeatStatePayload,
    pub seq: u64,
    pub session_id: ::std::string::String,
    #[serde(rename = "type")]
    pub type_: SeatStateEventType,
    pub v: SeatStateEventV,
}
///`SeatStateEventType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum SeatStateEventType {
    #[serde(rename = "seat.state")]
    SeatState,
}
impl ::std::fmt::Display for SeatStateEventType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::SeatState => f.write_str("seat.state"),
        }
    }
}
impl ::std::str::FromStr for SeatStateEventType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "seat.state" => Ok(Self::SeatState),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for SeatStateEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for SeatStateEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`SeatStateEventV`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum SeatStateEventV {
    #[serde(rename = "1.0")]
    X10,
}
impl ::std::fmt::Display for SeatStateEventV {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::X10 => f.write_str("1.0"),
        }
    }
}
impl ::std::str::FromStr for SeatStateEventV {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "1.0" => Ok(Self::X10),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for SeatStateEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for SeatStateEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`SeatStatePayload`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct SeatStatePayload {
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub angle_deg: ::std::option::Option<f64>,
    pub bound: bool,
}
///`ServerErrorEvent`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct ServerErrorEvent {
    pub at: ::std::string::String,
    pub event_id: ::std::string::String,
    pub payload: ErrorBody,
    pub seq: u64,
    pub session_id: ::std::string::String,
    #[serde(rename = "type")]
    pub type_: ServerErrorEventType,
    pub v: ServerErrorEventV,
}
///`ServerErrorEventType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum ServerErrorEventType {
    #[serde(rename = "error")]
    Error,
}
impl ::std::fmt::Display for ServerErrorEventType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Error => f.write_str("error"),
        }
    }
}
impl ::std::str::FromStr for ServerErrorEventType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "error" => Ok(Self::Error),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for ServerErrorEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ServerErrorEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`ServerErrorEventV`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum ServerErrorEventV {
    #[serde(rename = "1.0")]
    X10,
}
impl ::std::fmt::Display for ServerErrorEventV {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::X10 => f.write_str("1.0"),
        }
    }
}
impl ::std::str::FromStr for ServerErrorEventV {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "1.0" => Ok(Self::X10),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for ServerErrorEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ServerErrorEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`ServerEvent`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(untagged)]
pub enum ServerEvent {
    SessionStateEvent(SessionStateEvent),
    TranscriptLineEvent(TranscriptLineEvent),
    CardShownEvent(CardShownEvent),
    CardClearedEvent(CardClearedEvent),
    SuggestionShownEvent(SuggestionShownEvent),
    TranslationEvent(TranslationEvent),
    IgnisSpeakingEvent(IgnisSpeakingEvent),
    IgnisSpeakingEndedEvent(IgnisSpeakingEndedEvent),
    LearningEventUpdatedEvent(LearningEventUpdatedEvent),
    ReportReadyEvent(ReportReadyEvent),
    ServerErrorEvent(ServerErrorEvent),
    SeatStateEvent(SeatStateEvent),
    JoinRequestedEvent(JoinRequestedEvent),
}
impl ::std::convert::From<SessionStateEvent> for ServerEvent {
    fn from(value: SessionStateEvent) -> Self {
        Self::SessionStateEvent(value)
    }
}
impl ::std::convert::From<TranscriptLineEvent> for ServerEvent {
    fn from(value: TranscriptLineEvent) -> Self {
        Self::TranscriptLineEvent(value)
    }
}
impl ::std::convert::From<CardShownEvent> for ServerEvent {
    fn from(value: CardShownEvent) -> Self {
        Self::CardShownEvent(value)
    }
}
impl ::std::convert::From<CardClearedEvent> for ServerEvent {
    fn from(value: CardClearedEvent) -> Self {
        Self::CardClearedEvent(value)
    }
}
impl ::std::convert::From<SuggestionShownEvent> for ServerEvent {
    fn from(value: SuggestionShownEvent) -> Self {
        Self::SuggestionShownEvent(value)
    }
}
impl ::std::convert::From<TranslationEvent> for ServerEvent {
    fn from(value: TranslationEvent) -> Self {
        Self::TranslationEvent(value)
    }
}
impl ::std::convert::From<IgnisSpeakingEvent> for ServerEvent {
    fn from(value: IgnisSpeakingEvent) -> Self {
        Self::IgnisSpeakingEvent(value)
    }
}
impl ::std::convert::From<IgnisSpeakingEndedEvent> for ServerEvent {
    fn from(value: IgnisSpeakingEndedEvent) -> Self {
        Self::IgnisSpeakingEndedEvent(value)
    }
}
impl ::std::convert::From<LearningEventUpdatedEvent> for ServerEvent {
    fn from(value: LearningEventUpdatedEvent) -> Self {
        Self::LearningEventUpdatedEvent(value)
    }
}
impl ::std::convert::From<ReportReadyEvent> for ServerEvent {
    fn from(value: ReportReadyEvent) -> Self {
        Self::ReportReadyEvent(value)
    }
}
impl ::std::convert::From<ServerErrorEvent> for ServerEvent {
    fn from(value: ServerErrorEvent) -> Self {
        Self::ServerErrorEvent(value)
    }
}
impl ::std::convert::From<SeatStateEvent> for ServerEvent {
    fn from(value: SeatStateEvent) -> Self {
        Self::SeatStateEvent(value)
    }
}
impl ::std::convert::From<JoinRequestedEvent> for ServerEvent {
    fn from(value: JoinRequestedEvent) -> Self {
        Self::JoinRequestedEvent(value)
    }
}
///`SessionCreated`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct SessionCreated {
    pub session_id: ::std::string::String,
    pub stream_url: ::std::string::String,
}
///`SessionMode`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum SessionMode {
    #[serde(rename = "meeting")]
    Meeting,
    #[serde(rename = "practice")]
    Practice,
    #[serde(rename = "voice_enrol")]
    VoiceEnrol,
}
impl ::std::fmt::Display for SessionMode {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Meeting => f.write_str("meeting"),
            Self::Practice => f.write_str("practice"),
            Self::VoiceEnrol => f.write_str("voice_enrol"),
        }
    }
}
impl ::std::str::FromStr for SessionMode {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "meeting" => Ok(Self::Meeting),
            "practice" => Ok(Self::Practice),
            "voice_enrol" => Ok(Self::VoiceEnrol),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for SessionMode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for SessionMode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`SessionStartMessage`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct SessionStartMessage {
    pub client: ClientInfo,
    pub meeting_hint: MeetingHint,
    pub mode: SessionMode,
    pub profile: Profile,
    pub sources: ::std::vec::Vec<AudioSource>,
    #[serde(rename = "type")]
    pub type_: SessionStartMessageType,
}
///`SessionStartMessageType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum SessionStartMessageType {
    #[serde(rename = "session.start")]
    SessionStart,
}
impl ::std::fmt::Display for SessionStartMessageType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::SessionStart => f.write_str("session.start"),
        }
    }
}
impl ::std::str::FromStr for SessionStartMessageType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "session.start" => Ok(Self::SessionStart),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for SessionStartMessageType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for SessionStartMessageType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`SessionStateEvent`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct SessionStateEvent {
    pub at: ::std::string::String,
    pub event_id: ::std::string::String,
    pub payload: SessionStatePayload,
    pub seq: u64,
    pub session_id: ::std::string::String,
    #[serde(rename = "type")]
    pub type_: SessionStateEventType,
    pub v: SessionStateEventV,
}
///`SessionStateEventType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum SessionStateEventType {
    #[serde(rename = "session.state")]
    SessionState,
}
impl ::std::fmt::Display for SessionStateEventType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::SessionState => f.write_str("session.state"),
        }
    }
}
impl ::std::str::FromStr for SessionStateEventType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "session.state" => Ok(Self::SessionState),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for SessionStateEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for SessionStateEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`SessionStateEventV`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum SessionStateEventV {
    #[serde(rename = "1.0")]
    X10,
}
impl ::std::fmt::Display for SessionStateEventV {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::X10 => f.write_str("1.0"),
        }
    }
}
impl ::std::str::FromStr for SessionStateEventV {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "1.0" => Ok(Self::X10),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for SessionStateEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for SessionStateEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`SessionStatePayload`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct SessionStatePayload {
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub meeting_id: ::std::option::Option<::std::string::String>,
    pub mode: SessionMode,
    pub participants: ::std::vec::Vec<Participant>,
    pub profile: Profile,
    pub status: SessionStatus,
}
///`SessionStatus`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum SessionStatus {
    #[serde(rename = "active")]
    Active,
    #[serde(rename = "stopped")]
    Stopped,
}
impl ::std::fmt::Display for SessionStatus {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Active => f.write_str("active"),
            Self::Stopped => f.write_str("stopped"),
        }
    }
}
impl ::std::str::FromStr for SessionStatus {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "active" => Ok(Self::Active),
            "stopped" => Ok(Self::Stopped),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for SessionStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for SessionStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`SessionStopMessage`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct SessionStopMessage {
    pub reason: ::std::string::String,
    #[serde(rename = "type")]
    pub type_: SessionStopMessageType,
}
///`SessionStopMessageType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum SessionStopMessageType {
    #[serde(rename = "session.stop")]
    SessionStop,
}
impl ::std::fmt::Display for SessionStopMessageType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::SessionStop => f.write_str("session.stop"),
        }
    }
}
impl ::std::str::FromStr for SessionStopMessageType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "session.stop" => Ok(Self::SessionStop),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for SessionStopMessageType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for SessionStopMessageType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`Signal`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum Signal {
    #[serde(rename = "code_switch")]
    CodeSwitch,
    #[serde(rename = "says_unknown")]
    SaysUnknown,
    #[serde(rename = "asks_partner")]
    AsksPartner,
    #[serde(rename = "asks_ignis")]
    AsksIgnis,
    #[serde(rename = "trails_off")]
    TrailsOff,
    #[serde(rename = "talks_around")]
    TalksAround,
    #[serde(rename = "restarts")]
    Restarts,
    #[serde(rename = "false_friend")]
    FalseFriend,
    #[serde(rename = "not_understood")]
    NotUnderstood,
    #[serde(rename = "idiom")]
    Idiom,
    #[serde(rename = "term")]
    Term,
    #[serde(rename = "misread_risk")]
    MisreadRisk,
}
impl ::std::fmt::Display for Signal {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::CodeSwitch => f.write_str("code_switch"),
            Self::SaysUnknown => f.write_str("says_unknown"),
            Self::AsksPartner => f.write_str("asks_partner"),
            Self::AsksIgnis => f.write_str("asks_ignis"),
            Self::TrailsOff => f.write_str("trails_off"),
            Self::TalksAround => f.write_str("talks_around"),
            Self::Restarts => f.write_str("restarts"),
            Self::FalseFriend => f.write_str("false_friend"),
            Self::NotUnderstood => f.write_str("not_understood"),
            Self::Idiom => f.write_str("idiom"),
            Self::Term => f.write_str("term"),
            Self::MisreadRisk => f.write_str("misread_risk"),
        }
    }
}
impl ::std::str::FromStr for Signal {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "code_switch" => Ok(Self::CodeSwitch),
            "says_unknown" => Ok(Self::SaysUnknown),
            "asks_partner" => Ok(Self::AsksPartner),
            "asks_ignis" => Ok(Self::AsksIgnis),
            "trails_off" => Ok(Self::TrailsOff),
            "talks_around" => Ok(Self::TalksAround),
            "restarts" => Ok(Self::Restarts),
            "false_friend" => Ok(Self::FalseFriend),
            "not_understood" => Ok(Self::NotUnderstood),
            "idiom" => Ok(Self::Idiom),
            "term" => Ok(Self::Term),
            "misread_risk" => Ok(Self::MisreadRisk),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for Signal {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Signal {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`Speaker`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Speaker {
    pub label: ::std::string::String,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub user_id: ::std::option::Option<::std::string::String>,
}
///`SpeakingReason`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum SpeakingReason {
    #[serde(rename = "asked_word")]
    AskedWord,
    #[serde(rename = "interpreter")]
    Interpreter,
    #[serde(rename = "practice")]
    Practice,
    #[serde(rename = "greeting")]
    Greeting,
}
impl ::std::fmt::Display for SpeakingReason {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::AskedWord => f.write_str("asked_word"),
            Self::Interpreter => f.write_str("interpreter"),
            Self::Practice => f.write_str("practice"),
            Self::Greeting => f.write_str("greeting"),
        }
    }
}
impl ::std::str::FromStr for SpeakingReason {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "asked_word" => Ok(Self::AskedWord),
            "interpreter" => Ok(Self::Interpreter),
            "practice" => Ok(Self::Practice),
            "greeting" => Ok(Self::Greeting),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for SpeakingReason {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for SpeakingReason {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`StateHistoryEntry`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct StateHistoryEntry {
    pub at: ::std::string::String,
    pub learning_state: LearningState,
}
///`SuggestionShownEvent`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct SuggestionShownEvent {
    pub at: ::std::string::String,
    pub event_id: ::std::string::String,
    pub payload: SuggestionShownPayload,
    pub seq: u64,
    pub session_id: ::std::string::String,
    #[serde(rename = "type")]
    pub type_: SuggestionShownEventType,
    pub v: SuggestionShownEventV,
}
///`SuggestionShownEventType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum SuggestionShownEventType {
    #[serde(rename = "suggestion.shown")]
    SuggestionShown,
}
impl ::std::fmt::Display for SuggestionShownEventType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::SuggestionShown => f.write_str("suggestion.shown"),
        }
    }
}
impl ::std::str::FromStr for SuggestionShownEventType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "suggestion.shown" => Ok(Self::SuggestionShown),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for SuggestionShownEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for SuggestionShownEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`SuggestionShownEventV`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum SuggestionShownEventV {
    #[serde(rename = "1.0")]
    X10,
}
impl ::std::fmt::Display for SuggestionShownEventV {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::X10 => f.write_str("1.0"),
        }
    }
}
impl ::std::str::FromStr for SuggestionShownEventV {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "1.0" => Ok(Self::X10),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for SuggestionShownEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for SuggestionShownEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`SuggestionShownPayload`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct SuggestionShownPayload {
    pub expires_at: ::std::string::String,
    pub for_intervention_id: ::std::string::String,
    pub intervention_id: ::std::string::String,
    pub language: Language,
    pub text: ::std::string::String,
}
///`Term`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Term {
    pub kind: TermKind,
    pub language: Language,
    pub meaning: ::std::string::String,
    pub meaning_language: Language,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub plain: ::std::option::Option<::std::string::String>,
    pub status: TermStatus,
    pub surface: ::std::string::String,
    pub term_id: ::std::string::String,
}
///`TermCreateRequest`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct TermCreateRequest {
    pub kind: TermKind,
    pub language: Language,
    pub meaning: ::std::string::String,
    pub meaning_language: Language,
    #[serde(skip_serializing_if = "::std::option::Option::is_none")]
    pub plain: ::std::option::Option<::std::string::String>,
    pub surface: ::std::string::String,
}
///`TermKind`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum TermKind {
    #[serde(rename = "acronym")]
    Acronym,
    #[serde(rename = "product")]
    Product,
    #[serde(rename = "client")]
    Client,
    #[serde(rename = "jargon")]
    Jargon,
    #[serde(rename = "idiom")]
    Idiom,
    #[serde(rename = "used_as_is")]
    UsedAsIs,
}
impl ::std::fmt::Display for TermKind {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Acronym => f.write_str("acronym"),
            Self::Product => f.write_str("product"),
            Self::Client => f.write_str("client"),
            Self::Jargon => f.write_str("jargon"),
            Self::Idiom => f.write_str("idiom"),
            Self::UsedAsIs => f.write_str("used_as_is"),
        }
    }
}
impl ::std::str::FromStr for TermKind {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "acronym" => Ok(Self::Acronym),
            "product" => Ok(Self::Product),
            "client" => Ok(Self::Client),
            "jargon" => Ok(Self::Jargon),
            "idiom" => Ok(Self::Idiom),
            "used_as_is" => Ok(Self::UsedAsIs),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for TermKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for TermKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`TermStatus`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum TermStatus {
    #[serde(rename = "proposed")]
    Proposed,
    #[serde(rename = "approved")]
    Approved,
    #[serde(rename = "rejected")]
    Rejected,
}
impl ::std::fmt::Display for TermStatus {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Proposed => f.write_str("proposed"),
            Self::Approved => f.write_str("approved"),
            Self::Rejected => f.write_str("rejected"),
        }
    }
}
impl ::std::str::FromStr for TermStatus {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "proposed" => Ok(Self::Proposed),
            "approved" => Ok(Self::Approved),
            "rejected" => Ok(Self::Rejected),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for TermStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for TermStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`TermsImportResult`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct TermsImportResult {
    pub imported: i64,
    pub skipped: ::std::vec::Vec<TermsImportSkipped>,
}
///`TermsImportSkipped`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct TermsImportSkipped {
    pub line: i64,
    pub reason: ::std::string::String,
}
///`TermsPage`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct TermsPage {
    pub items: ::std::vec::Vec<Term>,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub next_cursor: ::std::option::Option<::std::string::String>,
}
///`TranscriptLineEvent`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct TranscriptLineEvent {
    pub at: ::std::string::String,
    pub event_id: ::std::string::String,
    pub payload: TranscriptLinePayload,
    pub seq: u64,
    pub session_id: ::std::string::String,
    #[serde(rename = "type")]
    pub type_: TranscriptLineEventType,
    pub v: TranscriptLineEventV,
}
///`TranscriptLineEventType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum TranscriptLineEventType {
    #[serde(rename = "transcript.line")]
    TranscriptLine,
}
impl ::std::fmt::Display for TranscriptLineEventType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::TranscriptLine => f.write_str("transcript.line"),
        }
    }
}
impl ::std::str::FromStr for TranscriptLineEventType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "transcript.line" => Ok(Self::TranscriptLine),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for TranscriptLineEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for TranscriptLineEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`TranscriptLineEventV`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum TranscriptLineEventV {
    #[serde(rename = "1.0")]
    X10,
}
impl ::std::fmt::Display for TranscriptLineEventV {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::X10 => f.write_str("1.0"),
        }
    }
}
impl ::std::str::FromStr for TranscriptLineEventV {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "1.0" => Ok(Self::X10),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for TranscriptLineEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for TranscriptLineEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`TranscriptLinePayload`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct TranscriptLinePayload {
    pub at: ::std::string::String,
    #[serde(rename = "final")]
    pub final_: bool,
    pub language: Language,
    pub segment_id: ::std::string::String,
    pub speaker: Speaker,
    pub text: ::std::string::String,
}
///`TranslationEvent`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct TranslationEvent {
    pub at: ::std::string::String,
    pub event_id: ::std::string::String,
    pub payload: TranslationPayload,
    pub seq: u64,
    pub session_id: ::std::string::String,
    #[serde(rename = "type")]
    pub type_: TranslationEventType,
    pub v: TranslationEventV,
}
///`TranslationEventType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum TranslationEventType {
    #[serde(rename = "translation")]
    Translation,
}
impl ::std::fmt::Display for TranslationEventType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Translation => f.write_str("translation"),
        }
    }
}
impl ::std::str::FromStr for TranslationEventType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "translation" => Ok(Self::Translation),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for TranslationEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for TranslationEventType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`TranslationEventV`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum TranslationEventV {
    #[serde(rename = "1.0")]
    X10,
}
impl ::std::fmt::Display for TranslationEventV {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::X10 => f.write_str("1.0"),
        }
    }
}
impl ::std::str::FromStr for TranslationEventV {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "1.0" => Ok(Self::X10),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for TranslationEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for TranslationEventV {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`TranslationPayload`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct TranslationPayload {
    pub language: Language,
    pub segment_id: ::std::string::String,
    pub spoken: bool,
    pub text: ::std::string::String,
}
///`VadMessage`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct VadMessage {
    pub at_ms: i64,
    pub source: AudioSource,
    pub speaking: bool,
    #[serde(rename = "type")]
    pub type_: VadMessageType,
}
///`VadMessageType`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum VadMessageType {
    #[serde(rename = "vad")]
    Vad,
}
impl ::std::fmt::Display for VadMessageType {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Vad => f.write_str("vad"),
        }
    }
}
impl ::std::str::FromStr for VadMessageType {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "vad" => Ok(Self::Vad),
            _ => Err("invalid value".into()),
        }
    }
}
impl ::std::convert::TryFrom<&str> for VadMessageType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for VadMessageType {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
///`Voiceprint`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Voiceprint {
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub consent_at: ::std::option::Option<::std::string::String>,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub delete_after: ::std::option::Option<::std::string::String>,
    pub enrolled: bool,
}
///`VoiceprintEnrolRequest`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct VoiceprintEnrolRequest {
    pub consent_text_version: ::std::string::String,
}
///`WordsPage`
#[derive(::serde::Deserialize, ::serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct WordsPage {
    pub items: ::std::vec::Vec<LearningEvent>,
    #[serde(deserialize_with = "::std::option::Option::deserialize")]
    pub next_cursor: ::std::option::Option<::std::string::String>,
}
/// Error types.
pub mod error {
    /// Error from a `TryFrom` or `FromStr` implementation.
    pub struct ConversionError(::std::borrow::Cow<'static, str>);
    impl ::std::error::Error for ConversionError {}
    impl ::std::fmt::Display for ConversionError {
        fn fmt(
            &self,
            f: &mut ::std::fmt::Formatter<'_>,
        ) -> Result<(), ::std::fmt::Error> {
            ::std::fmt::Display::fmt(&self.0, f)
        }
    }
    impl ::std::fmt::Debug for ConversionError {
        fn fmt(
            &self,
            f: &mut ::std::fmt::Formatter<'_>,
        ) -> Result<(), ::std::fmt::Error> {
            ::std::fmt::Debug::fmt(&self.0, f)
        }
    }
    impl From<&'static str> for ConversionError {
        fn from(value: &'static str) -> Self {
            Self(value.into())
        }
    }
    impl From<String> for ConversionError {
        fn from(value: String) -> Self {
            Self(value.into())
        }
    }
}
