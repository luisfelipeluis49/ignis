// Rules the fixtures do not reach: timing, partials, pauses, quiet states and purity.
import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { validateCard } from "@ignis/contracts";
import {
  buildPack,
  DEFAULT_SETTINGS,
  DEV_USED_AS_IS,
  decide,
  gate,
  keepSuggestion,
  type Participant,
  type Sentence,
  type SessionContext,
  spokenLanguage,
  type TranscriptUpdate,
} from "../src/intelligence/index.ts";
import { parseJudge } from "../src/models/tasks.ts";

const ana: Participant = {
  user_id: "usr_ana",
  display_name: "Ana",
  native_language: "pt-BR",
  learning_language: "en",
  on_ignis: true,
};
const ben: Participant = {
  user_id: "usr_ben",
  display_name: "Ben",
  native_language: "en",
  learning_language: null,
  on_ignis: true,
};

const pack = () =>
  buildPack({
    company_id: "cmp_dev",
    session_id: "ses_1",
    participants: [ana, ben],
    terms: [...DEV_USED_AS_IS],
  });
const shared = pack();

const update = (text: string, over: Partial<TranscriptUpdate> = {}): TranscriptUpdate => ({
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

const context = (over: Partial<SessionContext> = {}): SessionContext => ({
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

const sentence = (text: string, over: Partial<TranscriptUpdate> = {}): Sentence => {
  const heard = update(text, over);
  return { ...heard, meeting_id: null, gate: gate(heard, shared), trigger_at: 1000 };
};

describe("gate on partials", () => {
  const partial = (text: string, silence_ms = 0) =>
    gate(update(text, { final: false, silence_ms }), shared).action;

  it("waits while the last word may still grow, then fires before the sentence ends", () => {
    expect(partial("I need to adiar")).not.toBe("FIRE");
    expect(partial("I need to adiar my")).toBe("FIRE");
    expect(partial("I need to adiar", 700)).toBe("FIRE");
    expect(partial("They asked me for a desconto.")).toBe("FIRE");
    expect(partial("I forgot my guarda")).not.toBe("FIRE");
  });

  it("waits for the end of the asked-about words", () => {
    expect(partial("Ignis, how do you say prazo")).toBe("ESCALATE");
    expect(partial("Ignis, how do you say prazo?")).toBe("FIRE");
  });

  it("escalates a long pause mid-sentence", () => {
    expect(gate(update("We will send the", { final: false, silence_ms: 1500 }), shared)).toEqual({
      action: "ESCALATE",
      reason: "filled_pause",
    });
    const words = ["We", "ship", "it"].map((text, i) => ({
      text,
      confidence: 1,
      startMs: i === 2 ? 2500 : i * 300,
      endMs: i === 2 ? 2700 : i * 300 + 250,
    }));
    expect(gate(update("We ship it", { words }), shared)).toEqual({
      action: "ESCALATE",
      reason: "long_pause",
    });
  });

  it("matches a hyphenated word written as two", () => {
    expect(gate(update("I forgot my guarda chuva at home."), shared).action).toBe("FIRE");
  });

  it("never hints a word the team uses as it is, nor a name", () => {
    expect(gate(update("The reunião moved to Monday."), shared).action).not.toBe("FIRE");
    expect(gate(update("We met at Praia Grande."), shared).action).not.toBe("FIRE");
  });
});

describe("decide", () => {
  it("shows a switch with the contract card", () => {
    const [shown] = decide(sentence("I need to adiar my meeting tomorrow."), null, context());
    expect(shown?.card).toEqual({
      intervention_id: "int_1",
      kind: "word_hint",
      signal: "code_switch",
      targets: ["usr_ana"],
      expression: "postpone",
      meaning: "adiar",
      language: "en",
      plain: null,
      meaning_source: null,
      example: null,
      said: "adiar",
      candidates: null,
      tier: 1,
      expires_at: new Date(1100 + 8000).toISOString(),
    });
    expect(shown?.latency_ms).toBe(100);
  });

  it("gives one card per segment", () => {
    const said = sentence("I need to adiar my meeting tomorrow.");
    const first = decide(said, null, context());
    expect(decide(said, null, context({ interventions: first }))).toEqual([]);
  });

  it("holds every hint in interpreter mode and says nothing in practice", () => {
    const said = sentence("I need to adiar my meeting tomorrow.");
    const held = decide(said, null, context({ interpreter_on: true }));
    expect(held[0]).toMatchObject({ shown: false, dropped_reason: "interpreter", card: null });
    expect(decide(said, null, context({ mode: "practice" }))).toEqual([]);
  });

  it("drops a late gate card", () => {
    const [late] = decide(
      sentence("I need to adiar my meeting tomorrow."),
      null,
      context({ now: () => 3001 }),
    );
    expect(late).toMatchObject({ shown: false, dropped_reason: "late_drop" });
  });

  it("stays quiet in serious talk unless asked", () => {
    const history = [
      {
        segment_id: "seg_0",
        source: "system" as const,
        user_id: null,
        speaker_label: "Other speaker 1",
        text: "My father passed away on Monday.",
        language: "en" as const,
        ended_at: 0,
      },
    ];
    const switched = sentence("I need to adiar my meeting.");
    expect(decide(switched, null, context({ history }))).toEqual([]);
    const asked = sentence("Ignis, how do you say prazo?");
    expect(decide(asked, null, context({ history }))[0]?.shown).toBe(true);
  });

  const judged = {
    intervene: true,
    signal: "talks_around" as const,
    owner: "speaker" as const,
    expression: "umbrella",
    meaning: "guarda-chuva",
    language: "en" as const,
    plain: null,
    confidence: 0.9,
  };

  it("keeps a judged word the speaker already said, a listener card and a used-as-is word quiet", () => {
    const found = sentence("The thing for rain, the umbrella.");
    expect(decide(found, judged, context())).toEqual([]);
    const said = sentence("The thing that keeps you dry.");
    expect(decide(said, { ...judged, owner: "listeners", signal: "idiom" }, context())).toEqual([]);
    const asIs = decide(said, { ...judged, expression: "deploy" }, context());
    expect(asIs[0]?.dropped_reason).toBe("used_as_is");
  });

  it("makes a judged question that names a colleague a silent hint", () => {
    const said = sentence("Ben, how do you say the thing for the rain?");
    expect(decide(said, { ...judged, signal: "says_unknown" }, context())[0]?.card).toMatchObject({
      kind: "word_hint",
      signal: "asks_partner",
    });
  });

  it("emits contract-valid candidates cards and checks self-recovery and used_as_is", () => {
    const parsed = parseJudge(
      JSON.stringify({
        intervene: true,
        signal: "trails_off",
        owner: "speaker",
        expression: null,
        meaning: null,
        language: "en",
        plain: null,
        candidates: [
          { expression: "postpone", meaning: "adiar" },
          { expression: "reschedule", meaning: "reagendar" },
        ],
        confidence: 0.85,
      }),
    );
    expect(parsed).not.toBeNull();
    const hesitant = sentence("We should, um, maybe move it to Friday?");
    const [shown] = decide(hesitant, parsed?.value ?? null, context());
    expect(shown?.shown).toBe(true);
    expect(shown?.card).toEqual({
      intervention_id: "int_1",
      kind: "word_hint",
      signal: "trails_off",
      targets: ["usr_ana"],
      expression: null,
      meaning: null,
      language: "en",
      plain: null,
      meaning_source: null,
      example: null,
      said: null,
      candidates: [
        { expression: "postpone", meaning: "adiar" },
        { expression: "reschedule", meaning: "reagendar" },
      ],
      tier: 2,
      expires_at: new Date(1100 + 8000).toISOString(),
    });
    expect(validateCard(shown?.card)).toBe(true);

    // Self-recovery suppresses when any candidate appears in the sentence.
    const selfRecovered = sentence("We should, um, maybe reschedule it to Friday?");
    expect(decide(selfRecovered, parsed?.value ?? null, context())).toEqual([]);

    // `used_as_is` drops when 0 candidates remain, promotes when 1 remains, and filters when 2+ remain.
    const allAsIs = {
      ...judged,
      signal: "trails_off" as const,
      expression: null,
      meaning: null,
      candidates: [
        { expression: "deploy", meaning: "implantar" },
        { expression: "sprint", meaning: "sprint" },
      ],
    };
    expect(decide(hesitant, allAsIs, context())[0]?.dropped_reason).toBe("used_as_is");

    const mixedLeavingOne = {
      ...allAsIs,
      candidates: [
        { expression: "deploy", meaning: "implantar" },
        { expression: "postpone", meaning: "adiar" },
      ],
    };
    const [mixedOneShown] = decide(hesitant, mixedLeavingOne, context());
    expect(mixedOneShown?.shown).toBe(true);
    expect(mixedOneShown?.expression).toBe("postpone");
    expect(mixedOneShown?.meaning).toBe("adiar");
    expect(mixedOneShown?.card?.expression).toBe("postpone");
    expect(mixedOneShown?.card?.meaning).toBe("adiar");
    expect(mixedOneShown?.card?.candidates).toBeNull();
    expect(validateCard(mixedOneShown?.card)).toBe(true);

    const mixedLeavingTwo = {
      ...allAsIs,
      candidates: [
        { expression: "deploy", meaning: "implantar" },
        { expression: "postpone", meaning: "adiar" },
        { expression: "reschedule", meaning: "reagendar" },
      ],
    };
    const [mixedTwoShown] = decide(hesitant, mixedLeavingTwo, context());
    expect(mixedTwoShown?.shown).toBe(true);
    expect(mixedTwoShown?.expression).toBeNull();
    expect(mixedTwoShown?.meaning).toBeNull();
    expect(mixedTwoShown?.card?.expression).toBeNull();
    expect(mixedTwoShown?.card?.meaning).toBeNull();
    expect(mixedTwoShown?.card?.candidates).toEqual([
      { expression: "postpone", meaning: "adiar" },
      { expression: "reschedule", meaning: "reagendar" },
    ]);
    expect(validateCard(mixedTwoShown?.card)).toBe(true);

    // Disallowed signals cannot emit candidates cards even if passed directly to decide().
    for (const signal of ["code_switch", "false_friend", "not_understood"] as const) {
      expect(
        decide(
          hesitant,
          {
            ...allAsIs,
            signal,
            candidates: [
              { expression: "postpone", meaning: "adiar" },
              { expression: "reschedule", meaning: "reagendar" },
            ],
          },
          context(),
        ),
      ).toEqual([]);
    }

    // If `expression` is set alongside `candidates`, `candidates` on the card stays null.
    const [singleShown] = decide(
      hesitant,
      { ...judged, candidates: [{ expression: "parasol", meaning: "sombrinha" }] },
      context(),
    );
    expect(singleShown?.card?.expression).toBe("umbrella");
    expect(singleShown?.card?.candidates).toBeNull();
    expect(validateCard(singleShown?.card)).toBe(true);
  });

  it("recovers mis-tagged English sentences, adia, planilla, and guada chuva", () => {
    const misTaggedPlanilha = sentence("Can you send me the planilha?", { language: "pt-BR" });
    expect(misTaggedPlanilha.gate).toMatchObject({
      action: "FIRE",
      card: { signal: "code_switch", expression: "spreadsheet", said: "planilha" },
    });
    expect(decide(misTaggedPlanilha, null, context())[0]?.card).toMatchObject({
      targets: ["usr_ana"],
      expression: "spreadsheet",
    });

    const misTaggedDesconto = sentence("They asked me for a desconto.", { language: "pt-BR" });
    expect(misTaggedDesconto.gate).toMatchObject({
      action: "FIRE",
      card: { signal: "code_switch", expression: "discount", said: "desconto" },
    });

    const genuinePt = update("Eu esqueci meu umbrella no escritório.", { language: "en" });
    expect(spokenLanguage(genuinePt.text, "en", shared)).toBe("pt-BR");
    expect(gate(genuinePt, shared).action).not.toBe("FIRE");

    expect(gate(update("I need to adia my meeting tomorrow."), shared)).toMatchObject({
      action: "FIRE",
      card: { signal: "code_switch", expression: "postpone", said: "adia" },
    });

    expect(gate(update("Can you send me the planilla?"), shared)).toMatchObject({
      action: "FIRE",
      card: { signal: "code_switch", expression: "spreadsheet", said: "planilla" },
    });
    expect(gate(update('She said "planilla" once.'), shared).action).not.toBe("FIRE");
    expect(gate(update("I checked Planilla yesterday."), shared).action).not.toBe("FIRE");

    expect(gate(update("I forgot my guada chuva at the office."), shared)).toMatchObject({
      action: "FIRE",
      card: { signal: "code_switch", expression: "umbrella", said: "guada chuva" },
    });
    expect(gate(update("There is heavy chuva outside."), shared)).toMatchObject({
      action: "FIRE",
      card: { signal: "code_switch", expression: "rain", said: "chuva" },
    });

    const lowConf = (word: string, confidence: number) =>
      update(`I need to ${word} my meeting.`, {
        words: [
          { text: "I", confidence: 1, startMs: 0, endMs: 100 },
          { text: "need", confidence: 1, startMs: 100, endMs: 200 },
          { text: "to", confidence: 1, startMs: 200, endMs: 300 },
          { text: word, confidence, startMs: 300, endMs: 500 },
          { text: "my", confidence: 1, startMs: 500, endMs: 600 },
          { text: "meeting.", confidence: 1, startMs: 600, endMs: 800 },
        ],
      });
    expect(gate(lowConf("ajar", 0.72), shared)).toEqual({
      action: "ESCALATE",
      reason: "other_language",
    });
    // Infinitive "to + ajar" escalates even at high confidence, while literal "was ajar" drops.
    expect(gate(lowConf("ajar", 0.99), shared)).toEqual({
      action: "ESCALATE",
      reason: "other_language",
    });
    expect(
      gate(
        update("The door was ajar yesterday.", {
          words: [
            { text: "The", confidence: 1, startMs: 0, endMs: 100 },
            { text: "door", confidence: 1, startMs: 100, endMs: 200 },
            { text: "was", confidence: 1, startMs: 200, endMs: 300 },
            { text: "ajar", confidence: 0.99, startMs: 300, endMs: 500 },
            { text: "yesterday.", confidence: 1, startMs: 500, endMs: 700 },
          ],
        }),
        shared,
      ),
    ).toEqual({ action: "DROP" });

    // PT->EN phonetic skeleton rescues "guadashuva" and "guardachuva" in Tier 1.
    expect(gate(update("I forgot my guadashuva at the office."), shared)).toMatchObject({
      action: "FIRE",
      card: { signal: "code_switch", expression: "umbrella", said: "guadashuva" },
    });
    expect(gate(update("I forgot my guardachuva at the office."), shared)).toMatchObject({
      action: "FIRE",
      card: { signal: "code_switch", expression: "umbrella", said: "guardachuva" },
    });

    // Wrong per-word pt-BR tags on English function words do not suppress desconto via inForeignRun.
    expect(
      gate(
        update("They asked me for a desconto.", {
          language: "pt-BR",
          words: ["They", "asked", "me", "for", "a", "desconto."].map((text, i) => ({
            text,
            language: "pt-BR",
            confidence: 0.95,
            startMs: i * 200,
            endMs: i * 200 + 180,
          })),
        }),
        shared,
      ),
    ).toMatchObject({
      action: "FIRE",
      card: { signal: "code_switch", expression: "discount", said: "desconto" },
    });

    // Open-vocabulary OOV PT word outside CONCEPTS escalates even at high confidence,
    // while common English words at 0.70 stay DROP (and escalate only below 0.60).
    expect(
      gate(
        update("We need to issue an estorno today.", {
          words: ["We", "need", "to", "issue", "an", "estorno", "today."].map((text, i) => ({
            text,
            language: "en",
            confidence: 0.95,
            startMs: i * 200,
            endMs: i * 200 + 180,
          })),
        }),
        shared,
      ),
    ).toEqual({ action: "ESCALATE", reason: "other_language" });
    expect(gate(lowConf("adjust", 0.7), shared)).toEqual({ action: "DROP" });
    expect(gate(lowConf("adjust", 0.55), shared)).toEqual({
      action: "ESCALATE",
      reason: "other_language",
    });

    const tier2Switch = decide(
      sentence("I need to ajar my meeting."),
      {
        intervene: true,
        signal: "code_switch",
        owner: "speaker",
        expression: "postpone",
        meaning: "adiar",
        language: "en",
        plain: null,
        confidence: 0.9,
      },
      context(),
    );
    expect(tier2Switch[0]?.card).toMatchObject({
      kind: "word_hint",
      signal: "code_switch",
      expression: "postpone",
      tier: 2,
      targets: ["usr_ana"],
    });
  });

  it("catches false friends and asking patterns without false-firing on ordinary uses", () => {
    expect(gate(update("I will attend the phone."), shared)).toMatchObject({
      action: "FIRE",
      card: { signal: "false_friend", expression: "answer", meaning: "atender", said: "attend" },
    });
    expect(gate(update("I will assist the meeting tomorrow."), shared)).toMatchObject({
      action: "FIRE",
      card: { signal: "false_friend", expression: "attend", meaning: "assistir", said: "assist" },
    });
    expect(gate(update("Let me resume the report."), shared)).toMatchObject({
      action: "FIRE",
      card: { signal: "false_friend", expression: "summarize", meaning: "resumir", said: "resume" },
    });
    expect(gate(update("I have a compromise tomorrow."), shared)).toMatchObject({
      action: "FIRE",
      card: {
        signal: "false_friend",
        expression: "appointment",
        meaning: "compromisso",
        said: "compromise",
      },
    });

    expect(gate(update("How do you call this in English?"), shared)).toEqual({
      action: "ESCALATE",
      reason: "asking_phrase",
    });
    expect(
      gate(update("Qual a palavra pra planilha?", { language: "pt-BR" }), shared),
    ).toMatchObject({
      action: "FIRE",
      card: {
        kind: "asked_answer",
        signal: "says_unknown",
        expression: "spreadsheet",
        said: "planilha",
      },
    });

    expect(gate(update("Let's meet at the café downstairs."), shared).action).not.toBe("FIRE");
    expect(gate(update("I will attend their call on Monday."), shared).action).not.toBe("FIRE");
    expect(gate(update("I will attend the customer meeting."), shared).action).not.toBe("FIRE");
    expect(gate(update("Can you assist me with this ticket?"), shared).action).not.toBe("FIRE");
    expect(gate(update("Let's resume after lunch."), shared).action).not.toBe("FIRE");
    expect(gate(update("Let's resume the meeting after lunch."), shared).action).not.toBe("FIRE");
    expect(gate(update("Can we resume this discussion tomorrow?"), shared).action).not.toBe("FIRE");
    expect(gate(update("We have a compromise on the price."), shared).action).not.toBe("FIRE");
  });
});

describe("suggestion", () => {
  const original = "I need to adiar my meeting.";
  const keep = (proposed: string | null) => keepSuggestion(proposed, original, "en", shared);

  it("drops what is empty, unchanged, too long or in the other language", () => {
    expect(keep("I need to postpone my meeting.")).toBe("I need to postpone my meeting.");
    expect(keep(null)).toBeNull();
    expect(keep("i need to adiar my meeting")).toBeNull();
    expect(keep("I need to postpone my meeting until some day in the next week.")).toBeNull();
    expect(keep("Preciso adiar a reunião.")).toBeNull();
  });
});

describe("speed", () => {
  it("answers each transcript update within 50 ms once the pack is compiled", () => {
    const long =
      "So, um, the thing that we need to talk about is the budget, and then, you know, " +
      "we should... we need to look at the planilha before the client asks again ".repeat(12);
    const timed = (text: string, own = shared, final = true) => {
      const started = performance.now();
      gate(update(text, { final }), own);
      return performance.now() - started;
    };
    // The automaton is built once per pack object, on its first update: logged, not asserted.
    const firsts = Array.from({ length: 10 }, () => timed("Hello.", pack()));
    timed(long);
    const times: number[] = [];
    for (let i = 0; i < 500; i++)
      times.push(timed(long, shared, false), timed("I need to adiar my meeting tomorrow."));
    times.sort((a, b) => a - b);
    const at = (q: number) => (times[Math.floor(q * (times.length - 1))] as number).toFixed(2);
    console.log(
      `gate ms: p50 ${at(0.5)}, p99 ${at(0.99)}, max ${at(1)}; ` +
        `first update of a pack, worst ${Math.max(...firsts).toFixed(1)}`,
    );
    expect(times.at(-1)).toBeLessThan(50);
  });
});

describe("purity", () => {
  it("imports only the contracts and itself", () => {
    const root = join(import.meta.dir, "../src/intelligence");
    const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(
      (file) => file.endsWith(".ts") && !file.startsWith("prompts"),
    );
    const outside = files.flatMap((file) =>
      [...readFileSync(join(root, file), "utf8").matchAll(/(?:from|import\(|import)\s*"([^"]+)"/g)]
        .map((match) => match[1] as string)
        .filter(
          (from) =>
            from !== "@ignis/contracts" &&
            !(from.startsWith(".") && resolve(root, dirname(file), from).startsWith(root + sep)),
        )
        .map((from) => `${file}: ${from}`),
    );
    expect(outside).toEqual([]);
  });
});
