// One person's report after a session (AGENTS.md 6.4 F9, 7.7). Everything comes in the request:
// no storage is read or written here. Logs carry ids, counts and timings, never text.
import type { ReportBody } from "@ignis/contracts";
import { errorCode, type Log } from "../../log.ts";
import type { ModelPort, ReportRequest } from "../../models/types.ts";
import { applyReportRules, longEnough } from "./rules.ts";

export type { ReportOwnSentence, ReportRequest, ReportWord } from "../../models/types.ts";
export { applyReportRules, MIN_SENTENCES, MIN_WORD_CONFIDENCE } from "./rules.ts";

export interface ReportOptions {
  /** The report model: createModel(loadReportModelConfig(...)). */
  model: Pick<ModelPort, "report">;
  /** False when the company turned reports off. */
  enabled: boolean;
  log?: Log;
}

/** Null means that there is no report. Never rejects. */
export async function generateReport(
  request: ReportRequest,
  { model, enabled, log = () => {} }: ReportOptions,
): Promise<ReportBody | null> {
  const { session_id } = request;
  const started = performance.now();
  const done = (code: string, body: ReportBody | null = null) => {
    const ms = Math.round(performance.now() - started);
    // Corrected sentences when there is a report, sentences received when there is none.
    const count = body ? body.my_sentences.length : request.sentences.length;
    log("report", { session_id, code, count, ms });
    return body;
  };
  if (!enabled) return done("disabled");
  if (!longEnough(request)) return done("too_short");
  try {
    const body = applyReportRules(request, await model.report(request));
    return done(body ? "ok" : "no_answer", body);
  } catch (error) {
    return done(errorCode(error));
  }
}
