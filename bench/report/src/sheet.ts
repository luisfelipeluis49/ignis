// The grading sheet a teacher fills in (AGENTS.md 10.3: real mistakes found, none invented,
// explanations in the person's own language). Models are blind: the sheet names them A, B, ...,
// and the key is a separate file.
import type { ReportBody } from "@ignis/contracts";
import type { ReportRequest } from "../../../services/core/src/models/types.ts";

export interface Answer {
  /** What the person would see, after the rules of 7.7; null when there is no report. */
  body: ReportBody | null;
  /** Corrected sentences the model proposed, before the rules. */
  proposed: number;
  ms: number;
}

export interface Run {
  /** vendor:model */
  model: string;
  answers: Answer[];
  /** From the tokens the vendor reported; cached input counted at full price. */
  usd: number;
  unmetered: number;
}

export const letter = (index: number) => String.fromCharCode(65 + index);

function answered(label: string, answer: Answer): string[] {
  const { body } = answer;
  const head = [`### Model ${label}`, ""];
  if (!body) return [...head, "No report (the model gave no valid answer).", ""];
  const lines = body.mistakes.length ? [] : ["No mistakes reported.", ""];
  body.mistakes.forEach((mistake, i) => {
    lines.push(
      `${i + 1}. [${mistake.kind} / ${mistake.topic}] x${mistake.count}`,
      `   - said: ${mistake.said}`,
      `   - better: ${mistake.better}`,
      `   - why: ${mistake.why}`,
      "   - real mistake (y/n): ___   why is right and in their own language (y/n): ___",
    );
  });
  if (body.mistakes.length) lines.push("");
  // Every corrected sentence, not only each group's example.
  for (const row of body.my_sentences)
    lines.push(`- corrected: ${row.text} -> ${row.better}   invented (y/n): ___`);
  lines.push(
    `- went well: ${body.went_well.join(" | ")}`,
    `- focus next: ${body.focus_next}`,
    "- real mistakes missed (count, and which): ___",
    "",
  );
  return [...head, ...lines];
}

export function gradingSheet(input: {
  date: string;
  synthetic: boolean;
  requests: ReportRequest[];
  /** Already in the order of their letters. */
  runs: Run[];
}): string {
  const { date, synthetic, requests, runs } = input;
  const lines = [`# Report bake-off, grading sheet, ${date}`, ""];
  if (synthetic)
    lines.push(
      "**SYNTHETIC transcripts: nobody said these. This sheet chooses no model.**",
      "The choice needs 50 real, consented machine transcripts (AGENTS.md 10.3).",
      "",
    );
  requests.forEach((request, index) => {
    lines.push(
      `## ${request.session_id} (speaks ${request.learning_language}, own ${request.native_language})`,
      "",
      ...request.sentences.map((s, n) => `${n + 1}. (${s.language}) ${s.text}`),
      "",
    );
    runs.forEach((run, i) => {
      const answer = run.answers[index];
      if (answer) lines.push(...answered(letter(i), answer));
    });
  });
  return `${lines.join("\n")}\n`;
}

/** Open only after grading. */
export function answerKey(runs: Run[], estimateUsd: number) {
  return {
    estimate_usd: estimateUsd,
    models: runs.map((run, i) => {
      const ms = run.answers.map((a) => a.ms).sort((a, b) => a - b);
      return {
        label: letter(i),
        model: run.model,
        transcripts: run.answers.length,
        no_report: run.answers.filter((a) => !a.body).length,
        sentences_proposed: run.answers.reduce((n, a) => n + a.proposed, 0),
        sentences_kept: run.answers.reduce((n, a) => n + (a.body?.my_sentences.length ?? 0), 0),
        median_ms: Math.round(ms[Math.floor(ms.length / 2)] ?? 0),
        usd: run.usd,
        unmetered_calls: run.unmetered,
      };
    }),
  };
}
