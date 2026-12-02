// Pure builders for cmp_dev reports, weekly meeting windows, and learning timelines.
import type { LearningState, ReportBody } from "@ignis/contracts";
import { words } from "../intelligence/text.ts";
import {
  type DemoExpression,
  type DemoMember,
  expressionsFor,
  MISTAKE_TEMPLATES,
} from "./demo-fixtures.ts";

export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;
export const MIN_MS = 60_000;

export const expressionKey = (expression: string): string => words(expression).join(" ");

/** Build a contract-valid ReportBody for a member's meeting session. */
export function buildDemoReportBody(
  member: DemoMember,
  weekOffset: number,
  slot: number,
  segmentId: string,
  memberIdx = 0,
): ReportBody {
  const pool = expressionsFor(member.learning_language);
  const cohortPool = memberIdx % 2 === 0 ? [0, 1, 2] : [3, 4];
  const primaryIdx = cohortPool[(weekOffset + slot) % cohortPool.length] as number;
  const secondaryIdx = cohortPool[(weekOffset + slot + 1) % cohortPool.length] as number;
  const primaryMistake = MISTAKE_TEMPLATES[primaryIdx] as (typeof MISTAKE_TEMPLATES)[number];
  const secondaryMistake = MISTAKE_TEMPLATES[secondaryIdx] as (typeof MISTAKE_TEMPLATES)[number];
  const exprBase = (memberIdx % 2) * 4;
  const wordA = pool[exprBase + (slot % 4)] as DemoExpression;
  const wordB = pool[exprBase + ((slot + 1) % 4)] as DemoExpression;

  return {
    my_sentences: [
      {
        segment_id: segmentId,
        text: primaryMistake.said,
        better: primaryMistake.better,
        topic: primaryMistake.topic,
      },
    ],
    mistakes: [
      { ...primaryMistake, count: 1 },
      { ...secondaryMistake, count: 1 },
    ],
    words_needed: [
      { expression: wordA.expression, meaning: wordA.meaning, times: 2 },
      { expression: wordB.expression, meaning: wordB.meaning, times: 1 },
    ],
    went_well: [
      `Clear pacing during ${member.team} status updates.`,
      "Checked assumptions promptly instead of rushing past blockers.",
    ],
    focus_next: `Reuse "${wordA.expression}" naturally in your next ${member.team} sync.`,
  };
}

/** Returns UTC Monday 00:00:00 in epoch milliseconds for the week containing `atMs`. */
export function utcMondayMs(atMs: number): number {
  const day = Math.floor(atMs / DAY_MS);
  return (day - ((day + 3) % 7)) * DAY_MS;
}

export interface MeetingWindow {
  key: string;
  weekOffset: number;
  slot: number;
  startedAt: Date;
  endedAt: Date;
  languagePair: string;
}

/** Builds four historical weeks plus current-week meeting windows relative to `now`. */
export function buildMeetingWindows(now: Date): MeetingWindow[] {
  const anchorMonday = utcMondayMs(now.getTime() - DAY_MS);
  const currentMonday = utcMondayMs(now.getTime());
  const windows: MeetingWindow[] = [];

  for (let weekOffset = 4; weekOffset >= 1; weekOffset--) {
    const monday = anchorMonday - weekOffset * 7 * DAY_MS;
    const slots = weekOffset <= 2 ? 4 : 3;
    for (let slot = 0; slot < slots; slot++) {
      const startMs = monday + (slot + 1) * DAY_MS + 14 * HOUR_MS;
      windows.push({
        key: `w${weekOffset}_s${slot}`,
        weekOffset,
        slot,
        startedAt: new Date(startMs),
        endedAt: new Date(startMs + 45 * MIN_MS),
        languagePair: slot % 2 === 0 ? "es-419/en" : "pt-BR/en",
      });
    }
  }

  // Keep current-week meetings strictly inside [currentMonday, now - 1m) even early on Monday UTC.
  const elapsed = now.getTime() - currentMonday;
  const currentStarts =
    elapsed >= 52 * HOUR_MS
      ? [now.getTime() - 48 * HOUR_MS, now.getTime() - 24 * HOUR_MS, now.getTime() - 4 * HOUR_MS]
      : [
          currentMonday + Math.floor(Math.max(elapsed - 10 * MIN_MS, 3 * MIN_MS) * 0.2),
          currentMonday + Math.floor(Math.max(elapsed - 10 * MIN_MS, 3 * MIN_MS) * 0.5),
          currentMonday + Math.floor(Math.max(elapsed - 10 * MIN_MS, 3 * MIN_MS) * 0.8),
        ];

  for (let slot = 0; slot < currentStarts.length; slot++) {
    const startMs = currentStarts[slot] as number;
    const duration = Math.min(
      40 * MIN_MS,
      Math.max(MIN_MS, Math.floor((now.getTime() - startMs) * 0.4)),
    );
    windows.push({
      key: `w0_s${slot}`,
      weekOffset: 0,
      slot,
      startedAt: new Date(startMs),
      endedAt: new Date(Math.min(startMs + duration, now.getTime() - 30_000)),
      languagePair: slot % 2 === 0 ? "es-419/en" : "pt-BR/en",
    });
  }

  return windows;
}

export interface SeedStateHistory {
  expression: DemoExpression;
  state: LearningState;
  history: { learning_state: LearningState; at: string }[];
}

/** Builds cohort-partitioned learning progression histories that satisfy D-086 bounds. */
export function buildLearningCards(
  member: DemoMember,
  now: Date,
  memberIdx: number,
): SeedStateHistory[] {
  const pool = expressionsFor(member.learning_language);
  const anchorMonday = utcMondayMs(now.getTime() - DAY_MS);
  const currentMonday = utcMondayMs(now.getTime());
  const elapsed = Math.max(now.getTime() - currentMonday, 10 * MIN_MS);
  const curAt = (fraction: number) =>
    new Date(
      Math.min(currentMonday + Math.floor(elapsed * fraction), now.getTime() - 20_000),
    ).toISOString();

  const cards: SeedStateHistory[] = [];
  const weekStepOffsets = [6 * HOUR_MS, 28 * HOUR_MS, 52 * HOUR_MS, 76 * HOUR_MS];
  const allStates: readonly LearningState[] = [
    "DISCOVERED",
    "ASSISTED",
    "REINFORCED",
    "USED_INDEPENDENTLY",
  ];

  // D-086 requires BETWEEN 3 AND (seats - 2) users per state in each ended week. Cohort 0..8
  // (9 users across W4..W1 where seats are 14..18) advances historical ended-week cards; cohort
  // 9..17 advances in the current week so every seat still holds active cards.
  if (memberIdx < 9) {
    for (let w = 4; w >= 1; w--) {
      if (w > member.joined_weeks_ago) continue;
      const monday = anchorMonday - w * 7 * DAY_MS;
      const expr = pool[4 - w] as DemoExpression;
      cards.push({
        expression: expr,
        state: "USED_INDEPENDENTLY",
        history: allStates.map((learning_state, i) => ({
          learning_state,
          at: new Date(monday + (weekStepOffsets[i] as number)).toISOString(),
        })),
      });
    }

    const w1Monday = anchorMonday - 7 * DAY_MS;
    cards.push(
      {
        expression: pool[4] as DemoExpression,
        state: "USED_INDEPENDENTLY",
        history: [
          { learning_state: "DISCOVERED", at: new Date(w1Monday + 10 * HOUR_MS).toISOString() },
          { learning_state: "ASSISTED", at: new Date(w1Monday + 34 * HOUR_MS).toISOString() },
          { learning_state: "REINFORCED", at: new Date(w1Monday + 58 * HOUR_MS).toISOString() },
          { learning_state: "USED_INDEPENDENTLY", at: curAt(0.3) },
        ],
      },
      {
        expression: pool[5] as DemoExpression,
        state: "REINFORCED",
        history: [
          { learning_state: "DISCOVERED", at: new Date(w1Monday + 12 * HOUR_MS).toISOString() },
          { learning_state: "ASSISTED", at: new Date(w1Monday + 36 * HOUR_MS).toISOString() },
          { learning_state: "REINFORCED", at: curAt(0.55) },
        ],
      },
      {
        expression: pool[6] as DemoExpression,
        state: "ASSISTED",
        history: [
          { learning_state: "DISCOVERED", at: new Date(w1Monday + 14 * HOUR_MS).toISOString() },
          { learning_state: "ASSISTED", at: curAt(0.75) },
        ],
      },
      {
        expression: pool[7] as DemoExpression,
        state: "DISCOVERED",
        history: [{ learning_state: "DISCOVERED", at: curAt(0.9) }],
      },
    );
    return cards;
  }

  cards.push(
    {
      expression: pool[4] as DemoExpression,
      state: "USED_INDEPENDENTLY",
      history: [
        { learning_state: "DISCOVERED", at: curAt(0.1) },
        { learning_state: "ASSISTED", at: curAt(0.25) },
        { learning_state: "REINFORCED", at: curAt(0.4) },
        { learning_state: "USED_INDEPENDENTLY", at: curAt(0.55) },
      ],
    },
    {
      expression: pool[5] as DemoExpression,
      state: "REINFORCED",
      history: [
        { learning_state: "DISCOVERED", at: curAt(0.2) },
        { learning_state: "ASSISTED", at: curAt(0.45) },
        { learning_state: "REINFORCED", at: curAt(0.7) },
      ],
    },
    {
      expression: pool[6] as DemoExpression,
      state: "ASSISTED",
      history: [
        { learning_state: "DISCOVERED", at: curAt(0.35) },
        { learning_state: "ASSISTED", at: curAt(0.8) },
      ],
    },
    {
      expression: pool[7] as DemoExpression,
      state: "DISCOVERED",
      history: [{ learning_state: "DISCOVERED", at: curAt(0.92) }],
    },
  );
  return cards;
}
