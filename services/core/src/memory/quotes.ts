// A report without a word of what the person said (D-085, D-088). Pure.
import type { ReportBody } from "@ignis/contracts";

/**
 * What the person said, and what a model wrote about it, which may quote it (`why`, what went
 * well, what to focus on): all go. The kinds and topics of the mistakes, their counts and the
 * words needed stay.
 */
export function withoutQuotes(body: ReportBody): ReportBody {
  return {
    my_sentences: [],
    mistakes: body.mistakes.map((m) => ({ ...m, said: "", better: "", why: "" })),
    words_needed: body.words_needed,
    went_well: [],
    focus_next: "",
  };
}
