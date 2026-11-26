// Types of the runtime entry (index.js). Message types are generated from the schemas.
import type { ErrorObject } from "ajv";
import type {
  AudioSource,
  Card,
  CardKind,
  ClientMessage,
  DevSayRequest,
  Digest,
  ErrorBody,
  FeedbackVerdict,
  FrameHeader,
  Language,
  LearningEvent,
  LearningState,
  MistakeKind,
  MistakeTopic,
  PracticeStartRequest,
  Profile,
  Report,
  ReportBody,
  ReportsPage,
  Role,
  ServerEvent,
  SessionCreated,
  SessionMode,
  SessionStatus,
  Signal,
  SpeakingReason,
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
export declare const validateFrameHeader: Validator<FrameHeader>;
