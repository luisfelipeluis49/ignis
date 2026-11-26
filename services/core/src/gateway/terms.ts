// The company glossary (F13, D-037, D-043): admins only, here and again in the database. Terms an
// admin types or uploads are approved at once. Nothing here is logged: terms are the company's text.
import {
  TERM_STATUSES,
  type TermCreateRequest,
  type TermStatus,
  type TermsImportResult,
  validateTermCreateRequest,
} from "@ignis/contracts";
import { isUuid } from "../ids.ts";
import { parseCsv } from "../integrations/csv.ts";
import { type Storage, StorageError, type TermSource } from "../storage/index.ts";
import type { Caller } from "./auth.ts";
import { adminOnly, type Reply } from "./company.ts";

export const MAX_CSV_BYTES = 256 * 1024;
export const MAX_CSV_ROWS = 1000;
const MAX_SURFACE = 100;
const MAX_TEXT = 500;
const COLUMNS = ["surface", "language", "kind", "meaning", "meaning_language", "plain"];

/** The term as it is stored, or null when it is not acceptable. */
function acceptable(body: unknown): TermCreateRequest | null {
  if (!validateTermCreateRequest(body)) return null;
  const { surface, meaning, plain, ...rest } = body as TermCreateRequest;
  const term = { ...rest, surface: surface.trim(), meaning: meaning.trim() };
  const extra = plain?.trim();
  if (!term.surface || term.surface.length > MAX_SURFACE) return null;
  if (!term.meaning || term.meaning.length > MAX_TEXT || (extra?.length ?? 0) > MAX_TEXT)
    return null;
  return extra ? { ...term, plain: extra } : term;
}

/** The fields of a CSV row as a term; the last column, plain, may be empty or left out. */
function rowTerm(fields: string[]): TermCreateRequest | null {
  const named = COLUMNS.map((name, i) => [name, fields[i]?.trim() ?? ""] as const);
  return acceptable(Object.fromEntries(named.filter(([name, value]) => name !== "plain" || value)));
}

export function termRoutes(storage: Storage) {
  const of = ({ identity }: Caller) => storage.forCompany(identity);
  const add = (caller: Caller, term: TermCreateRequest, source: TermSource) =>
    of(caller).addTerm({ ...term, source });

  const decide = (caller: Caller, id: string, status: "approved" | "rejected") =>
    adminOnly(caller, async () => {
      // Another company's term does not exist here.
      const term = isUuid(id) ? await of(caller).setTermStatus(id, status) : null;
      return term ? { body: term } : { status: 404 };
    });

  return {
    list: (caller: Caller, query: URLSearchParams) =>
      adminOnly(caller, async () => {
        const status = query.get("status");
        if (status !== null && !TERM_STATUSES.includes(status as TermStatus))
          return { status: 400 };
        const filter = status === null ? {} : { status: status as TermStatus };
        return { body: await of(caller).terms({ ...filter, cursor: query.get("cursor") }) };
      }),

    create: (caller: Caller, body: unknown) =>
      adminOnly(caller, async () => {
        const term = acceptable(body);
        return term ? { body: await add(caller, term, "admin"), status: 201 } : { status: 422 };
      }),

    approve: (caller: Caller, id: string) => decide(caller, id, "approved"),
    reject: (caller: Caller, id: string) => decide(caller, id, "rejected"),

    /** `bytes` is the CSV as sent. Rows are kept one by one: sending it again skips them. */
    import: (caller: Caller, bytes: unknown): Promise<Reply> =>
      adminOnly(caller, async () => {
        let text: string;
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(bytes as Uint8Array);
        } catch {
          return { status: 400, code: "not_utf8", message: "the file must be UTF-8" };
        }
        const rows = parseCsv(text);
        const header = rows[0]?.fields?.map((name) => name.trim().toLowerCase()).join(",");
        if (header === COLUMNS.join(",") || header === COLUMNS.slice(0, 5).join(",")) rows.shift();
        if (rows.length > MAX_CSV_ROWS) {
          const message = `at most ${MAX_CSV_ROWS} rows in one file`;
          return { status: 422, code: "too_many_rows", message };
        }
        const result: TermsImportResult = { imported: 0, skipped: [] };
        try {
          for (const { line, fields } of rows) {
            const skip = (reason: string) => result.skipped.push({ line, reason });
            if (!fields) skip("bad_quoting");
            else if (fields.length < 5 || fields.length > 6) skip("columns");
            else {
              const term = rowTerm(fields);
              if (!term) skip("invalid");
              else {
                try {
                  await add(caller, term, "csv");
                  result.imported += 1;
                } catch (error) {
                  if (!(error instanceof StorageError) || error.code !== "term_exists") throw error;
                  skip("exists");
                }
              }
            }
          }
        } finally {
          // One entry for the file, whatever was kept of it.
          const { imported, skipped } = result;
          await of(caller).recordTermImport({ source: "csv", imported, skipped: skipped.length });
        }
        return { body: result };
      }),
  };
}
