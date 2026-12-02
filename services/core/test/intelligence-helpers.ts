import {
  buildPack,
  DEFAULT_SETTINGS,
  DEV_USED_AS_IS,
  gate,
  type Participant,
  type Sentence,
  type SessionContext,
  type TranscriptUpdate,
} from "../src/intelligence/index.ts";

export const ana: Participant = {
  user_id: "usr_ana",
  display_name: "Ana",
  native_language: "pt-BR",
  learning_language: "en",
  on_ignis: true,
};
export const ben: Participant = {
  user_id: "usr_ben",
  display_name: "Ben",
  native_language: "en",
  learning_language: null,
  on_ignis: true,
};

export const pack = () =>
  buildPack({
    company_id: "cmp_dev",
    session_id: "ses_1",
    participants: [ana, ben],
    terms: [...DEV_USED_AS_IS],
  });
export const shared = pack();

export const update = (text: string, over: Partial<TranscriptUpdate> = {}): TranscriptUpdate => ({
  segment_id: "seg_1",
  session_id: "ses_1",
  source: "mic",
  user_id: "usr_ana",
  speaker_label: "usr_ana",
  final: true,
  text,
  language: "en",
  words: [],
  silence_ms: 0,
  ...over,
});

export const context = (over: Partial<SessionContext> = {}): SessionContext => ({
  now: () => 1100,
  newId: (prefix) => `${prefix}_1`,
  session_id: "ses_1",
  mode: "meeting",
  profile: "team",
  pack: shared,
  settings: DEFAULT_SETTINGS,
  history: [],
  interventions: [],
  interpreter_on: false,
  ...over,
});

export const sentence = (text: string, over: Partial<TranscriptUpdate> = {}): Sentence => {
  const heard = update(text, over);
  return { ...heard, meeting_id: null, gate: gate(heard, shared), trigger_at: 1000 };
};
