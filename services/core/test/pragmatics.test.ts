// The pragmatics catalogue and misreading alerts (F5, 7.6, D-030, D-076). The catalogues here are
// test data: nothing in this file approves an entry of the repository's catalogue.
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Card, type Language, validateCard } from "@ignis/contracts";
import { FastPath, type Heard } from "../src/gateway/fastpath.ts";
import { sessionPack } from "../src/gateway/participants.ts";
import {
  APPROVERS,
  approvedEntries,
  buildPack,
  DEFAULT_SETTINGS,
  type DecisionSettings,
  type Intervention,
  type PragmaticEntry,
  parseCatalogue,
} from "../src/intelligence/index.ts";
import { lineSpans } from "../src/intelligence/spans.ts";
import { type ScriptEntry, ScriptedModel } from "../src/models/scripted.ts";
import { misreadCompletion, parseMisread } from "../src/models/tasks.ts";
import { approvedCatalogue, readCatalogue } from "../src/pragmatics.ts";
import { eventually } from "./helpers.ts";

const LOOK = "Thanks for raising it, we'll look into it.";
const THINK = "Let me think about it and talk later.";

const entry = (over: Partial<PragmaticEntry> = {}): PragmaticEntry => ({
  id: "test-look",
  language: "en",
  pattern: "(we'll|i'll) look into (it|this)",
  expression: "we'll look into it",
  intended_meaning: { "pt-BR": "Muitas vezes não é um compromisso.", en: "Often no commitment." },
  misread_meaning: { en: "It can be read as a commitment." },
  example: "We'll look into it.",
  status: "approved",
  reviewed_by: "test data",
  version: 1,
  ...over,
});

const think = entry({
  id: "test-think",
  pattern: "let me think about it",
  expression: "let me think about it",
  intended_meaning: { "pt-BR": "Pode ser um não educado." },
});

const agrees = (text: string, delay_ms = 0, confidence = 0.95): ScriptEntry => ({
  text,
  misread: { answer: { match: 0, confidence }, delay_ms, late: true },
});

interface Setup {
  script?: ScriptEntry[];
  entries?: readonly PragmaticEntry[];
  settings?: Partial<DecisionSettings>;
  native?: Language;
  terms?: Parameters<typeof sessionPack>[3];
}

function path({ script = [agrees(LOOK), agrees(THINK)], ...setup }: Setup = {}) {
  const native = setup.native ?? "pt-BR";
  const person = {
    user_id: "usr_ana",
    display_name: "Ana",
    native_language: native,
    learning_language: native === "en" ? "pt-BR" : "en",
  } as const;
  const model = new ScriptedModel(script);
  const cards: Card[] = [];
  const records: Intervention[] = [];
  const logs: string[] = [];
  const fast = new FastPath({
    sessionId: "ses_1",
    userId: person.user_id,
    profile: "team",
    pack: sessionPack("cmp", "ses_1", person, setup.terms ?? []),
    model,
    pragmatics: setup.entries ?? [entry(), think],
    settings: { ...DEFAULT_SETTINGS, ...setup.settings },
    log: (event, fields) => logs.push(`${event} ${fields.stage ?? ""}`),
    emit: (event) => {
      if (event.type === "card.shown") cards.push(event.payload as Card);
    },
    shown: new Set(),
    recorded: (record) => records.push(record),
  });
  fast.listen(() => true);
  let n = 0;
  const hear = (text: string, source: "mic" | "system" = "system", language: Language = "en") => {
    n += 1;
    const own = source === "mic";
    const heard: Heard = {
      line: {
        segment_id: `seg_${n}`,
        speaker: { user_id: own ? person.user_id : null, label: own ? "Ana" : "Other speaker 1" },
        text,
        language,
        at: new Date().toISOString(),
        final: true,
      },
      source,
      words: [],
      ago: () => 0,
    };
    fast.hear(heard);
  };
  const asked = (task: string) => model.calls.filter((c) => c.task === task).length;
  return { fast, model, cards, records, logs, hear, asked };
}

describe("the repository's catalogue", () => {
  const all = readCatalogue();
  const asIfApproved = all.map((e) => ({ ...e, status: "approved", reviewed_by: "x" }) as const);

  it("is a draft with no reviewer, or approved by an approver", () => {
    expect(all.length).toBeGreaterThanOrEqual(30);
    for (const e of all)
      if (e.status === "draft") expect([e.id, e.reviewed_by]).toEqual([e.id, ""]);
      else expect(APPROVERS).toContain(e.reviewed_by);
    expect(approvedCatalogue()).toEqual(all.filter((e) => e.status === "approved"));
  });

  it("covers all three languages, worded as a possibility", () => {
    const hedged = {
      en: /^(Often|Can|May|Sometimes|Usually|In American usage)\b|, in American usage\.$/,
      "pt-BR": /^(Muitas vezes|Pode|Costuma|Às vezes|Geralmente|No inglês americano, muitas)/,
      "es-419":
        /^(Muchas veces|Puede|Suele|A veces|Generalmente|En el inglés estadounidense, muchas)/,
    };
    const feeling =
      /\b(feel|angry|nervous|bored|annoyed|upset|sente|irritad|nervos|chatead|siente|enojad|molest|aburrid|frustrad)/i;
    for (const language of ["en", "pt-BR", "es-419"])
      expect(all.filter((e) => e.language === language).length).toBeGreaterThanOrEqual(10);
    for (const e of all) {
      const targets =
        e.language === "en" ? (["en", "pt-BR", "es-419"] as const) : (["en", e.language] as const);
      for (const into of targets) {
        expect([e.id, into, e.intended_meaning[into]]).toEqual([
          e.id,
          into,
          expect.stringMatching(hedged[into]),
        ]);
        expect(e.misread_meaning[into]).toBeTruthy();
        expect(`${e.intended_meaning[into]} ${e.misread_meaning[into]}`).not.toMatch(feeling);
      }
    }
  });

  it("has patterns that fit their own example", () => {
    const pack = buildPack({
      company_id: "c",
      session_id: "",
      participants: [],
      languages: ["en", "pt-BR", "es-419"],
      terms: [],
    });
    for (const e of asIfApproved) {
      const spans = lineSpans(e.example, e.language, pack, [e]);
      expect([e.id, spans.some((s) => s.entry === `${e.id}@${e.version}`)]).toEqual([e.id, true]);
    }
  });

  it("shows nothing of a draft: no card, no model asked about it, no hover span", async () => {
    const drafts = all.filter((e) => e.status === "draft");
    const pack = buildPack({
      company_id: "c",
      session_id: "",
      participants: [],
      languages: ["en", "pt-BR", "es-419"],
      terms: [],
    });
    for (const e of drafts) {
      expect(approvedEntries([e])).toEqual([]);
      expect(lineSpans(e.example, e.language, pack, [e]).filter((s) => s.entry)).toEqual([]);
    }
    // Even handed to the fast path as they are.
    const p = path({ entries: drafts });
    p.hear(LOOK);
    p.hear(THINK);
    await Bun.sleep(30);
    expect(p.cards).toEqual([]);
    expect(p.asked("misread")).toBe(0);
    p.fast.close();
  });

  it("is refused whole when an entry is wrong", () => {
    expect(() => parseCatalogue({})).toThrow();
    for (const bad of [
      { status: "reviewed" },
      { reviewed_by: null },
      { pattern: "(we will|i will) look" },
      { intended_meaning: {} },
      { language: "en-US" },
    ])
      expect(() => parseCatalogue([{ ...entry(), ...bad }])).toThrow("test-look");
    expect(() => parseCatalogue([entry(), entry()])).toThrow("test-look");
  });

  it("takes an approval from an approver only", () => {
    expect(approvedEntries([entry({ reviewed_by: "Tasnim" })])).toHaveLength(1);
    expect(approvedEntries([entry({ reviewed_by: "Matheus" })])).toHaveLength(1);
    expect(approvedEntries([entry({ reviewed_by: "someone else" })])).toEqual([]);
    expect(approvedEntries([entry({ reviewed_by: "Tasnim", status: "draft" })])).toEqual([]);
  });
});

describe("misreading alerts on the fast path", () => {
  it("shows the listener the catalogue's text, and nothing of the speaker's words", async () => {
    const p = path();
    p.hear(LOOK);
    await eventually(() => expect(p.cards).toHaveLength(1));
    const card = p.cards[0] as Card;
    expect(validateCard(card)).toBe(true);
    expect(card).toMatchObject({
      kind: "misread_alert",
      signal: "misread_risk",
      targets: ["usr_ana"],
      expression: "we'll look into it",
      meaning: "Muitas vezes não é um compromisso.",
      plain: null,
      meaning_source: "catalogue",
      language: "en",
      example: null,
      said: null,
    });
    expect(p.records).toMatchObject([{ kind: "misread_alert", shown: true }]);
    // One model call: nothing is also asked to explain the sentence.
    expect([p.asked("misread"), p.asked("explain"), p.asked("judge")]).toEqual([1, 0, 0]);
    p.fast.close();
  });

  it("says nothing to the speaker or to a listener of the sentence's own language", async () => {
    const speaker = path();
    speaker.hear(LOOK, "mic");
    const native = path({ native: "en" });
    native.hear(LOOK);
    await Bun.sleep(30);
    expect([speaker.asked("misread"), native.asked("misread")]).toEqual([0, 0]);
    expect([...speaker.cards, ...native.cards]).toEqual([]);
    speaker.fast.close();
    native.fast.close();
  });

  it("is silent when the model says no, is unsure or does not answer", async () => {
    for (const script of [
      [{ text: LOOK, misread: { answer: { match: null, confidence: 0.9 } } }],
      [agrees(LOOK, 0, 0.2)],
      [{ text: LOOK, misread: { answer: { match: 5, confidence: 0.9 } } }],
    ]) {
      const p = path({ script });
      p.hear(LOOK);
      await Bun.sleep(30);
      expect(p.asked("misread")).toBe(1);
      expect(p.records).toEqual([]);
      p.fast.close();
    }
  });

  it("keeps the 3 s deadline: a late answer is dropped, not shown", async () => {
    const p = path({ script: [agrees(LOOK, 80)], settings: { listener_deadline_ms: 30 } });
    p.hear(LOOK);
    await eventually(() => expect(p.records).toHaveLength(1));
    expect(p.records[0]).toMatchObject({ shown: false, dropped_reason: "late_drop" });
    expect(p.cards).toEqual([]);
    p.fast.close();
  });

  it("shows each once, keeps the gap, and never covers a word hint", async () => {
    const gap = path({ settings: { listener_min_gap_ms: 60_000 } });
    gap.hear(LOOK);
    await eventually(() => expect(gap.cards).toHaveLength(1));
    gap.hear(THINK);
    await Bun.sleep(30);
    expect(gap.cards).toHaveLength(1);
    gap.fast.close();

    const once = path({ settings: { listener_min_gap_ms: 0 } });
    once.hear(LOOK);
    await eventually(() => expect(once.cards).toHaveLength(1));
    once.hear(LOOK);
    await Bun.sleep(30);
    expect(once.cards).toHaveLength(1);
    expect(once.asked("misread")).toBe(1);
    once.fast.close();

    const hint = path({ settings: { card_ttl_ms: 5000 } });
    hint.hear("I need to adiar my meeting tomorrow.", "mic");
    hint.hear(LOOK);
    await eventually(() => expect(hint.records).toHaveLength(2));
    expect(hint.records[1]).toMatchObject({ kind: "misread_alert", shown: false });
    expect(hint.cards.map((c) => c.kind)).toEqual(["word_hint"]);
    hint.fast.close();
  });

  it("follows the listener rules: switched off, too short or serious talk", async () => {
    const off = path();
    off.fast.listen(() => false);
    off.hear(LOOK);
    const quiet = path();
    quiet.hear("We'll look into it.");
    quiet.hear("After he passed away, we'll look into it for you.");
    await Bun.sleep(30);
    expect([off.asked("misread"), quiet.asked("misread")]).toEqual([0, 0]);
    off.fast.close();
    quiet.fast.close();
  });

  it("lets the company's glossary answer first, with one card", async () => {
    const p = path({
      terms: [
        {
          surface: "Zephyr",
          normalized: "zephyr",
          language: "en",
          kind: "product",
          meaning: "o sistema",
          meaning_language: "pt-BR",
          plain: null,
        },
      ],
    });
    p.hear("About Zephyr, we'll look into it.");
    await Bun.sleep(30);
    expect(p.cards.map((c) => c.meaning_source)).toEqual(["glossary"]);
    expect(p.asked("misread")).toBe(0);
    p.fast.close();
  });
});

describe("the model's part", () => {
  it("gets numbered candidates and no ids of ours", () => {
    const sent = misreadCompletion({
      segment_id: "seg_secret",
      sentence: { speaker_label: "usr_secret", language: "en", text: LOOK },
      previous: [],
      candidates: [{ expression: "x", meaning: "Often y.", example: "z" }],
    });
    expect(sent.task).toBe("misread");
    expect(sent.input).not.toContain("secret");
    expect(JSON.parse(sent.input).candidates).toEqual([
      { n: 0, expression: "x", meaning: "Often y.", example: "z" },
    ]);
  });

  it("is believed only when it names a candidate or none", () => {
    const parse = (answer: object) => parseMisread(JSON.stringify(answer), 2);
    expect(parse({ match: 1, confidence: 0.8 })).toEqual({
      value: { match: 1, confidence: 0.8 },
    });
    expect(parse({ match: null, confidence: 0.8 })).not.toBeNull();
    for (const bad of [2, -1, 0.5, "0"]) expect(parse({ match: bad, confidence: 0.8 })).toBeNull();
    expect(parse({ match: 0, confidence: 2 })).toBeNull();
  });
});

// bench/fixtures/listener/misread.jsonl: synthetic, the Portuguese not reviewed by a person.
// `scripted` is the entry the fake model says is meant. The repository's drafts are run as if
// approved, here only, to check their patterns before somebody reviews them.
describe("misreading alert fixtures", () => {
  interface Row {
    id: string;
    direction: "en" | "pt";
    polarity: "positive" | "near_miss";
    listener_native: Language;
    source: "mic" | "system";
    language: Language;
    text: string;
    scripted: string | null;
    expect: string | null;
  }
  const rows: Row[] = readFileSync(
    join(import.meta.dir, "../../../bench/fixtures/listener/misread.jsonl"),
    "utf8",
  )
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
  const entries = readCatalogue().map(
    (e): PragmaticEntry => ({ ...e, status: "approved", reviewed_by: "test data" }),
  );

  it("are at least 60, with near-misses in both directions", () => {
    expect(rows.length).toBeGreaterThanOrEqual(60);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    for (const direction of ["en", "pt"])
      for (const polarity of ["positive", "near_miss"])
        expect(
          rows.filter((r) => r.direction === direction && r.polarity === polarity).length,
        ).toBeGreaterThanOrEqual(10);
  });

  for (const row of rows)
    it(row.id, async () => {
      const model = new ScriptedModel([]);
      model.matchMisread = async (request) => {
        const meant = entries.find((e) => e.id === row.scripted)?.expression;
        const match = request.candidates.findIndex((c) => c.expression === meant);
        return { match: match < 0 ? null : match, confidence: 0.95 };
      };
      const cards: Card[] = [];
      const fast = new FastPath({
        sessionId: "ses",
        userId: "usr",
        profile: "team",
        pack: sessionPack(
          "cmp",
          "ses",
          {
            user_id: "usr",
            display_name: "Sam",
            native_language: row.listener_native,
            learning_language: row.listener_native === "en" ? "pt-BR" : "en",
          },
          [],
        ),
        model,
        pragmatics: entries,
        settings: DEFAULT_SETTINGS,
        log: () => {},
        emit: (event) => {
          if (event.type === "card.shown") cards.push(event.payload as Card);
        },
        shown: new Set(),
      });
      fast.listen(() => true);
      fast.hear({
        line: {
          segment_id: "seg",
          speaker: { user_id: row.source === "mic" ? "usr" : null, label: "x" },
          text: row.text,
          language: row.language,
          at: new Date().toISOString(),
          final: true,
        },
        source: row.source,
        words: [],
        ago: () => 0,
      });
      await Bun.sleep(1);
      const alerts = cards.filter((c) => c.kind === "misread_alert").map((c) => c.expression);
      const wanted = entries.find((e) => e.id === row.expect)?.expression;
      expect(alerts).toEqual(wanted ? [wanted] : []);
      fast.close();
    });
});
