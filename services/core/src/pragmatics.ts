// Reads the reviewed catalogue file of the repository (D-076). Outside intelligence/, which does
// no I/O. A file that does not check stops the process at start rather than showing half of it.
import { readFileSync } from "node:fs";
import { approvedEntries, type PragmaticEntry, parseCatalogue } from "./intelligence/pragmatics.ts";

const FILES = [
  new URL("./intelligence/data/pragmatics/en-US__pt-BR.yaml", import.meta.url),
  new URL("./intelligence/data/pragmatics/en-US__es-419.yaml", import.meta.url),
];

/** Every entry, drafts too: for checks and the benchmark. Never for anything a person sees. */
export const readCatalogue = (): PragmaticEntry[] =>
  parseCatalogue(FILES.flatMap((file) => Bun.YAML.parse(readFileSync(file, "utf8")) as unknown[]));

let approved: readonly PragmaticEntry[] | undefined;

/** What the product uses. */
export function approvedCatalogue(): readonly PragmaticEntry[] {
  approved ??= approvedEntries(readCatalogue());
  return approved;
}
