/* @ts-self-types="./index.d.ts" */
// Runtime entry of @ignis/contracts: plain ESM, loadable by Bun, Node 22 and bundlers.
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import clientMessages from "../schema/client-messages.schema.json" with { type: "json" };
import common from "../schema/common.schema.json" with { type: "json" };
import domain from "../schema/domain.schema.json" with { type: "json" };
import frame from "../schema/frame.schema.json" with { type: "json" };
import http from "../schema/http.schema.json" with { type: "json" };
import serverEvents from "../schema/server-events.schema.json" with { type: "json" };

export const schemas = Object.freeze({
  common,
  domain,
  clientMessages,
  serverEvents,
  http,
  frame,
});

export const PROTOCOL_VERSION = "1.0";

// Binary frames (13.1): [1 byte source][4 bytes sequence][Opus packet].
export const FRAME_SOURCE = Object.freeze({ mic: 0x01, system: 0x02, room: 0x03, down: 0x10 });
export const FRAME_HEADER_BYTES = 5;
export const FRAME_DURATION_MS = 20;
export const FRAME_SAMPLE_RATE_HZ = 16000;
export const FRAME_CHANNELS = 1;

// Provisional, because 13.1 does not say: the sequence is unsigned big-endian, and audio down
// (source 0x10) uses the same header. rust/src/frame.rs does the same; vectors/frames.json
// holds both to it.
const SOURCE_BYTES = new Set(Object.values(FRAME_SOURCE));
const MAX_SEQUENCE = 0xffffffff;

export class FrameError extends Error {
  constructor(code) {
    super(code === "too_short" ? "frame too short" : "unknown frame source");
    this.name = "FrameError";
    this.code = code;
  }
}

export function encodeFrame(source, sequence, packet) {
  if (!SOURCE_BYTES.has(source)) throw new FrameError("unknown_source");
  if (!Number.isInteger(sequence) || sequence < 0 || sequence > MAX_SEQUENCE) {
    throw new RangeError("frame sequence must be an unsigned 32-bit integer");
  }
  if (packet.length === 0) throw new FrameError("too_short");
  const frame = new Uint8Array(FRAME_HEADER_BYTES + packet.length);
  frame[0] = source;
  new DataView(frame.buffer).setUint32(1, sequence, false);
  frame.set(packet, FRAME_HEADER_BYTES);
  return frame;
}

export function decodeFrame(bytes) {
  if (bytes.length <= FRAME_HEADER_BYTES) throw new FrameError("too_short");
  const source = bytes[0];
  if (!SOURCE_BYTES.has(source)) throw new FrameError("unknown_source");
  // The offset matters: socket buffers are often views into a larger pool.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    source,
    sequence: view.getUint32(1, false),
    packet: bytes.subarray(FRAME_HEADER_BYTES),
  };
}

const values = (name) => Object.freeze([...common.$defs[name].enum]);
export const SESSION_MODES = values("SessionMode");
export const PROFILES = values("Profile");
export const LANGUAGES = values("Language");
export const ROLES = values("Role");
export const SIGNALS = values("Signal");
export const CARD_KINDS = values("CardKind");
export const LEARNING_STATES = values("LearningState");
export const MISTAKE_KINDS = values("MistakeKind");
export const MISTAKE_TOPICS = values("MistakeTopic");
export const FEEDBACK_VERDICTS = values("FeedbackVerdict");
export const AUDIO_SOURCES = values("AudioSource");
export const SESSION_STATUSES = values("SessionStatus");
export const SPEAKING_REASONS = values("SpeakingReason");
export const TERM_KINDS = values("TermKind");
export const TERM_STATUSES = values("TermStatus");
export const MEMBER_STATUSES = values("MemberStatus");
export const INTEGRATION_PROVIDERS = values("IntegrationProvider");
export const PERSONAL_INTEGRATION_PROVIDERS = values("PersonalIntegrationProvider");
export const INTEGRATION_STATUSES = values("IntegrationStatus");
export const MEANING_SOURCES = values("MeaningSource");
export const SPAN_KINDS = values("SpanKind");
export const JOB_KINDS = values("JobKind");
export const JOB_STATUSES = values("JobStatus");
export const AUDIT_ACTOR_KINDS = values("AuditActorKind");
export const AUDIT_ACTIONS = values("AuditAction");
export const SSO_STATUSES = values("SsoStatus");

export const LEARNING_STATE_LABELS = Object.freeze({
  DISCOVERED: "Hint shown",
  ASSISTED: "Used with help",
  REINFORCED: "Recalled in practice",
  USED_INDEPENDENTLY: "Used on your own",
});

const typesOf = (schema, union) =>
  Object.freeze(
    schema.$defs[union].oneOf.map(
      ({ $ref }) => schema.$defs[$ref.slice("#/$defs/".length)].properties.type.const,
    ),
  );
export const CLIENT_MESSAGE_TYPES = typesOf(clientMessages, "ClientMessage");
export const SERVER_EVENT_TYPES = typesOf(serverEvents, "ServerEvent");

let ajv;
function compiled(ref) {
  if (!ajv) {
    ajv = new Ajv2020({ strict: true, allowUnionTypes: true });
    addFormats(ajv, ["date-time", "uuid"]);
    for (const schema of Object.values(schemas)) ajv.addSchema(schema);
  }
  return ajv.getSchema(ref);
}

// Compiled on first use, so importing constants never generates code.
function validator(file, name) {
  const validate = (data) => {
    const fn = compiled(`${file}.schema.json#/$defs/${name}`);
    const ok = fn(data);
    validate.errors = ok ? null : fn.errors;
    return ok;
  };
  validate.errors = null;
  return validate;
}

export const validateClientMessage = validator("client-messages", "ClientMessage");
export const validateServerEvent = validator("server-events", "ServerEvent");
export const validateCard = validator("domain", "Card");
export const validateLearningEvent = validator("domain", "LearningEvent");
export const validateReportBody = validator("domain", "ReportBody");
export const validateErrorBody = validator("domain", "ErrorBody");
export const validateSessionCreated = validator("http", "SessionCreated");
export const validatePracticeStartRequest = validator("http", "PracticeStartRequest");
export const validateDevSayRequest = validator("http", "DevSayRequest");
export const validateWordsPage = validator("http", "WordsPage");
export const validateReportsPage = validator("http", "ReportsPage");
export const validateReport = validator("http", "Report");
export const validateDigest = validator("http", "Digest");
export const validateNextMeeting = validator("http", "NextMeeting");
export const validatePlanSummary = validator("http", "PlanSummary");
export const validateMagicLinkRequest = validator("http", "MagicLinkRequest");
export const validateMagicLinkAccepted = validator("http", "MagicLinkAccepted");
export const validateMagicLinkExchangeRequest = validator("http", "MagicLinkExchangeRequest");
export const validateAuthToken = validator("http", "AuthToken");
export const validateMe = validator("http", "Me");
export const validateMeUpdateRequest = validator("http", "MeUpdateRequest");
export const validateMember = validator("http", "Member");
export const validateMembersPage = validator("http", "MembersPage");
export const validateMemberCreateRequest = validator("http", "MemberCreateRequest");
export const validateMemberUpdateRequest = validator("http", "MemberUpdateRequest");
export const validateTerm = validator("http", "Term");
export const validateTermsPage = validator("http", "TermsPage");
export const validateTermCreateRequest = validator("http", "TermCreateRequest");
export const validateTermsImportResult = validator("http", "TermsImportResult");
export const validateIntegrationRedirect = validator("http", "IntegrationRedirect");
export const validateIntegrationsList = validator("http", "IntegrationsList");
export const validateCompanySettings = validator("http", "CompanySettings");
export const validateRoomCreateRequest = validator("http", "RoomCreateRequest");
export const validateRoom = validator("http", "Room");
export const validateRoomsList = validator("http", "RoomsList");
export const validateRoomUpdateRequest = validator("http", "RoomUpdateRequest");
export const validateDevicePairRequest = validator("http", "DevicePairRequest");
export const validateDevicePaired = validator("http", "DevicePaired");
export const validateDeviceTokenRequest = validator("http", "DeviceTokenRequest");
export const validateDeviceToken = validator("http", "DeviceToken");
export const validateDeviceSessionRequest = validator("http", "DeviceSessionRequest");
export const validateRoomJoinRequest = validator("http", "RoomJoinRequest");
export const validateMeetingSessionCreated = validator("http", "MeetingSessionCreated");
export const validateGuestCreateRequest = validator("http", "GuestCreateRequest");
export const validateGuestCreated = validator("http", "GuestCreated");
export const validateVoiceprint = validator("http", "Voiceprint");
export const validateVoiceprintEnrolRequest = validator("http", "VoiceprintEnrolRequest");
export const validateConsentUpdateRequest = validator("http", "ConsentUpdateRequest");
export const validateSharedTranscriptConsent = validator("http", "SharedTranscriptConsent");
export const validateMeetingsPage = validator("http", "MeetingsPage");
export const validateSharedTranscript = validator("http", "SharedTranscript");
export const validateLinesPage = validator("http", "LinesPage");
export const validateDataExportRequest = validator("http", "DataExportRequest");
export const validateDataDeleteRequest = validator("http", "DataDeleteRequest");
export const validateJobAccepted = validator("http", "JobAccepted");
export const validateJob = validator("http", "Job");
export const validateCompanyInsights = validator("http", "CompanyInsights");
export const validateAuditPage = validator("http", "AuditPage");
export const validateSsoStartRequest = validator("http", "SsoStartRequest");
export const validateSsoStarted = validator("http", "SsoStarted");
export const validateSsoExchangeRequest = validator("http", "SsoExchangeRequest");
export const validateCompanySso = validator("http", "CompanySso");
export const validateCompanySsoUpdateRequest = validator("http", "CompanySsoUpdateRequest");
export const validateSsoPortalLinkRequest = validator("http", "SsoPortalLinkRequest");
export const validateSsoPortalLink = validator("http", "SsoPortalLink");
export const validateDirectoryEntry = validator("http", "DirectoryEntry");
export const validateFrameHeader = validator("frame", "FrameHeader");
