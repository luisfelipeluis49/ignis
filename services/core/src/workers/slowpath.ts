// What a worker does with one entry of the queue (AGENTS.md 9.1, 7.4, 7.7). Every step is safe to
// run again: sentences and records are kept once, a segment moves a card once, and a session has
// one report.
import { buildPack } from "../intelligence/pack.ts";
import type { PragmaticEntry } from "../intelligence/pragmatics.ts";
import { lineSpans } from "../intelligence/spans.ts";
import type { ContextPack } from "../intelligence/types.ts";
import type { Log } from "../log.ts";
import { toLearningEvent } from "../memory/index.ts";
import { withoutQuotes } from "../memory/quotes.ts";
import type { ModelPort } from "../models/types.ts";
import { approvedCatalogue } from "../pragmatics.ts";
import type { Storage } from "../storage/index.ts";
import type { Job, Notify } from "./queue.ts";
import { generateReport } from "./report/index.ts";

export interface SlowPathOptions {
  storage: Storage;
  /** The report model: createModel(loadReportModelConfig(...)). */
  model: Pick<ModelPort, "report">;
  log: Log;
  /** For culture spans: the approved catalogue unless given. Drafts mark nothing. */
  pragmatics?: readonly PragmaticEntry[];
}

export function slowPath(options: SlowPathOptions) {
  const { storage, model, log, pragmatics = approvedCatalogue() } = options;
  // Per company, rebuilt when its approved terms change: compiling one is not free.
  const packs = new Map<string, { terms: string; pack: ContextPack }>();

  /** The company's terms and the language data, with nobody in it: for a line's spans. */
  async function spanPack(scope: Job["scope"]): Promise<ContextPack> {
    const approved = await storage.forCompany(scope).approvedTerms();
    const terms = approved.map((term) => ({
      surface: term.surface,
      normalized: term.surface.toLowerCase(),
      language: term.language,
      kind: term.kind,
      meaning: term.meaning,
      meaning_language: term.meaning_language,
      plain: term.plain ?? null,
    }));
    const key = JSON.stringify(terms);
    const known = packs.get(scope.company_id);
    if (known?.terms === key) return known.pack;
    const pack = buildPack({
      company_id: scope.company_id,
      session_id: "",
      participants: [],
      terms,
      languages: ["en", "pt-BR", "es-419"],
    });
    packs.set(scope.company_id, { terms: key, pack });
    return pack;
  }

  return async function handle(job: Job, notify: Notify): Promise<void> {
    const { scope, session_id } = job;
    const repository = storage.forUser(scope);
    // Deleted since it was queued: nothing is made of it, and no model sees it (D-073).
    if (await storage.forDataJobs(scope).erased(session_id)) return;
    if (job.type === "sentence") {
      await repository.saveSentence(session_id, job.sentence);
      // The shared transcript takes words from a person's own microphone only (D-069): not a room
      // seat and not a recognised voice.
      const { source, recognised, mode, meeting_id, segment_id, text, language } = job.sentence;
      if (source !== "mic" || recognised || mode === "practice" || !meeting_id) return;
      // Spans index the text as kept.
      const kept = text.normalize("NFC");
      const spans = lineSpans(kept, language, await spanPack(scope), pragmatics);
      const at = job.sentence.ended_at;
      const line = { meeting_id, segment_id, text: kept, language, at, spans };
      await storage.forPrivacy(scope).shareLine(session_id, line);
      return;
    }
    if (job.type === "other_spoke") {
      await storage.forPrivacy(scope).shareMarker(session_id, job.spoken);
      return;
    }
    if (job.type === "intervention") {
      await repository.saveIntervention(job.intervention);
      return;
    }

    // Nothing comes of a sentence taken back since it was queued (D-065).
    const sentences = job.type === "stopped" ? job.sentences.map((s) => s.segment_id) : [];
    const used = [...job.proposals.map((p) => p.segment_id), ...sentences];
    const gone = await repository.forgotten(used);
    const proposals = job.proposals.filter((p) => !gone.has(p.segment_id.toLowerCase()));
    const cards = await repository.applyLearning(session_id, proposals, new Map(job.heard));
    // To that user's own sockets, if any is open (D-019: otherwise they fetch).
    for (const card of cards)
      await notify({ ...scope, type: "learning_event.updated", payload: toLearningEvent(card) });
    // Practice has no report here (7.5 gives spoken feedback).
    if (job.type !== "stopped" || job.mode !== "meeting") return;
    // Nor a report of a session that had one: it would have been deleted with the others.
    const takenBack = async () => (await repository.forgotten(sentences)).size > 0;
    if (await takenBack()) return;

    // A second delivery must not ask the model again.
    let report_id = (await repository.reports()).find(
      (r) => r.session_id === session_id,
    )?.report_id;
    if (!report_id) {
      const settings = await storage.forCompany(scope).settings();
      // With 0 months of report retention no report is written (D-096).
      const enabled = settings.reports_enabled && settings.report_retention_months > 0;
      const body = await generateReport(
        {
          session_id,
          learning_language: job.learning_language,
          native_language: job.native_language,
          sentences: job.sentences,
          words_needed: job.words_needed,
        },
        { model, enabled, log },
      );
      // Asked again: consent may have been withdrawn while the model was writing.
      if (!body || (await takenBack())) return;
      const kept = job.quotes === true ? body : withoutQuotes(body);
      report_id = (await repository.saveReport(session_id, kept)).report_id ?? undefined;
    }
    if (!report_id) return;
    await notify({ ...scope, type: "report.ready", payload: { report_id, session_id } });
  };
}
