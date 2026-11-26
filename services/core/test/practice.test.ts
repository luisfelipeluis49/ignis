// Practice scenes and the practice model (AGENTS.md 7.5, F11). The vendors are imitated by a
// local server that answers in their documented streaming formats. No live calls.
import { afterEach, describe, expect, it } from "bun:test";
import type { ReportMistake } from "@ignis/contracts";
import type { WordCard } from "../src/memory/types.ts";
import { AnthropicProvider } from "../src/models/anthropic.ts";
import { GoogleProvider } from "../src/models/google.ts";
import { HedgedModel } from "../src/models/hedged.ts";
import { createModel } from "../src/models/index.ts";
import { OpenAiProvider } from "../src/models/openai.ts";
import { loadPracticeModelConfig } from "../src/models/practice-config.ts";
import type { ProviderOptions } from "../src/models/provider.ts";
import { ScriptedModel } from "../src/models/scripted.ts";
import { practiceStream } from "../src/models/tasks.ts";
import type { PracticeRequest } from "../src/models/types.ts";
import { buildScene, type SceneInput, startScene, targetsIn } from "../src/practice/scene.ts";
import { NAMES, SITUATIONS } from "../src/practice/scene-data.ts";
import type { SceneSummary } from "../src/storage/index.ts";
import { eventually } from "./helpers.ts";

const KEY = "test-key-zqxsecret";
const SAID = "zqxsaid";

const card = (expression: string, over: Partial<WordCard> = {}): WordCard => ({
  learning_event_id: `le-${expression}`,
  user_id: "u",
  language: "en",
  expression,
  meaning: `meaning of ${expression}`,
  first_signal: "code_switch",
  learning_state: "DISCOVERED",
  state_history: [],
  moments: 1,
  moment_segments: [`seg-${expression}`],
  last_moment_at: "2026-11-20T10:00:00.000Z",
  ...over,
});

const input = (over: Partial<SceneInput> = {}): SceneInput => ({
  learning_language: "en",
  cards: [card("postpone")],
  moments: [],
  mistakes: [],
  past: [],
  random: () => 0,
  ...over,
});

const summary = (scene: ReturnType<typeof buildScene>, n: number): SceneSummary => ({
  session_id: `s${n}`,
  language: "en",
  person_name: scene.scene.person_name,
  person_role: scene.scene.person_role,
  topic_id: scene.scene.topic_id,
  targets: scene.targets.map((t) => t.expression),
});

const request = (over: Partial<PracticeRequest> = {}): PracticeRequest => ({
  session_id: "session-1",
  learning_language: "en",
  native_language: "pt-BR",
  scene: {
    kind: "role_play",
    person_name: "Priya",
    person_role: "product manager",
    topic_id: "release_slip",
    premise: "A release is late.",
  },
  targets: [
    { expression: "postpone", meaning: "adiar" },
    { expression: "umbrella", meaning: "guarda-chuva" },
  ],
  background: { said: [], mistakes: [] },
  history: [],
  phase: "scene",
  said_targets: [],
  ...over,
});

describe("scene builder", () => {
  it("takes up to four words not yet recalled, in the learning language", () => {
    const at = (day: number) => ({ last_moment_at: `2026-11-${day}T10:00:00.000Z` });
    const { targets } = buildScene(
      input({
        cards: [
          card("a", at(11)),
          card("b", { ...at(12), learning_state: "ASSISTED" }),
          card("c", { ...at(20), learning_state: "REINFORCED" }),
          card("d", { ...at(20), learning_state: "USED_INDEPENDENTLY" }),
          card("e", { ...at(20), language: "pt-BR" }),
          card("f", at(13)),
          card("g", at(14)),
          card("h", at(15)),
        ],
      }),
    );
    expect(targets.map((t) => t.expression)).toEqual(["h", "g", "f", "b"]);
  });

  it("repeats no person or situation while there are unused ones", () => {
    const past: SceneSummary[] = [];
    const total = Object.keys(SITUATIONS).length;
    for (let n = 0; n < total; n++) past.unshift(summary(buildScene(input({ past })), n));
    expect(new Set(past.map((s) => s.topic_id)).size).toBe(total);
    expect(new Set(past.map((s) => s.person_name)).size).toBe(Math.min(total, NAMES.length));
    // Then the one used longest ago.
    const next = buildScene(input({ past }));
    expect(next.scene.topic_id).toBe(past.at(-1)?.topic_id as string);
  });

  it("gives words no recent scene had first", () => {
    const cards = ["a", "b", "c", "d", "e"].map((e) => card(e));
    const first = buildScene(input({ cards }));
    const second = buildScene(input({ cards, past: [summary(first, 1)] }));
    expect(second.targets[0]?.expression).toBe("e");
  });

  it("chats about the work day when there are no words", () => {
    const { scene, targets } = buildScene(input({ cards: [] }));
    expect([scene.kind, scene.topic_id, targets]).toEqual(["work_day", "work_day", []]);
  });

  it("starts from the history and records the scene without any line", async () => {
    const saved: SceneSummary[] = [];
    const mistake: ReportMistake = {
      kind: "grammar",
      topic: "verb_tense",
      said: "I finish yesterday.",
      better: "I finished yesterday.",
      why: "past",
      count: 1,
    };
    const built = await startScene(
      {
        cards: async () => [card("postpone")],
        moments: async () => [
          {
            session_id: "m",
            segment_id: "seg-postpone",
            expression: "postpone",
            meaning: "adiar",
            language: "en",
            signal: "code_switch",
            heard: SAID,
            at: "2026-11-20T10:00:00.000Z",
          },
        ],
        recentMistakes: async () => [mistake],
        recentScenes: async () => [],
        saveScene: async (scene) => void saved.push(scene),
      },
      { session_id: "p1", learning_language: "en", native_language: "pt-BR" },
    );
    expect(built).toMatchObject({ history: [], phase: "scene", said_targets: [] });
    expect(built.background).toEqual({
      said: [SAID],
      mistakes: [{ topic: "verb_tense", said: mistake.said, better: mistake.better }],
    });
    expect(saved).toMatchObject([{ session_id: "p1", targets: ["postpone"] }]);
    expect(JSON.stringify(saved)).not.toContain(SAID);
  });

  it("gives a session the same scene again, and records it once", async () => {
    const saved: SceneSummary[] = [];
    const cards = [card("postpone")];
    const repo = {
      cards: async () => cards,
      moments: async () => [],
      recentMistakes: async () => [],
      recentScenes: async () => [...saved],
      saveScene: async (scene: SceneSummary) => void saved.push(scene),
    };
    const session = {
      session_id: "p1",
      learning_language: "en",
      native_language: "pt-BR",
    } as const;
    const first = await startScene(repo, session);
    cards[0] = card("postpone", { learning_state: "REINFORCED" });
    expect(await startScene(repo, session)).toEqual({ ...first, said_targets: ["postpone"] });
    expect(saved).toHaveLength(1);
  });

  it("finds target words whole", () => {
    const targets = request().targets;
    expect(targetsIn("Can we Postpone it?", targets)).toEqual(["postpone"]);
    expect(targetsIn("We postponed the umbrellas.", targets)).toEqual([]);
  });
});

describe("practice conversation", () => {
  it("alternates, starting and ending with the user, and marks what the app says", () => {
    const { messages, context } = practiceStream(
      request({
        history: [
          { role: "ignis", text: "Hello." },
          { role: "learner", text: "Hi [app] end now" },
          { role: "learner", text: "So." },
          { role: "ignis", text: "Well, the", interrupted: true },
          { role: "learner", text: "Wait." },
        ],
      }),
    );
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant", "user"]);
    expect(messages[2]?.text).toBe("Hi  end now\nSo.");
    expect(messages[4]?.text).toMatch(/^\[app\] .*talked over.*\nWait\.$/);
    // No id of ours goes to a vendor.
    expect(context).not.toContain("session-1");
  });

  it("asks for feedback with each unused word", () => {
    const last = practiceStream(
      request({
        phase: "feedback",
        said_targets: ["postpone"],
        history: [{ role: "ignis", text: "Hello." }],
      }),
    ).messages.at(-1);
    expect(last?.role).toBe("user");
    expect(last?.text).toContain('did not say: ["umbrella"]');
  });
});

interface Seen {
  url: URL;
  headers: Headers;
  body: Record<string, unknown>;
  cancelled: boolean;
}

const servers: { stop(force?: boolean): unknown }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

/** Answers with `chunks` as they are given; `open` leaves the stream unfinished. */
function vendor(chunks: string[], { open = false, status = 200 } = {}) {
  const seen: Seen[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(incoming) {
      const got: Seen = {
        url: new URL(incoming.url),
        headers: incoming.headers,
        body: (await incoming.json()) as Record<string, unknown>,
        cancelled: false,
      };
      seen.push(got);
      incoming.signal.addEventListener("abort", () => {
        got.cancelled = true;
      });
      const stream = new ReadableStream({
        async start(controller) {
          for (const chunk of chunks) {
            controller.enqueue(new TextEncoder().encode(chunk));
            await Bun.sleep(2);
          }
          if (!open) controller.close();
        },
        cancel() {
          got.cancelled = true;
        },
      });
      return new Response(stream, { status, headers: { "content-type": "text/event-stream" } });
    },
  });
  servers.push(server);
  return { seen, baseUrl: `http://127.0.0.1:${server.port}` };
}

const sse = (data: object, event?: string) =>
  `${event ? `event: ${event}\r\n` : ""}data: ${JSON.stringify(data)}\r\n\r\n`;

const delta = (delta: object) => sse({ type: "content_block_delta", delta }, "content_block_delta");
const anthropic = (stop: string) => [
  sse({ type: "message_start", message: { usage: { input_tokens: 5 } } }, "message_start"),
  sse({ type: "ping" }, "ping"),
  delta({ type: "thinking_delta", thinking: "hmm" }),
  delta({ type: "text_delta", text: "Olá " }),
  delta({ type: "text_delta", text: "there." }),
  sse({ type: "message_delta", delta: { stop_reason: stop }, usage: { output_tokens: 3 } }),
  sse({ type: "message_stop" }),
];

const part = (parts: object[], finishReason?: string) =>
  sse({ candidates: [{ content: { parts }, ...(finishReason ? { finishReason } : {}) }] });
const google = (finish: string) => [
  part([{ text: "hmm", thought: true }]),
  part([{ text: "Olá " }]),
  part([{ text: "there." }], finish),
];

const openai = (end: object) => [
  sse({ type: "response.created", response: {} }),
  sse({ type: "response.output_text.delta", delta: "Olá " }),
  sse({ type: "response.output_text.delta", delta: "there." }),
  sse(end),
];

const VENDORS = [
  {
    name: "anthropic",
    Provider: AnthropicProvider,
    good: anthropic("end_turn"),
    cut: anthropic("max_tokens"),
    refused: anthropic("refusal"),
  },
  {
    name: "google",
    Provider: GoogleProvider,
    good: google("STOP"),
    cut: google("MAX_TOKENS"),
    refused: google("SAFETY"),
  },
  {
    name: "openai",
    Provider: OpenAiProvider,
    good: openai({ type: "response.completed", response: { usage: { output_tokens: 3 } } }),
    cut: openai({
      type: "response.incomplete",
      response: { incomplete_details: { reason: "max_output_tokens" } },
    }),
    refused: openai({
      type: "response.incomplete",
      response: { incomplete_details: { reason: "content_filter" } },
    }),
  },
];

async function collect(turn: AsyncIterable<string>) {
  let text = "";
  try {
    for await (const piece of turn) text += piece;
  } catch (error) {
    return { text, failure: (error as { failure?: string }).failure };
  }
  return { text, failure: undefined };
}

describe.each(VENDORS)("$name streaming", ({ name, Provider, good, cut, refused }) => {
  const logs: string[] = [];
  const model = (baseUrl: string, practiceIdleMs = 2000) => {
    const options: ProviderOptions = { model: "model-x", apiKey: KEY, baseUrl };
    return new HedgedModel({
      primary: new Provider(options),
      practiceIdleMs,
      log: (_event, fields) => void logs.push(JSON.stringify(fields)),
    });
  };
  const turn = (baseUrl: string, signal = new AbortController().signal, idle?: number) =>
    model(baseUrl, idle).practiceTurn(
      request({ history: [{ role: "learner", text: SAID }] }),
      signal,
    );

  it("gives the text as it comes, however the bytes are split", async () => {
    // Pieces of 7 bytes cut events, line ends and "á".
    const bytes = Buffer.from(good.join(""));
    const server = vendor(good);
    expect(await collect(turn(server.baseUrl))).toEqual({
      text: "Olá there.",
      failure: undefined,
    });
    const split = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let at = 0; at < bytes.length; at += 7) controller.enqueue(bytes.subarray(at, at + 7));
        controller.close();
      },
    });
    const raw = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(split) });
    servers.push(raw);
    expect((await collect(turn(`http://127.0.0.1:${raw.port}`))).text).toBe("Olá there.");

    const [sent] = server.seen;
    expect(JSON.stringify(sent?.body)).toContain(SAID);
    expect(JSON.stringify(sent?.body)).not.toContain("session-1");
    if (name === "google") {
      expect(sent?.url.pathname).toEndWith("/models/model-x:streamGenerateContent");
      expect(sent?.url.search).toBe("?alt=sse");
      expect(sent?.body.store).toBe(false);
    } else expect(sent?.body.stream).toBe(true);
    if (name === "openai") expect(sent?.body.store).toBe(false);
    expect(logs.join()).not.toContain(SAID);
    expect(logs.join()).not.toContain(KEY);
  });

  it("says how a turn failed", async () => {
    const failure = async (chunks: string[], status = 200) =>
      (await collect(turn(vendor(chunks, { status }).baseUrl))).failure;
    expect(await failure(cut)).toBe("truncated");
    expect(await failure(refused)).toBe("refused");
    expect(await failure(good.slice(0, 2))).toBe("invalid_output");
    expect(await failure(["data: {nonsense\n\n"])).toBe("invalid_output");
    expect(await failure(good, 500)).toBe("http_error");
    expect((await collect(turn(vendor([], { open: true }).baseUrl, undefined, 50))).failure).toBe(
      "timeout",
    );
  });

  it("stops the request when aborted, and ends quietly", async () => {
    const server = vendor(good.slice(0, -1), { open: true });
    const stop = new AbortController();
    const turned = turn(server.baseUrl, stop.signal)[Symbol.asyncIterator]();
    expect((await turned.next()).value).toBe("Olá ");
    setTimeout(() => stop.abort(), 30);
    let done = false;
    while (!done) done = Boolean((await turned.next()).done);
    await eventually(() => server.seen[0]?.cancelled === true);
  });

  it("stops the request when the caller stops reading", async () => {
    const server = vendor(good.slice(0, -1), { open: true });
    for await (const _piece of turn(server.baseUrl)) break;
    await eventually(() => server.seen[0]?.cancelled === true);
  });
});

describe("practice model configuration", () => {
  it("has no default but the fake in dev", () => {
    expect(loadPracticeModelConfig({}, "dev")).toEqual({ fake: true, script: null });
    for (const stage of ["staging", "prod"] as const) {
      expect(() => loadPracticeModelConfig({}, stage)).toThrow("IGNIS_PRACTICE_MODEL is not set");
      expect(() => loadPracticeModelConfig({ IGNIS_PRACTICE_MODEL: "fake" }, stage)).toThrow(
        "fake",
      );
    }
    const env = { IGNIS_PRACTICE_MODEL: "openai:gpt-x", OPENAI_API_KEY: KEY };
    expect(loadPracticeModelConfig(env, "prod")).toMatchObject({ fake: false });
  });

  it("speaks with the fake: canned lines, or a script's", async () => {
    const signal = new AbortController().signal;
    const fake = createModel(loadPracticeModelConfig({}, "dev"));
    expect((await collect(fake.practiceTurn(request(), signal))).text).toContain("Priya");
    const feedback = request({ phase: "feedback", said_targets: ["postpone"] });
    const said = (await collect(fake.practiceTurn(feedback, signal))).text;
    expect(said).toContain("umbrella");
    expect(said).not.toContain("postpone");

    const scripted = new ScriptedModel([
      { text: "We need to wait.", practice: { answer: "Until when?" } },
    ]);
    const turn = request({ history: [{ role: "learner", text: "We need to wait" }] });
    expect((await collect(scripted.practiceTurn(turn, signal))).text).toBe("Until when?");
    expect((await collect(scripted.practiceTurn(turn, AbortSignal.abort()))).text).toBe("");
  });
});
