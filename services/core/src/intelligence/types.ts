// Pure types of the intelligence layer (AGENTS.md 7, 13.6). Data only, apart from the clock and id
// generator of SessionContext. Cards, signals and languages come from the contracts.
//
// Signatures (13.6), implemented in M3 T1:
//   gate(update: TranscriptUpdate, pack: ContextPack): GateResult        pure, <= 50 ms
//   decide(sentence: Sentence, judged: JudgeResult | null, ctx: SessionContext): Intervention[]
//
// `*Ms` fields are offsets in the stream's audio. `*_at` fields are epoch milliseconds, except
// `created_at`, an ISO 8601 string like the contracts'. `*_ms` fields otherwise are durations.
import type {
  AudioSource,
  Card,
  CardCandidate,
  CardKind,
  Language,
  Profile,
  SessionMode,
  Signal,
} from "@ignis/contracts";

// ---------------------------------------------------------------------------------------------
// Context pack (9.1): plain serialisable data (no Map, Set or class instance), because it moves
// to Valkey in M6. An implementation may cache what it compiles from a pack (the Aho-Corasick
// automaton) keyed by the object. All language data is keyed by language code or pair (7.10).

export interface Participant {
  user_id: string;
  /** Used to detect a colleague named in a question (7.1 case 3). */
  display_name: string;
  native_language: Language;
  /** Null when this person is learning no language. */
  learning_language: Language | null;
  on_ignis: boolean;
}

/** `terms.kind` (11.2). */
export type TermKind = "acronym" | "product" | "client" | "jargon" | "idiom" | "used_as_is";

/** An approved company term. `used_as_is` terms are never hinted as a switch (7.2). */
export interface GlossaryTerm {
  surface: string;
  normalized: string;
  language: Language;
  kind: TermKind;
  meaning: string | null;
  meaning_language: Language | null;
  plain: string | null;
}

/** A word of the language that keys its list, with what to hint in each other language. */
export interface LexiconEntry {
  surface: string;
  translations: Partial<Record<Language, string[]>>;
}

export interface FalseFriend {
  /** The word as said, in the language being spoken ("pretend"). */
  surface: string;
  /** What the speaker most likely meant ("intend"). */
  expression: string;
  /** The word of the speaker's own language that misled them ("pretender"). */
  meaning: string;
  /**
   * Lower-case word sequences around `surface` that show the misuse. Without a match the gate
   * must not FIRE (it may ESCALATE).
   */
  patterns: string[];
}

/** `<spoken language>__<speaker's own language>`, for example `en__pt-BR`. */
export type LanguagePairKey = `${Language}__${Language}`;

export interface ContextPack {
  company_id: string;
  session_id: string;
  languages: Language[];
  participants: Participant[];
  terms: GlossaryTerm[];
  lexicons: Partial<Record<Language, LexiconEntry[]>>;
  false_friends: Partial<Record<LanguagePairKey, FalseFriend[]>>;
  asking_phrases: Partial<Record<Language, string[]>>;
  filled_pauses: Partial<Record<Language, string[]>>;
  /** "Ignis" and its misrecognitions (7.2). A participant's name wins over a variant. */
  name_variants: string[];
}

// ---------------------------------------------------------------------------------------------
// Gate (tier 1, 7.2)

/** Structurally what a recogniser word is (asr/types.ts AsrWord). */
export interface TranscriptWord {
  text: string;
  language?: Language;
  confidence: number;
  startMs: number;
  endMs: number;
}

/** One partial or final transcript of one sentence. */
export interface TranscriptUpdate {
  segment_id: string;
  session_id: string;
  source: AudioSource;
  /** The microphone's owner; null when the speaker is not identified (8.5). */
  user_id: string | null;
  speaker_label: string;
  final: boolean;
  text: string;
  language: Language;
  /** May be empty. Gaps between words are the pauses inside the sentence. */
  words: TranscriptWord[];
  /** Silence heard after the last word so far (voice activity detector). */
  silence_ms: number;
}

/** A card before it has an id, targets and an expiry: `decide()` adds those. */
export type CardDraft = Omit<Card, "intervention_id" | "targets" | "expires_at">;

export type EscalationReason =
  | "asking_phrase"
  | "filled_pause"
  | "long_pause"
  | "other_language"
  | "false_friend"
  | "restart"
  | "context";

export type GateResult =
  | { action: "DROP" }
  | { action: "FIRE"; card: CardDraft }
  | { action: "ESCALATE"; reason: EscalationReason };

// ---------------------------------------------------------------------------------------------
// Decision

/**
 * What `decide()` looks at. The caller builds one from a partial when the gate FIREs (so a gate
 * card never waits for the final or for a model) and again from the final.
 */
export interface Sentence extends TranscriptUpdate {
  meeting_id: string | null;
  /** The gate's result for this segment: a FIRE of any of its updates is kept. */
  gate: GateResult;
  /** When the word or pause that triggered the gate or the judge ended: the deadline clock. */
  trigger_at: number;
}

/** A finished earlier sentence of this session. */
export interface HistorySentence {
  segment_id: string;
  source: AudioSource;
  user_id: string | null;
  speaker_label: string;
  text: string;
  language: Language;
  ended_at: number;
}

export interface DecisionSettings {
  /** 7.2: a judged card below the threshold of its signal is dropped. Missing means default. */
  thresholds: Partial<Record<Signal, number>>;
  default_threshold: number;
  card_ttl_ms: number;
  hint_deadline_ms: number;
  listener_deadline_ms: number;
  /** 7.6: between two listener cards of one listener. Missing means 8000. */
  listener_min_gap_ms?: number;
}

/**
 * A snapshot: `decide()` reads it and changes nothing. The caller appends the returned
 * interventions and the finished sentence before the next call.
 */
export interface SessionContext {
  /** Injected clock, epoch milliseconds. */
  now(): number;
  /** Injected id generator: `newId("int")` gives `int_...`. */
  newId(prefix: string): string;
  session_id: string;
  mode: SessionMode;
  profile: Profile;
  pack: ContextPack;
  settings: DecisionSettings;
  /** Oldest first. */
  history: readonly HistorySentence[];
  /** Earlier interventions: cooldown (7.2) and one card per segment. */
  interventions: readonly Intervention[];
  /** 7.9: no hints while on. Interpreter mode itself is not in M3. */
  interpreter_on: boolean;
}

/** Only `late_drop` is a name from the spec (7.2); the others are internal. */
export type DroppedReason =
  | "late_drop"
  | "cooldown"
  | "below_threshold"
  | "no_owner"
  | "used_as_is"
  | "interpreter";

/** The record of a card, shown or dropped (11.3 `interventions`, without the company). */
export interface Intervention {
  intervention_id: string;
  session_id: string;
  segment_id: string;
  kind: CardKind | "suggestion" | "translation";
  signal: Signal | null;
  target_user_id: string | null;
  expression: string | null;
  meaning: string | null;
  plain: string | null;
  tier: 1 | 2;
  latency_ms: number;
  shown: boolean;
  dropped_reason: DroppedReason | null;
  created_at: string;
  /** What goes on the wire; null when nothing is shown or the kind is not a card. */
  card: Card | null;
}

// ---------------------------------------------------------------------------------------------
// Model requests (7.2, 6.4 F7, F4). They carry what people said: never log them.

/** The signals the judge may name (7.2); asking remains the gate's alone. */
export type JudgeSignal = Exclude<Signal, "asks_partner" | "asks_ignis">;

export interface SuspectWord {
  text: string;
  language?: Language;
  confidence: number;
}

export interface JudgeSentence {
  /** A label such as the user id or "Other speaker 1". */
  speaker_label: string;
  text: string;
  language: Language;
}

export interface JudgeRequest {
  segment_id: string;
  sentence: JudgeSentence;
  /** At most the six sentences before it, oldest first. */
  previous: JudgeSentence[];
  /** Who the card would be for; null when the speaker is unknown. */
  speaker: { native_language: Language; learning_language: Language | null } | null;
  reason: EscalationReason;
  /** Words flagged as low-confidence or foreign for optional Tier-2 switch recovery. */
  suspect_words?: SuspectWord[];
  /** The part of the context pack the judge needs; stable within a session (prompt caching). */
  context: {
    languages: Language[];
    terms: Pick<GlossaryTerm, "surface" | "language" | "kind" | "meaning">[];
  };
}

/** The judge's structured output (7.2). `intervene` comes first in the schema sent to a model. */
export interface JudgeResult {
  intervene: boolean;
  signal: JudgeSignal | null;
  owner: "speaker" | "listeners" | null;
  expression: string | null;
  meaning: string | null;
  language: Language | null;
  plain: string | null;
  candidates?: CardCandidate[] | null;
  confidence: number;
}

export interface ExplainRequest {
  segment_id: string;
  /** Null: the model looks for one expression this listener may not know, or says there is none. */
  expression: string | null;
  sentence: JudgeSentence;
  listener_native_language: Language;
  /** The company's meaning, used first when there is one (7.6). */
  glossary_meaning: string | null;
}

/** One catalogue entry whose words a sentence fits (F5): the model chooses among these or none. */
export interface MisreadOption {
  expression: string;
  /** In English. */
  meaning: string;
  example: string;
}

export interface MisreadRequest {
  segment_id: string;
  sentence: JudgeSentence;
  /** At most the six sentences before it, oldest first. */
  previous: JudgeSentence[];
  candidates: MisreadOption[];
}

export interface MisreadResult {
  /** The candidate the sentence uses in that sense, or null for none. */
  match: number | null;
  confidence: number;
}

/** F7: the whole sentence put right, in the language being spoken. */
export interface SuggestRequest {
  segment_id: string;
  text: string;
  language: Language;
  /** The hinted word or expression and what it stood for. */
  expression: string;
  meaning: string | null;
}
