// Every fixture line has the format of README.md, and each category has enough cases.
import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AUDIO_SOURCES, CARD_KINDS, LANGUAGES, SIGNALS } from "@ignis/contracts";

type Json = Record<string, unknown>;

const SIGNAL_CATEGORIES = [
  "code_switch",
  "says_unknown",
  "asks_partner",
  "asks_ignis",
  "trails_off",
  "talks_around",
  "restarts",
  "false_friend",
  "not_understood",
];
const RULE_CATEGORIES = [
  "quiet_self_found",
  "quiet_deliberate_switch",
  "quiet_small_slip",
  "quiet_serious",
  "quiet_cooldown",
  "quiet_threshold",
  "quiet_deadline",
  "whose_word",
  "asked_word",
  "suggestion",
];

const files = [".", "heldout"].flatMap((folder) =>
  readdirSync(join(import.meta.dir, folder))
    .filter((name) => name.endsWith(".jsonl") && !name.startsWith("ordinary-talk"))
    .map((name) => ({ folder, name, path: join(import.meta.dir, folder, name) })),
);
const rows = files.flatMap(({ folder, name, path }) =>
  readFileSync(path, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => ({ folder, name, row: JSON.parse(line) as Json })),
);

const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isString = (v: unknown) => typeof v === "string" && v.length > 0;
const isBoolean = (v: unknown) => typeof v === "boolean";
const isCount = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0;
const oneOf = (values: readonly unknown[]) => (v: unknown) => values.includes(v);
const orNull = (check: (v: unknown) => boolean) => (v: unknown) => v === null || check(v);
const listOf = (check: (v: unknown) => boolean) => (v: unknown) =>
  Array.isArray(v) && v.every(check);
const someOf = (check: (v: unknown) => boolean) => (v: unknown) =>
  listOf(check)(v) && (v as unknown[]).length > 0;
const language = oneOf(LANGUAGES);
const signal = oneOf(SIGNALS);
const source = oneOf(AUDIO_SOURCES);

type Shape = Record<string, (v: unknown) => boolean>;

/** Names the fields that are missing, unknown or wrong. Keys ending in `?` are optional. */
function problems(value: unknown, shape: Shape): string[] {
  if (!isObject(value)) return ["not an object"];
  const known = new Set<string>();
  const bad: string[] = [];
  for (const [key, check] of Object.entries(shape)) {
    const name = key.replace("?", "");
    known.add(name);
    if (!(name in value)) {
      if (!key.endsWith("?")) bad.push(`missing ${name}`);
    } else if (!check(value[name])) bad.push(`bad ${name}`);
  }
  return [...bad, ...Object.keys(value).filter((key) => !known.has(key))];
}
const shaped = (shape: Shape) => (v: unknown) => problems(v, shape).length === 0;

const participant = shaped({
  user_id: isString,
  display_name: isString,
  native_language: language,
  learning_language: orNull(language),
  on_ignis: isBoolean,
});
const term = shaped({
  surface: isString,
  language,
  kind: oneOf(["acronym", "product", "client", "jargon", "idiom", "used_as_is"]),
});
const history = shaped({
  speaker: orNull(isString),
  source,
  text: isString,
  language,
  card_shown: isBoolean,
});
const candidate = shaped({
  expression: isString,
  meaning: isString,
});
const judge = shaped({
  intervene: isBoolean,
  signal: orNull(
    (v) => signal(v) && !["code_switch", "asks_partner", "asks_ignis"].includes(v as string),
  ),
  owner: orNull(oneOf(["speaker", "listeners"])),
  expression: orNull(isString),
  meaning: orNull(isString),
  language: orNull(language),
  plain: orNull(isString),
  "candidates?": orNull(listOf(candidate)),
  confidence: (v) => typeof v === "number" && v >= 0 && v <= 1,
});
const card = shaped({
  kind: someOf(oneOf(CARD_KINDS)),
  signal: someOf(signal),
  tier: someOf(oneOf([1, 2])),
  targets: someOf(isString),
  language,
  expression_any: someOf(isString),
  "candidates?": orNull(listOf(candidate)),
  "said?": isString,
});
const expectation = shaped({
  gate: someOf(oneOf(["DROP", "FIRE", "ESCALATE"])),
  card: orNull(card),
  suggestion: orNull(isString),
  "dropped_reason?": oneOf(["late_drop", "cooldown", "below_threshold", "no_owner"]),
});
const fixture: Shape = {
  id: isString,
  category: oneOf([...SIGNAL_CATEGORIES, ...RULE_CATEGORIES]),
  direction: oneOf(["en", "pt"]),
  polarity: oneOf(["positive", "near_miss"]),
  note: isString,
  tags: listOf(oneOf(["demo", "section19", "scripted_only"])),
  participants: someOf(participant),
  terms: listOf(term),
  history: listOf(history),
  source,
  speaker: orNull(isString),
  language,
  text: isString,
  "tagged_words?": (v) => isObject(v) && Object.values(v).every(language),
  "pauses?": someOf(shaped({ after: isString, ms: isCount })),
  judge: orNull(judge),
  "judge_latency_ms?": isCount,
  "scripted_suggestion?": isString,
  expect: expectation,
};

describe("fixtures", () => {
  it("have the format of the README", () => {
    const bad = rows.flatMap(({ name, row }) => {
      const found = problems(row, fixture);
      if (found.length > 0) return [`${row.id}: ${found.join(", ")}`];
      const r = row as Json & {
        text: string;
        speaker: string | null;
        participants: { user_id: string }[];
        expect: { gate: string[]; card: { targets: string[] } | null };
        judge: Json | null;
        pauses?: { after: string }[];
        tagged_words?: Json;
      };
      const users = new Set(r.participants.map((p) => p.user_id));
      const tokens = r.text.split(" ");
      const wrong: string[] = [];
      if (name !== `${row.category}.jsonl`) wrong.push("file name is not the category");
      if (r.speaker !== null && !users.has(r.speaker)) wrong.push("unknown speaker");
      if (r.expect.card?.targets.some((t) => !users.has(t))) wrong.push("unknown target");
      if (r.expect.gate.includes("ESCALATE") && r.judge === null) wrong.push("no scripted judge");
      if (r.pauses?.some((p) => !tokens.includes(p.after))) wrong.push("pause after no token");
      if (Object.keys(r.tagged_words ?? {}).some((w) => !r.text.includes(w)))
        wrong.push("tag on a word not said");
      return wrong.map((reason) => `${row.id}: ${reason}`);
    });
    expect(bad).toEqual([]);
  });

  it("have unique ids", () => {
    expect(new Set(rows.map(({ row }) => row.id)).size).toBe(rows.length);
  });

  it.each([...SIGNAL_CATEGORIES, ...RULE_CATEGORIES])("cover %s", (category) => {
    const own = rows.filter(({ row }) => row.category === category);
    const perDirection = SIGNAL_CATEGORIES.includes(category) ? 5 : 3;
    for (const direction of ["en", "pt"])
      for (const polarity of ["positive", "near_miss"]) {
        const count = own.filter(
          ({ row }) => row.direction === direction && row.polarity === polarity,
        ).length;
        expect(count).toBeGreaterThanOrEqual(perDirection);
      }
    const held = own.filter(({ folder }) => folder === "heldout").length;
    expect(held / own.length).toBeGreaterThanOrEqual(0.15);
    expect(held / own.length).toBeLessThanOrEqual(0.4);
  });

  it("keep the demo and Section 19 cases out of the held-out split", () => {
    const tagged = (tag: string) => rows.filter(({ row }) => (row.tags as string[]).includes(tag));
    expect(tagged("demo")).toHaveLength(2);
    const pinned = [...tagged("demo"), ...tagged("section19")];
    expect(pinned.filter(({ folder }) => folder === "heldout")).toEqual([]);
  });

  it("have labels that agree with their category and scripted judge", () => {
    const bad = rows.flatMap(({ row }) => {
      const { id, category, polarity, judge } = row as Record<string, string> & {
        judge: {
          intervene: boolean;
          expression: string | null;
          candidates?: { expression: string; meaning: string }[] | null;
        } | null;
      };
      const { gate, card } = row.expect as {
        gate: string[];
        card: { signal: string[]; expression_any: string[] } | null;
      };
      const wrong: string[] = [];
      if (SIGNAL_CATEGORIES.includes(category as string)) {
        if ((polarity === "positive") !== (card !== null)) wrong.push("polarity");
        if (card && !card.signal.includes(category as string)) wrong.push("signal");
      }
      if (category?.startsWith("quiet_") && (polarity === "positive") !== (card === null))
        wrong.push("polarity");
      if (card && gate.join() === "ESCALATE") {
        const answers = judge?.expression
          ? [judge.expression]
          : (judge?.candidates?.map((c) => c.expression) ?? []);
        if (!judge?.intervene || !answers.some((e) => card.expression_any.includes(e)))
          wrong.push("scripted judge does not give the card");
      }
      return wrong.map((reason) => `${id}: ${reason}`);
    });
    expect(bad).toEqual([]);
  });
});
