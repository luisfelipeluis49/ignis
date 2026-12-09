import { afterEach, expect } from "bun:test";
import { DEFAULT_SETTINGS } from "../src/intelligence/index.ts";
import { type ScriptEntry, ScriptedModel } from "../src/models/scripted.ts";
import { ANA, Client, type Gateway, startGateway, token } from "./helpers.ts";

export const SWITCH = "I need to adiar my meeting tomorrow.";
export const SWITCHED = "I need to postpone my meeting tomorrow.";
export const AROUND = "The paper they give you when you pay.";
export const RESTART = "We should... we need to... make it later.";

export const PERSON = {
  user_id: ANA,
  display_name: ANA,
  native_language: "pt-BR",
  learning_language: "en",
} as const;

export type Judge = NonNullable<ScriptEntry["judge"]>;

export const judged = (expression: string, delay_ms = 0, late = false): Judge => ({
  answer: {
    intervene: true,
    signal: "talks_around",
    owner: "speaker",
    expression,
    meaning: "recibo",
    language: "en",
    confidence: 0.95,
  },
  delay_ms,
  late,
});

export function setupFastpath() {
  const state = {} as { gateway: Gateway };

  afterEach(async () => {
    await state.gateway?.close();
  });

  async function start(script: ScriptEntry[] = [], decision = {}) {
    const model = new ScriptedModel(script);
    state.gateway = await startGateway("dev", undefined, {
      model,
      decision: { ...DEFAULT_SETTINGS, ...decision },
    });
    return model;
  }

  async function join(user = ANA) {
    const auth = token(user);
    const session = await state.gateway.createSession(auth);
    const client = await Client.open(session.stream_url, auth);
    await client.start();
    const say = async (text: string, source: "mic" | "system" = "mic") => {
      const response = await state.gateway.post(
        `/v1/dev/sessions/${session.session_id}/say`,
        auth,
        JSON.stringify({ text, speaker_user_id: user, source }),
      );
      expect(response.status).toBe(204);
      await client.next("transcript.line");
    };
    const of = (type: string) => client.events.filter((event) => event.type === type);
    const payloads = (type: string) => of(type).map((event) => event.payload);
    return { session, client, say, of, payloads };
  }

  const logged = () =>
    state.gateway.logs.map((line) => JSON.parse(line) as Record<string, unknown>);
  const lateDrops = () => logged().filter((entry) => entry.event === "late_drop");

  return { state, start, join, logged, lateDrops };
}
