// Types of the learning rules (AGENTS.md 7.4, 13.6). Data only.
//
// As in intelligence/types.ts, `*_at` fields are epoch milliseconds, except the ISO 8601 strings
// of the contracts (`state_history.at`, `last_moment_at`, `LearningProposal.at`).
import type { AudioSource, Language, LearningEvent, Signal } from "@ignis/contracts";

/**
 * One finished sentence of a meeting, whoever said it. Only those from the session user's
 * microphone count for that person; the rest are colleagues' words. It carries what people said:
 * never log it, and never store a colleague's (8.4).
 */
export interface Utterance {
  segment_id: string;
  source: AudioSource;
  /** The microphone's owner; null when the speaker is not identified (8.5). */
  user_id: string | null;
  text: string;
  language: Language;
  ended_at: number;
}

interface Proposed {
  user_id: string;
  /** The sentence that caused it: the idempotency key. */
  segment_id: string;
  language: Language;
  expression: string;
  /** When it happened (ISO 8601); becomes `state_history.at`. */
  at: string;
}

/** Something that may create or advance a word card. */
export type LearningProposal =
  | (Proposed & { kind: "hint_shown"; signal: Signal; meaning: string | null })
  | (Proposed & { kind: "used_with_help" | "recalled_in_practice" | "used_on_your_own" });

/**
 * A word card as stored: the contract's LearningEvent plus what the rules need to be idempotent.
 * Send `toLearningEvent(card)` on the wire, never the record.
 */
export interface WordCard extends LearningEvent {
  /** Segments whose hint is already counted in `moments` (`word_moments.segment_id`, 11.3). */
  moment_segments: string[];
  last_moment_at: string;
}

export interface LearningContext {
  /** The stored cards of the people named in the proposals. */
  cards: readonly WordCard[];
  /** Injected id generator: `newId("le")` gives `le_...`. */
  newId(prefix: string): string;
}

export interface OwnUseContext {
  /** The session's user. */
  user_id: string;
  /** Their stored cards. */
  cards: readonly LearningEvent[];
}
