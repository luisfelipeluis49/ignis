// The scene of one practice (AGENTS.md 7.5, F11): new every time, from the person's own history.
// Who plays and which situation are chosen here, so that "never the same" does not depend on a
// model; the model writes the lines, which are never stored. Everything here carries what the
// person said: never log it.
import type { Language, ReportMistake } from "@ignis/contracts";
import { words } from "../intelligence/text.ts";
import type { WordCard } from "../memory/types.ts";
import type { PracticeRequest, PracticeTarget } from "../models/types.ts";
import type { Repository, SceneSummary, WordMoment } from "../storage/index.ts";
import { NAMES, ROLES, SITUATIONS, WORK_DAY } from "./scene-data.ts";

export const MAX_TARGETS = 4;
const BACKGROUND = 5;
/** How many of the newest reports give the mistakes. */
const REPORTS = 3;
const MOMENT_DAYS = 90;

export interface SceneInput {
  learning_language: Language;
  cards: readonly WordCard[];
  /** Oldest first. */
  moments: readonly WordMoment[];
  /** Newest report first. */
  mistakes: readonly ReportMistake[];
  /** The scenes of the last 30 days, newest first. */
  past: readonly SceneSummary[];
  random?: () => number;
}

export type PreparedScene = Pick<PracticeRequest, "scene" | "targets" | "background">;

/**
 * One of `all` that is not in `used` (newest first); when every one is, the one used longest ago.
 */
function fresh(all: readonly string[], used: readonly string[], random: () => number): string {
  const unused = all.filter((entry) => !used.includes(entry));
  if (unused.length) return unused[Math.floor(random() * unused.length)] as string;
  return all.reduce((oldest, entry) =>
    used.indexOf(entry) > used.indexOf(oldest) ? entry : oldest,
  );
}

/**
 * Up to four words still to be recalled: not yet REINFORCED nor past it. Those no recent scene
 * had come first, then the most recently needed.
 */
function chooseTargets(input: SceneInput): WordCard[] {
  const recency = (card: WordCard) => {
    const at = input.past.findIndex(
      (scene) => scene.language === card.language && scene.targets.includes(card.expression),
    );
    return at < 0 ? Number.POSITIVE_INFINITY : at;
  };
  return input.cards
    .filter(
      (card) =>
        card.language === input.learning_language &&
        (card.learning_state === "DISCOVERED" || card.learning_state === "ASSISTED"),
    )
    .sort((a, b) => {
      const [x, y] = [recency(a), recency(b)];
      if (x !== y) return x > y ? -1 : 1;
      return b.last_moment_at.localeCompare(a.last_moment_at);
    })
    .slice(0, MAX_TARGETS);
}

export function buildScene(input: SceneInput): PreparedScene {
  const random = input.random ?? Math.random;
  const { past } = input;
  const chosen = chooseTargets(input);
  const targets: PracticeTarget[] = chosen.map(({ expression, meaning }) => ({
    expression,
    meaning,
  }));
  const person_name = fresh(
    NAMES,
    past.map((s) => s.person_name),
    random,
  );
  const person_role = fresh(
    ROLES,
    past.map((s) => s.person_role),
    random,
  );
  let scene: PreparedScene["scene"];
  if (targets.length) {
    const topic_id = fresh(
      Object.keys(SITUATIONS),
      past.map((s) => s.topic_id),
      random,
    );
    const premise = SITUATIONS[topic_id] as string;
    scene = { kind: "role_play", person_name, person_role, topic_id, premise };
  } else scene = { kind: "work_day", person_name, person_role, ...WORK_DAY };

  return { scene, targets, background: background(input, chosen) };
}

/** The scene a session already has, from its record: the same person, situation and targets. */
function resumeScene(input: SceneInput, stored: SceneSummary): PreparedScene {
  // By expression, not by state: a target may have moved on during the session. A card that is
  // gone is left out.
  const chosen = stored.targets.flatMap(
    (expression) =>
      input.cards.find((c) => c.language === stored.language && c.expression === expression) ?? [],
  );
  const { person_name, person_role, topic_id } = stored;
  const premise = SITUATIONS[topic_id];
  const scene: PreparedScene["scene"] = premise
    ? { kind: "role_play", person_name, person_role, topic_id, premise }
    : { kind: "work_day", person_name, person_role, ...WORK_DAY };
  const targets = chosen.map(({ expression, meaning }) => ({ expression, meaning }));
  return { scene, targets, background: background(input, chosen) };
}

/** The targets already recalled: on a reconnect, what the session had heard. */
function recalled(input: SceneInput, targets: readonly PracticeTarget[]): string[] {
  return targets
    .map((target) => target.expression)
    .filter((expression) =>
      input.cards.some(
        (card) =>
          card.language === input.learning_language &&
          card.expression === expression &&
          (card.learning_state === "REINFORCED" || card.learning_state === "USED_INDEPENDENTLY"),
      ),
    );
}

function background(input: SceneInput, chosen: WordCard[]): PreparedScene["background"] {
  // What they said when they needed a word, the target words' first, newest first.
  const wanted = new Set(chosen.flatMap((card) => card.moment_segments));
  const newest = input.moments
    .filter((m) => m.language === input.learning_language && m.heard)
    .reverse();
  const said = [
    ...newest.filter((m) => wanted.has(m.segment_id)),
    ...newest.filter((m) => !wanted.has(m.segment_id)),
  ].map((m) => m.heard as string);
  const mistakes = input.mistakes
    // A report without quotes (D-085, D-088) has nothing to build on here.
    .filter((mistake) => mistake.said !== "")
    .slice(0, BACKGROUND)
    .map(({ topic, said, better }) => ({ topic, said, better }));
  return { said: [...new Set(said)].slice(0, BACKGROUND), mistakes };
}

export type SceneRepository = Pick<
  Repository,
  "cards" | "moments" | "recentMistakes" | "recentScenes" | "saveScene"
>;

/**
 * Reads the person's history, builds the scene, records it, and returns the request of the
 * opening line. The targets are fixed from here on: called again for the same session (a
 * reconnect), it gives the recorded scene, with an empty history.
 */
export async function startScene(
  repo: SceneRepository,
  session: { session_id: string; learning_language: Language; native_language: Language },
  options: { random?: () => number; now?: () => number } = {},
): Promise<PracticeRequest> {
  const now = (options.now ?? Date.now)();
  const [cards, moments, mistakes, past] = await Promise.all([
    repo.cards(),
    repo.moments({ since: new Date(now - MOMENT_DAYS * 86_400_000) }),
    repo.recentMistakes(REPORTS),
    repo.recentScenes(),
  ]);
  const { session_id, learning_language, native_language } = session;
  const input: SceneInput = {
    learning_language,
    cards,
    moments,
    mistakes,
    past,
    ...(options.random ? { random: options.random } : {}),
  };
  const stored = past.find((entry) => entry.session_id === session_id);
  const prepared = stored ? resumeScene(input, stored) : buildScene(input);
  if (!stored) {
    const { person_name, person_role, topic_id } = prepared.scene;
    await repo.saveScene({
      session_id,
      language: learning_language,
      person_name,
      person_role,
      topic_id,
      targets: prepared.targets.map((target) => target.expression),
    });
  }
  return {
    session_id,
    learning_language,
    native_language,
    ...prepared,
    history: [],
    phase: "scene",
    said_targets: recalled(input, prepared.targets),
  };
}

/**
 * The target expressions whose words are in `text`, whole and in order (as the learning rules
 * compare: no inflections). For the learner's sentences, and for Ignis's, since a word Ignis
 * just said is not recalled unprompted.
 */
export function targetsIn(text: string, targets: readonly PracticeTarget[]): string[] {
  const said = ` ${words(text).join(" ")} `;
  return targets
    .map((target) => target.expression)
    .filter((expression) => {
      const wanted = words(expression).join(" ");
      return wanted !== "" && said.includes(` ${wanted} `);
    });
}
