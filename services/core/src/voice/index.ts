// Voice recognition (D-014, D-055, D-056). A gateway has it only when IGNIS_VOICEPRINTS is on;
// without it there is no voice route, no enrolment and no matching. Audio is held in memory for as
// long as one call takes, and wiped; nothing here logs it, an embedding or a name.
import type { Storage } from "../storage/index.ts";
import type { VoiceEmbedder } from "./embedder.ts";
import { cosine, seal, unseal } from "./seal.ts";

/** The version of the consent text the web app shows. The text is a DRAFT until legal review. */
export const VOICE_CONSENT_VERSION = "2026-11-26-draft";

/** 16 kHz mono PCM16. */
export const BYTES_PER_MS = 32;
/** Less audible speech than this makes no voiceprint. Provisional. */
export const MIN_ENROL_SPEECH_MS = 8000;
/** Enrolment ends by itself after this much audio. Provisional. */
export const MAX_ENROL_MS = 30_000;
/** A sentence shorter than this is not matched. Provisional. */
export const MIN_MATCH_MS = 1500;

export interface VoiceOptions {
  embedder: VoiceEmbedder;
  /** Seals voiceprints; not the session signing key. */
  key: Buffer;
  /** IGNIS_VOICE_MATCH_THRESHOLD: the cosine similarity a voice must reach. */
  threshold: number;
}

export function createVoice(storage: Storage, options: VoiceOptions) {
  const { embedder, key, threshold } = options;

  return {
    /** Keeps the embedding of this audio only. False when the consent is gone. */
    async enrol(scope: { company_id: string; user_id: string }, pcm: Uint8Array) {
      const { company_id, user_id } = scope;
      const vector = await embedder.embed(pcm);
      const embedding = seal(vector, key, company_id, user_id);
      vector.fill(0);
      return storage
        .forVoice(scope)
        .enrol({ embedding, model: embedder.model, version: VOICE_CONSENT_VERSION });
    },

    /**
     * Whose voice this is, among the consenting people of `among` (joined ids and invited
     * addresses). Null when none, or more than one, reaches the threshold: an unrecognised voice
     * is left out and its embedding forgotten at once.
     */
    async recognise(
      scope: { company_id: string; user_id: string },
      among: { user_ids: readonly string[]; emails: readonly string[] },
      pcm: Uint8Array,
    ): Promise<string | null> {
      if (pcm.byteLength < MIN_MATCH_MS * BYTES_PER_MS) return null;
      if (!among.user_ids.length && !among.emails.length) return null;
      const repository = storage.forVoice(scope);
      const { user_ids, emails } = among;
      const found = await repository.candidates(user_ids, emails, VOICE_CONSENT_VERSION);
      const candidates = found.filter((c) => c.model === embedder.model);
      // Nobody to compare with: the voice is not analysed at all.
      if (!candidates.length) return null;
      const heard = await embedder.embed(pcm);
      const matches = candidates.filter((c) => {
        const known = unseal(c.embedding, key, scope.company_id, c.user_id);
        const alike = cosine(heard, known);
        known.fill(0);
        return alike >= threshold;
      });
      heard.fill(0);
      const [match, other] = matches;
      if (!match || other) return null;
      await repository.used(match.user_id);
      return match.user_id;
    },

    /** Records that a sentence is a person's by voice; false when their consent is gone. */
    mark(
      scope: { company_id: string; user_id: string },
      line: { user_id: string; segment_id: string; session_id: string; ended_at: number },
    ): Promise<boolean> {
      return storage.forVoice(scope).mark(line);
    },
  };
}

export type Voice = ReturnType<typeof createVoice>;
