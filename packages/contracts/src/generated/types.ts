// Generated from schema/*.schema.json by scripts/generate.js. Do not edit.
// Regenerate with: pnpm --filter @ignis/contracts run generate

/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SessionMode".
 */
export type SessionMode = "meeting" | "practice" | "voice_enrol";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "Profile".
 */
export type Profile = "team" | "boardroom";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "AudioSource".
 */
export type AudioSource = "mic" | "system" | "room";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "FeedbackVerdict".
 */
export type FeedbackVerdict = "helpful" | "wrong" | "dismissed";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "ClientMessage".
 */
export type ClientMessage =
  | SessionStartMessage
  | SessionStopMessage
  | VadMessage
  | DoaMessage
  | CardFeedbackMessage
  | InterruptMessage
  | SeatClaimMessage
  | JoinAcceptMessage;
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "Language".
 */
export type Language = "en" | "pt-BR" | "es-419";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "Role".
 */
export type Role = "admin" | "member" | "guest";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "Signal".
 */
export type Signal =
  | "code_switch"
  | "says_unknown"
  | "asks_partner"
  | "asks_ignis"
  | "trails_off"
  | "talks_around"
  | "restarts"
  | "false_friend"
  | "not_understood"
  | "idiom"
  | "term"
  | "misread_risk";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "CardKind".
 */
export type CardKind = "word_hint" | "asked_answer" | "listener_explain" | "misread_alert";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "MeaningSource".
 */
export type MeaningSource = "glossary" | "model" | "catalogue";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "LearningState".
 */
export type LearningState = "DISCOVERED" | "ASSISTED" | "REINFORCED" | "USED_INDEPENDENTLY";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "MistakeKind".
 */
export type MistakeKind = "grammar" | "word_choice" | "false_friend";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "MistakeTopic".
 */
export type MistakeTopic =
  | "verb_tense"
  | "verb_form"
  | "agreement"
  | "articles"
  | "prepositions"
  | "pronouns"
  | "plurals"
  | "word_order"
  | "word_choice"
  | "false_friend"
  | "other";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SessionStatus".
 */
export type SessionStatus = "active" | "stopped";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SpeakingReason".
 */
export type SpeakingReason = "asked_word" | "interpreter" | "practice" | "greeting";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "TermKind".
 */
export type TermKind = "acronym" | "product" | "client" | "jargon" | "idiom" | "used_as_is";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "TermStatus".
 */
export type TermStatus = "proposed" | "approved" | "rejected";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "MemberStatus".
 */
export type MemberStatus = "active" | "deactivated";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "IntegrationProvider".
 */
export type IntegrationProvider = "google" | "microsoft" | "slack";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "PersonalIntegrationProvider".
 */
export type PersonalIntegrationProvider = "google" | "microsoft";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "IntegrationStatus".
 */
export type IntegrationStatus = "connected" | "pending" | "error";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SpanKind".
 */
export type SpanKind = "term" | "idiom" | "switch" | "culture";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "JobKind".
 */
export type JobKind = "export" | "delete";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "JobStatus".
 */
export type JobStatus = "queued" | "running" | "done" | "failed";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "AuditActorKind".
 */
export type AuditActorKind = "user" | "operator" | "scim" | "system";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "AuditAction".
 */
export type AuditAction =
  | "member.added"
  | "member.updated"
  | "member.deactivated"
  | "member.data_deleted"
  | "guest.added"
  | "term.added"
  | "term.approved"
  | "term.rejected"
  | "term.imported"
  | "settings.updated"
  | "integration.connected"
  | "integration.disconnected"
  | "room.created"
  | "room.updated"
  | "device.paired"
  | "device.revoked"
  | "sso.updated";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SsoStatus".
 */
export type SsoStatus = "none" | "pending" | "active";
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "ServerEvent".
 */
export type ServerEvent =
  | SessionStateEvent
  | TranscriptLineEvent
  | CardShownEvent
  | CardClearedEvent
  | SuggestionShownEvent
  | TranslationEvent
  | IgnisSpeakingEvent
  | IgnisSpeakingEndedEvent
  | LearningEventUpdatedEvent
  | ReportReadyEvent
  | ServerErrorEvent
  | SeatStateEvent
  | JoinRequestedEvent;

export interface ContractsRoot {}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "MeetingHint".
 */
export interface MeetingHint {
  calendar_event_id: string | null;
  join_code: string | null;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "ClientInfo".
 */
export interface ClientInfo {
  kind: string;
  version: string;
  os: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SessionStartMessage".
 */
export interface SessionStartMessage {
  type: "session.start";
  mode: SessionMode;
  profile: Profile;
  meeting_hint: MeetingHint;
  sources: AudioSource[];
  client: ClientInfo;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SessionStopMessage".
 */
export interface SessionStopMessage {
  type: "session.stop";
  reason: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "VadMessage".
 */
export interface VadMessage {
  type: "vad";
  source: AudioSource;
  speaking: boolean;
  at_ms: number;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "DoaMessage".
 */
export interface DoaMessage {
  type: "doa";
  angle_deg: number;
  energy: number;
  at_ms: number;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "CardFeedbackMessage".
 */
export interface CardFeedbackMessage {
  type: "card.feedback";
  intervention_id: string;
  verdict: FeedbackVerdict;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "InterruptMessage".
 */
export interface InterruptMessage {
  type: "interrupt";
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SeatClaimMessage".
 */
export interface SeatClaimMessage {
  type: "seat.claim";
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "JoinAcceptMessage".
 */
export interface JoinAcceptMessage {
  type: "join.accept";
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "CardCandidate".
 */
export interface CardCandidate {
  expression: string;
  meaning: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "Card".
 */
export interface Card {
  intervention_id: string;
  kind: CardKind;
  signal: Signal;
  targets: string[];
  expression: string | null;
  meaning: string | null;
  language: Language;
  plain: string | null;
  meaning_source: MeaningSource | null;
  example: string | null;
  said: string | null;
  candidates: CardCandidate[] | null;
  tier: 1 | 2;
  expires_at: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "StateHistoryEntry".
 */
export interface StateHistoryEntry {
  learning_state: LearningState;
  at: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "LearningEvent".
 */
export interface LearningEvent {
  learning_event_id: string;
  user_id: string;
  language: Language;
  expression: string;
  meaning: string;
  first_signal: Signal;
  learning_state: LearningState;
  state_history: StateHistoryEntry[];
  moments: number;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "ReportSentence".
 */
export interface ReportSentence {
  segment_id: string;
  text: string;
  better: string;
  topic: MistakeTopic;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "ReportMistake".
 */
export interface ReportMistake {
  kind: MistakeKind;
  topic: MistakeTopic;
  said: string;
  better: string;
  why: string;
  count: number;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "ReportWordNeeded".
 */
export interface ReportWordNeeded {
  expression: string;
  meaning: string;
  times: number;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "ReportBody".
 */
export interface ReportBody {
  my_sentences: ReportSentence[];
  mistakes: ReportMistake[];
  words_needed: ReportWordNeeded[];
  went_well: string[];
  focus_next: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "ErrorBody".
 */
export interface ErrorBody {
  code: string;
  message: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "FrameHeader".
 */
export interface FrameHeader {
  source: 1 | 2 | 3 | 16;
  sequence: number;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SessionCreated".
 */
export interface SessionCreated {
  session_id: string;
  stream_url: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "PracticeStartRequest".
 */
export interface PracticeStartRequest {}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "DevSayRequest".
 */
export interface DevSayRequest {
  text: string;
  speaker_user_id: string;
  source: AudioSource;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "WordsPage".
 */
export interface WordsPage {
  items: LearningEvent[];
  next_cursor: string | null;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "ReportSummary".
 */
export interface ReportSummary {
  report_id: string;
  session_id: string;
  created_at: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "ReportsPage".
 */
export interface ReportsPage {
  items: ReportSummary[];
  next_cursor: string | null;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "Report".
 */
export interface Report {
  report_id: string;
  session_id: string;
  created_at: string;
  body: ReportBody;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "DigestMove".
 */
export interface DigestMove {
  expression: string;
  language: Language;
  from: LearningState | null;
  to: LearningState;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "Digest".
 */
export interface Digest {
  week: string;
  meetings: number;
  words_needed: ReportWordNeeded[];
  moved: DigestMove[];
  encouragement: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "NextMeeting".
 */
export interface NextMeeting {
  starts_at: string | null;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "PlanSummary".
 */
export interface PlanSummary {
  plan: "pilot" | "team" | "enterprise";
  seats_used: number;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "MagicLinkRequest".
 */
export interface MagicLinkRequest {
  email: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "MagicLinkAccepted".
 */
export interface MagicLinkAccepted {}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "MagicLinkExchangeRequest".
 */
export interface MagicLinkExchangeRequest {
  token: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "AuthToken".
 */
export interface AuthToken {
  token: string;
  expires_at: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "Me".
 */
export interface Me {
  user_id: string;
  company_id: string;
  email: string;
  display_name: string;
  role: Role;
  native_language: Language;
  learning_language: Language;
  team: string | null;
  notice_required: boolean;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "MeUpdateRequest".
 */
export interface MeUpdateRequest {
  display_name?: string;
  native_language?: Language;
  learning_language?: Language;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "Member".
 */
export interface Member {
  user_id: string;
  email: string;
  display_name: string;
  role: Role;
  team: string | null;
  status: MemberStatus;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "MembersPage".
 */
export interface MembersPage {
  items: Member[];
  next_cursor: string | null;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "MemberCreateRequest".
 */
export interface MemberCreateRequest {
  email: string;
  display_name: string;
  role: Role;
  native_language: Language;
  learning_language: Language;
  team?: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "MemberUpdateRequest".
 */
export interface MemberUpdateRequest {
  role?: Role;
  status?: MemberStatus;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "Term".
 */
export interface Term {
  term_id: string;
  surface: string;
  language: Language;
  kind: TermKind;
  status: TermStatus;
  meaning: string;
  meaning_language: Language;
  plain: string | null;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "TermsPage".
 */
export interface TermsPage {
  items: Term[];
  next_cursor: string | null;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "TermCreateRequest".
 */
export interface TermCreateRequest {
  surface: string;
  language: Language;
  kind: TermKind;
  meaning: string;
  meaning_language: Language;
  plain?: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "TermsImportSkipped".
 */
export interface TermsImportSkipped {
  line: number;
  reason: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "TermsImportResult".
 */
export interface TermsImportResult {
  imported: number;
  skipped: TermsImportSkipped[];
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "IntegrationRedirect".
 */
export interface IntegrationRedirect {
  redirect_url: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "Integration".
 */
export interface Integration {
  provider: IntegrationProvider;
  status: IntegrationStatus;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "IntegrationsList".
 */
export interface IntegrationsList {
  items: Integration[];
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "CompanySettings".
 */
export interface CompanySettings {
  reports_enabled: boolean;
  notice_required: boolean;
  retention_days: number;
  listener_help_enabled: boolean;
  listener_help_hours_cap: number | null;
  report_retention_months: number;
  audit_retention_months: number;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "RoomCreateRequest".
 */
export interface RoomCreateRequest {
  name: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "Room".
 */
export interface Room {
  room_id: string;
  name: string;
  profile: Profile;
  interpreter_allowed: boolean;
  greeting_on: boolean;
  join_code: string;
  device_id: string | null;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "RoomsList".
 */
export interface RoomsList {
  items: Room[];
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "RoomUpdateRequest".
 */
export interface RoomUpdateRequest {
  name?: string;
  profile?: Profile;
  interpreter_allowed?: boolean;
  greeting_on?: boolean;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "DevicePairRequest".
 */
export interface DevicePairRequest {
  room_id: string;
  pairing_code: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "DevicePaired".
 */
export interface DevicePaired {
  device_id: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "DeviceTokenRequest".
 */
export interface DeviceTokenRequest {
  serial: string;
  secret: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "DeviceToken".
 */
export interface DeviceToken {
  device_token: string;
  room_id: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "DeviceSessionRequest".
 */
export interface DeviceSessionRequest {
  mode: "meeting";
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "RoomJoinRequest".
 */
export interface RoomJoinRequest {}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "MeetingSessionCreated".
 */
export interface MeetingSessionCreated {
  session_id: string;
  stream_url: string;
  meeting_id: string;
  profile: Profile;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "GuestCreateRequest".
 */
export interface GuestCreateRequest {
  email: string;
  display_name: string;
  native_language: Language;
  learning_language: Language;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "GuestCreated".
 */
export interface GuestCreated {
  user_id: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "Voiceprint".
 */
export interface Voiceprint {
  enrolled: boolean;
  consent_at: string | null;
  delete_after: string | null;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "VoiceprintEnrolRequest".
 */
export interface VoiceprintEnrolRequest {
  consent_text_version: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "ConsentUpdateRequest".
 */
export interface ConsentUpdateRequest {
  granted: boolean;
  text_version: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SharedTranscriptConsent".
 */
export interface SharedTranscriptConsent {
  kind: "shared_transcript";
  granted: boolean;
  at: string | null;
  text_version: string | null;
  current_text_version: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "MeetingParticipant".
 */
export interface MeetingParticipant {
  user_id: string;
  display_name: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "MeetingSummary".
 */
export interface MeetingSummary {
  meeting_id: string;
  title: string | null;
  started_at: string;
  ended_at: string;
  participants: MeetingParticipant[];
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "MeetingsPage".
 */
export interface MeetingsPage {
  items: MeetingSummary[];
  next_cursor: string | null;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SharedSpan".
 */
export interface SharedSpan {
  start: number;
  end: number;
  kind: SpanKind;
  meaning: string;
  meaning_language: Language;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SharedLine".
 */
export interface SharedLine {
  segment_id: string;
  speaker: Speaker;
  text: string;
  language: Language;
  at: string;
  spans: SharedSpan[];
  translation: string | null;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "Speaker".
 */
export interface Speaker {
  user_id: string | null;
  label: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SharedTranscript".
 */
export interface SharedTranscript {
  meeting_id: string;
  expires_at: string;
  lines: SharedLine[];
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "GuestLine".
 */
export interface GuestLine {
  segment_id: string;
  session_id: string;
  meeting_id: string | null;
  at: string;
  text: string;
  language: Language;
  expires_at: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "LinesPage".
 */
export interface LinesPage {
  items: GuestLine[];
  next_cursor: string | null;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "DataExportRequest".
 */
export interface DataExportRequest {}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "DataDeleteRequest".
 */
export interface DataDeleteRequest {
  confirm: "delete";
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "JobAccepted".
 */
export interface JobAccepted {
  job_id: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "Job".
 */
export interface Job {
  job_id: string;
  kind: JobKind;
  status: JobStatus;
  created_at: string;
  finished_at: string | null;
  download_url: string | null;
  download_expires_at: string | null;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "NeededExpression".
 */
export interface NeededExpression {
  expression: string;
  meaning: string;
  language: Language;
  people: number;
  times: number;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SharedMistake".
 */
export interface SharedMistake {
  kind: MistakeKind;
  topic: MistakeTopic;
  people: number;
  times: number;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "ExplainedTerm".
 */
export interface ExplainedTerm {
  expression: string;
  people: number;
  times: number;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "LearningStateCounts".
 */
export interface LearningStateCounts {
  DISCOVERED: number;
  ASSISTED: number;
  REINFORCED: number;
  USED_INDEPENDENTLY: number;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "WeeklyUsage".
 */
export interface WeeklyUsage {
  week: string;
  meetings: number;
  active_seats: number;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "CompanyInsights".
 */
export interface CompanyInsights {
  from: string;
  to: string;
  min_people: 3;
  suppressed: boolean;
  active_seats: number;
  meetings: number;
  needed_expressions: NeededExpression[];
  mistakes: SharedMistake[];
  terms_explained: ExplainedTerm[];
  learning_states: LearningStateCounts | null;
  weekly: WeeklyUsage[];
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "AuditActor".
 */
export interface AuditActor {
  kind: AuditActorKind;
  user_id: string | null;
  display_name: string | null;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "AuditTarget".
 */
export interface AuditTarget {
  type: string;
  id: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "AuditEvent".
 */
export interface AuditEvent {
  audit_event_id: string;
  at: string;
  actor: AuditActor;
  action: AuditAction;
  target: AuditTarget;
  details: {
    [k: string]: string;
  };
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "AuditPage".
 */
export interface AuditPage {
  items: AuditEvent[];
  next_cursor: string | null;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SsoStartRequest".
 */
export interface SsoStartRequest {
  email: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SsoStarted".
 */
export interface SsoStarted {
  redirect_url: string;
  flow_secret: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SsoExchangeRequest".
 */
export interface SsoExchangeRequest {
  code: string;
  state: string;
  flow_secret: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "CompanySso".
 */
export interface CompanySso {
  status: SsoStatus;
  required: boolean;
  domains: string[];
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "CompanySsoUpdateRequest".
 */
export interface CompanySsoUpdateRequest {
  required: boolean;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SsoPortalLinkRequest".
 */
export interface SsoPortalLinkRequest {}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SsoPortalLink".
 */
export interface SsoPortalLink {
  url: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "DirectoryEntry".
 */
export interface DirectoryEntry {
  region: string;
  api_url: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "Participant".
 */
export interface Participant {
  user_id: string;
  display_name: string;
  on_ignis: boolean;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SessionStatePayload".
 */
export interface SessionStatePayload {
  status: SessionStatus;
  mode: SessionMode;
  profile: Profile;
  meeting_id: string | null;
  participants: Participant[];
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SessionStateEvent".
 */
export interface SessionStateEvent {
  v: "1.0";
  event_id: string;
  seq: number;
  type: "session.state";
  session_id: string;
  at: string;
  payload: SessionStatePayload;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "TranscriptLinePayload".
 */
export interface TranscriptLinePayload {
  segment_id: string;
  speaker: Speaker;
  text: string;
  language: Language;
  at: string;
  final: boolean;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "TranscriptLineEvent".
 */
export interface TranscriptLineEvent {
  v: "1.0";
  event_id: string;
  seq: number;
  type: "transcript.line";
  session_id: string;
  at: string;
  payload: TranscriptLinePayload;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "CardShownEvent".
 */
export interface CardShownEvent {
  v: "1.0";
  event_id: string;
  seq: number;
  type: "card.shown";
  session_id: string;
  at: string;
  payload: Card;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "CardClearedPayload".
 */
export interface CardClearedPayload {
  intervention_id: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "CardClearedEvent".
 */
export interface CardClearedEvent {
  v: "1.0";
  event_id: string;
  seq: number;
  type: "card.cleared";
  session_id: string;
  at: string;
  payload: CardClearedPayload;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SuggestionShownPayload".
 */
export interface SuggestionShownPayload {
  intervention_id: string;
  for_intervention_id: string;
  text: string;
  language: Language;
  expires_at: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SuggestionShownEvent".
 */
export interface SuggestionShownEvent {
  v: "1.0";
  event_id: string;
  seq: number;
  type: "suggestion.shown";
  session_id: string;
  at: string;
  payload: SuggestionShownPayload;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "TranslationPayload".
 */
export interface TranslationPayload {
  segment_id: string;
  text: string;
  language: Language;
  spoken: boolean;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "TranslationEvent".
 */
export interface TranslationEvent {
  v: "1.0";
  event_id: string;
  seq: number;
  type: "translation";
  session_id: string;
  at: string;
  payload: TranslationPayload;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "IgnisSpeakingPayload".
 */
export interface IgnisSpeakingPayload {
  text: string;
  language: Language;
  reason: SpeakingReason;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "IgnisSpeakingEvent".
 */
export interface IgnisSpeakingEvent {
  v: "1.0";
  event_id: string;
  seq: number;
  type: "ignis.speaking";
  session_id: string;
  at: string;
  payload: IgnisSpeakingPayload;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "IgnisSpeakingEndedPayload".
 */
export interface IgnisSpeakingEndedPayload {
  reason: SpeakingReason;
  interrupted: boolean;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "IgnisSpeakingEndedEvent".
 */
export interface IgnisSpeakingEndedEvent {
  v: "1.0";
  event_id: string;
  seq: number;
  type: "ignis.speaking.ended";
  session_id: string;
  at: string;
  payload: IgnisSpeakingEndedPayload;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "LearningEventUpdatedEvent".
 */
export interface LearningEventUpdatedEvent {
  v: "1.0";
  event_id: string;
  seq: number;
  type: "learning_event.updated";
  session_id: string;
  at: string;
  payload: LearningEvent;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "ReportReadyPayload".
 */
export interface ReportReadyPayload {
  report_id: string;
  session_id: string;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "ReportReadyEvent".
 */
export interface ReportReadyEvent {
  v: "1.0";
  event_id: string;
  seq: number;
  type: "report.ready";
  session_id: string;
  at: string;
  payload: ReportReadyPayload;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "ServerErrorEvent".
 */
export interface ServerErrorEvent {
  v: "1.0";
  event_id: string;
  seq: number;
  type: "error";
  session_id: string;
  at: string;
  payload: ErrorBody;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SeatStatePayload".
 */
export interface SeatStatePayload {
  bound: boolean;
  angle_deg: number | null;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "SeatStateEvent".
 */
export interface SeatStateEvent {
  v: "1.0";
  event_id: string;
  seq: number;
  type: "seat.state";
  session_id: string;
  at: string;
  payload: SeatStatePayload;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "JoinRequestedPayload".
 */
export interface JoinRequestedPayload {
  count: number;
}
/**
 * This interface was referenced by `ContractsRoot`'s JSON-Schema
 * via the `definition` "JoinRequestedEvent".
 */
export interface JoinRequestedEvent {
  v: "1.0";
  event_id: string;
  seq: number;
  type: "join.requested";
  session_id: string;
  at: string;
  payload: JoinRequestedPayload;
}
