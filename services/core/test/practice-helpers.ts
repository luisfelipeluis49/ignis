import { createLog } from "../src/log.ts";
import type { ScriptEntry } from "../src/models/scripted.ts";
import type { PracticeRequest } from "../src/models/types.ts";
import { buildScene } from "../src/practice/scene.ts";

export const VOICES = { en: "fake", "pt-BR": "fake" };
export const quiet = createLog(() => {});

export const request = (session_id = "s1"): PracticeRequest => ({
  session_id,
  learning_language: "en",
  native_language: "pt-BR",
  ...buildScene({ learning_language: "en", cards: [], moments: [], mistakes: [], past: [] }),
  history: [],
  phase: "scene",
  said_targets: [],
});

export const OPENING = "Good morning to you, I have a question.";
export const REPLY = "That sounds like a long afternoon. What happens next?";
export const script: ScriptEntry[] = [
  { text: "practice:opening", practice: { answer: OPENING } },
  { text: "We shipped it late", practice: { answer: REPLY } },
  { text: "practice:feedback", practice: { answer: "Você explicou bem. Tente dizer postpone." } },
];
