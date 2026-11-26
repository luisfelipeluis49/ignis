// Glossary terms from Slack (F13, D-031, D-043): read the admin-chosen channels, ask the model for
// terms, keep the terms as proposals. Enterprise only (AGENTS.md 5.1). Messages live in memory for
// the length of this call: they are never stored or logged, and no author or channel name leaves.
import { TERM_KINDS } from "@ignis/contracts";
import { words } from "../intelligence/text.ts";
import { errorCode, type Log } from "../log.ts";
import type { ExtractedTerm, ModelPort } from "../models/types.ts";
import { type CompanyRepository, StorageError } from "../storage/index.ts";
import type { IntegrationPort } from "./port.ts";

/** Per call of the model. */
const BATCH_CHARS = 12_000;
/** Per run: what bounds the cost, and the review an admin faces. */
const MAX_BATCHES = 8;
const MAX_TERMS = 100;
const MAX_MESSAGE_CHARS = 2000;
const MAX_SURFACE = 60;
const MAX_SURFACE_WORDS = 5;
const MAX_MEANING = 200;
/** A definition that repeats this many words in a row of a message is a copy of it. */
const COPIED_WORDS = 8;

/** Without Slack's markup, mentions of people, links and addresses. */
export function cleanMessage(text: string): string {
  return text
    .replace(/<[^<>]*>/g, " ")
    .replace(/\S+@\S+/g, " ")
    .replace(/\bhttps?:\/\/\S+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_MESSAGE_CHARS);
}

function batches(messages: string[]): string[][] {
  const all: string[][] = [];
  let size = BATCH_CHARS;
  for (const message of messages) {
    if (size + message.length > BATCH_CHARS) {
      all.push([]);
      size = 0;
    }
    all.at(-1)?.push(message);
    size += message.length;
  }
  return all.slice(0, MAX_BATCHES);
}

/** ` word word `, so that a search matches whole words only. */
const spaced = (text: string) => ` ${words(text).join(" ")} `;

function copies(text: string, said: string[]): boolean {
  const all = words(text);
  for (let i = 0; i + COPIED_WORDS <= all.length; i++) {
    const run = ` ${all.slice(i, i + COPIED_WORDS).join(" ")} `;
    if (said.some((message) => message.includes(run))) return true;
  }
  return false;
}

/** What may be kept of a model's term: it must be in the messages, short, and not a copy. */
function keptTerm(term: ExtractedTerm, said: string[]): ExtractedTerm | null {
  const surface = term.surface.trim();
  const meaning = term.meaning.trim();
  const plain = term.plain?.trim() || null;
  const found = words(surface);
  if (!TERM_KINDS.includes(term.kind) || surface.length < 2 || surface.length > MAX_SURFACE)
    return null;
  if (!found.length || found.length > MAX_SURFACE_WORDS || /[@<>]|:\/\//.test(surface)) return null;
  if (!said.some((message) => message.includes(` ${found.join(" ")} `))) return null;
  if (!meaning || meaning.length > MAX_MEANING || (plain?.length ?? 0) > MAX_MEANING) return null;
  if (copies(meaning, said) || (plain && copies(plain, said))) return null;
  return { ...term, surface, meaning, plain };
}

export interface SlackTermsDeps {
  /** In the scope of an admin: anyone else is refused by storage ("forbidden"). */
  repo: CompanyRepository;
  port: IntegrationPort;
  model: Pick<ModelPort, "extractTerms">;
  log: Log;
}

export type SlackTermsResult =
  | { proposed: number; known: number }
  | "not_enterprise"
  | "not_connected";

export async function proposeSlackTerms(deps: SlackTermsDeps): Promise<SlackTermsResult> {
  const { repo, port, model, log } = deps;
  /** So that a run that does nothing can be told from one that found nothing. */
  const skipped = <T extends "not_enterprise" | "not_connected">(code: T): T => {
    log("slack_terms_skipped", { code });
    return code;
  };
  const connection = (await repo.companyIntegrations()).find(
    (entry) => entry.provider === "slack" && entry.status === "connected",
  );
  if ((await repo.company()).plan !== "enterprise") return skipped("not_enterprise");
  const external = connection?.external_id;
  if (!external) return skipped("not_connected");

  const channels = await port.slackChannels(external);
  // Set by an operator after the connection is made: none yet when it has just been made.
  if (!channels.length) log("slack_terms_skipped", { code: "no_channels" });
  const messages: string[] = [];
  for (const channel of channels) {
    try {
      const found = await port.slackMessages(external, channel);
      messages.push(...found.map(cleanMessage).filter(Boolean));
    } catch (error) {
      // One channel that cannot be read does not stop the others.
      log("slack_channel_failed", { code: errorCode(error) });
    }
  }

  let proposed = 0;
  let known = 0;
  for (const batch of batches(messages)) {
    if (proposed >= MAX_TERMS) break;
    const terms = await model.extractTerms({ messages: batch });
    const said = batch.map(spaced);
    for (const candidate of terms ?? []) {
      const term = keptTerm(candidate, said);
      if (!term || proposed >= MAX_TERMS) continue;
      const { plain, ...rest } = term;
      try {
        await repo.addTerm({ ...rest, ...(plain ? { plain } : {}), source: "slack" });
        proposed += 1;
      } catch (error) {
        // Already there, whatever its status: a rejected term is not proposed again.
        if (!(error instanceof StorageError) || error.code !== "term_exists") throw error;
        known += 1;
      }
    }
  }
  // One entry for the run, when it proposed something.
  if (proposed)
    await repo.recordTermImport({ source: "slack", imported: proposed, skipped: known });
  log("slack_terms", { count: proposed });
  return { proposed, known };
}
