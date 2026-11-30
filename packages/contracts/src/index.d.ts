// Types of the runtime entry (index.js). Message types are generated from the schemas.
import type { ErrorObject } from "ajv";
import type {
  AudioSource,
  AuditAction,
  AuditActorKind,
  AuditPage,
  AuthToken,
  Card,
  CardKind,
  ClientMessage,
  CompanyInsights,
  CompanySettings,
  CompanySso,
  CompanySsoUpdateRequest,
  ConsentUpdateRequest,
  DataDeleteRequest,
  DataExportRequest,
  DevicePaired,
  DevicePairRequest,
  DeviceSessionRequest,
  DeviceToken,
  DeviceTokenRequest,
  DevSayRequest,
  Digest,
  DirectoryEntry,
  ErrorBody,
  FeedbackVerdict,
  FrameHeader,
  GuestCreated,
  GuestCreateRequest,
  IntegrationProvider,
  IntegrationRedirect,
  IntegrationStatus,
  IntegrationsList,
  Job,
  JobAccepted,
  JobKind,
  JobStatus,
  Language,
  LearningEvent,
  LearningState,
  LinesPage,
  MagicLinkAccepted,
  MagicLinkExchangeRequest,
  MagicLinkRequest,
  Me,
  MeaningSource,
  MeetingSessionCreated,
  MeetingsPage,
  Member,
  MemberCreateRequest,
  MemberStatus,
  MembersPage,
  MemberUpdateRequest,
  MeUpdateRequest,
  MistakeKind,
  MistakeTopic,
  NextMeeting,
  PersonalIntegrationProvider,
  PlanSummary,
  PracticeStartRequest,
  Profile,
  Report,
  ReportBody,
  ReportsPage,
  Role,
  Room,
  RoomCreateRequest,
  RoomJoinRequest,
  RoomsList,
  RoomUpdateRequest,
  ServerEvent,
  SessionCreated,
  SessionMode,
  SessionStatus,
  SharedTranscript,
  SharedTranscriptConsent,
  Signal,
  SpanKind,
  SpeakingReason,
  SsoExchangeRequest,
  SsoPortalLink,
  SsoPortalLinkRequest,
  SsoStarted,
  SsoStartRequest,
  SsoStatus,
  Term,
  TermCreateRequest,
  TermKind,
  TermStatus,
  TermsImportResult,
  TermsPage,
  Voiceprint,
  VoiceprintEnrolRequest,
  WordsPage,
} from "./generated/types.ts";

export type * from "./generated/types.ts";

/** `errors` describes the last failed call. Do not log it: it can name fields the sender chose. */
export interface Validator<T> {
  (data: unknown): data is T;
  errors: ErrorObject[] | null;
}

export declare const schemas: Readonly<
  Record<"common" | "domain" | "clientMessages" | "serverEvents" | "http" | "frame", object>
>;

export declare const PROTOCOL_VERSION: "1.0";

export declare const FRAME_SOURCE: Readonly<{ mic: 1; system: 2; room: 3; down: 16 }>;
export declare const FRAME_HEADER_BYTES: 5;
export declare const FRAME_DURATION_MS: 20;
export declare const FRAME_SAMPLE_RATE_HZ: 16000;
export declare const FRAME_CHANNELS: 1;

export type FrameSourceByte = (typeof FRAME_SOURCE)[keyof typeof FRAME_SOURCE];
export type FrameErrorCode = "too_short" | "unknown_source";

export declare class FrameError extends Error {
  constructor(code: FrameErrorCode);
  readonly code: FrameErrorCode;
}

export interface Frame {
  source: FrameSourceByte;
  sequence: number;
  /** A view into the decoded bytes, not a copy. */
  packet: Uint8Array;
}

/**
 * [source][sequence, u32 big-endian][Opus packet]. Throws FrameError for an unknown source or an
 * empty packet, RangeError for a sequence that is not an unsigned 32-bit integer.
 */
export declare function encodeFrame(
  source: FrameSourceByte,
  sequence: number,
  packet: Uint8Array,
): Uint8Array<ArrayBuffer>;
/** Throws FrameError for a frame without a packet byte or with an unknown source. */
export declare function decodeFrame(bytes: Uint8Array): Frame;

export declare const SESSION_MODES: readonly SessionMode[];
export declare const PROFILES: readonly Profile[];
export declare const LANGUAGES: readonly Language[];
export declare const ROLES: readonly Role[];
export declare const SIGNALS: readonly Signal[];
export declare const CARD_KINDS: readonly CardKind[];
export declare const LEARNING_STATES: readonly LearningState[];
export declare const MISTAKE_KINDS: readonly MistakeKind[];
export declare const MISTAKE_TOPICS: readonly MistakeTopic[];
export declare const FEEDBACK_VERDICTS: readonly FeedbackVerdict[];
export declare const AUDIO_SOURCES: readonly AudioSource[];
export declare const SESSION_STATUSES: readonly SessionStatus[];
export declare const SPEAKING_REASONS: readonly SpeakingReason[];
export declare const TERM_KINDS: readonly TermKind[];
export declare const TERM_STATUSES: readonly TermStatus[];
export declare const MEMBER_STATUSES: readonly MemberStatus[];
export declare const INTEGRATION_PROVIDERS: readonly IntegrationProvider[];
export declare const PERSONAL_INTEGRATION_PROVIDERS: readonly PersonalIntegrationProvider[];
export declare const INTEGRATION_STATUSES: readonly IntegrationStatus[];
export declare const MEANING_SOURCES: readonly MeaningSource[];
export declare const SPAN_KINDS: readonly SpanKind[];
export declare const JOB_KINDS: readonly JobKind[];
export declare const JOB_STATUSES: readonly JobStatus[];
export declare const AUDIT_ACTOR_KINDS: readonly AuditActorKind[];
export declare const AUDIT_ACTIONS: readonly AuditAction[];
export declare const SSO_STATUSES: readonly SsoStatus[];

export declare const LEARNING_STATE_LABELS: Readonly<Record<LearningState, string>>;

export declare const CLIENT_MESSAGE_TYPES: readonly ClientMessage["type"][];
export declare const SERVER_EVENT_TYPES: readonly ServerEvent["type"][];

export declare const validateClientMessage: Validator<ClientMessage>;
export declare const validateServerEvent: Validator<ServerEvent>;
export declare const validateCard: Validator<Card>;
export declare const validateLearningEvent: Validator<LearningEvent>;
export declare const validateReportBody: Validator<ReportBody>;
export declare const validateErrorBody: Validator<ErrorBody>;
export declare const validateSessionCreated: Validator<SessionCreated>;
export declare const validatePracticeStartRequest: Validator<PracticeStartRequest>;
export declare const validateDevSayRequest: Validator<DevSayRequest>;
export declare const validateWordsPage: Validator<WordsPage>;
export declare const validateReportsPage: Validator<ReportsPage>;
export declare const validateReport: Validator<Report>;
export declare const validateDigest: Validator<Digest>;
export declare const validateNextMeeting: Validator<NextMeeting>;
export declare const validatePlanSummary: Validator<PlanSummary>;
export declare const validateMagicLinkRequest: Validator<MagicLinkRequest>;
export declare const validateMagicLinkAccepted: Validator<MagicLinkAccepted>;
export declare const validateMagicLinkExchangeRequest: Validator<MagicLinkExchangeRequest>;
export declare const validateAuthToken: Validator<AuthToken>;
export declare const validateMe: Validator<Me>;
export declare const validateMeUpdateRequest: Validator<MeUpdateRequest>;
export declare const validateMember: Validator<Member>;
export declare const validateMembersPage: Validator<MembersPage>;
export declare const validateMemberCreateRequest: Validator<MemberCreateRequest>;
export declare const validateMemberUpdateRequest: Validator<MemberUpdateRequest>;
export declare const validateTerm: Validator<Term>;
export declare const validateTermsPage: Validator<TermsPage>;
export declare const validateTermCreateRequest: Validator<TermCreateRequest>;
export declare const validateTermsImportResult: Validator<TermsImportResult>;
export declare const validateIntegrationRedirect: Validator<IntegrationRedirect>;
export declare const validateIntegrationsList: Validator<IntegrationsList>;
export declare const validateCompanySettings: Validator<CompanySettings>;
export declare const validateRoomCreateRequest: Validator<RoomCreateRequest>;
export declare const validateRoom: Validator<Room>;
export declare const validateRoomsList: Validator<RoomsList>;
export declare const validateRoomUpdateRequest: Validator<RoomUpdateRequest>;
export declare const validateDevicePairRequest: Validator<DevicePairRequest>;
export declare const validateDevicePaired: Validator<DevicePaired>;
export declare const validateDeviceTokenRequest: Validator<DeviceTokenRequest>;
export declare const validateDeviceToken: Validator<DeviceToken>;
export declare const validateDeviceSessionRequest: Validator<DeviceSessionRequest>;
export declare const validateRoomJoinRequest: Validator<RoomJoinRequest>;
export declare const validateMeetingSessionCreated: Validator<MeetingSessionCreated>;
export declare const validateGuestCreateRequest: Validator<GuestCreateRequest>;
export declare const validateGuestCreated: Validator<GuestCreated>;
export declare const validateVoiceprint: Validator<Voiceprint>;
export declare const validateVoiceprintEnrolRequest: Validator<VoiceprintEnrolRequest>;
export declare const validateConsentUpdateRequest: Validator<ConsentUpdateRequest>;
export declare const validateSharedTranscriptConsent: Validator<SharedTranscriptConsent>;
export declare const validateMeetingsPage: Validator<MeetingsPage>;
export declare const validateSharedTranscript: Validator<SharedTranscript>;
export declare const validateLinesPage: Validator<LinesPage>;
export declare const validateDataExportRequest: Validator<DataExportRequest>;
export declare const validateDataDeleteRequest: Validator<DataDeleteRequest>;
export declare const validateJobAccepted: Validator<JobAccepted>;
export declare const validateJob: Validator<Job>;
export declare const validateCompanyInsights: Validator<CompanyInsights>;
export declare const validateAuditPage: Validator<AuditPage>;
export declare const validateSsoStartRequest: Validator<SsoStartRequest>;
export declare const validateSsoStarted: Validator<SsoStarted>;
export declare const validateSsoExchangeRequest: Validator<SsoExchangeRequest>;
export declare const validateCompanySso: Validator<CompanySso>;
export declare const validateCompanySsoUpdateRequest: Validator<CompanySsoUpdateRequest>;
export declare const validateSsoPortalLinkRequest: Validator<SsoPortalLinkRequest>;
export declare const validateSsoPortalLink: Validator<SsoPortalLink>;
export declare const validateDirectoryEntry: Validator<DirectoryEntry>;
export declare const validateFrameHeader: Validator<FrameHeader>;
