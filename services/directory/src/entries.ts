// The operator's list (D-095): a JSON array of {domain, region, api_url}. Anything wrong in it
// stops the start. Errors name the entry's position and a fixed code, never a value of the file.
import type { DirectoryEntry } from "@ignis/contracts";
import { normalizeDomain, PUBLIC_DOMAINS } from "./domain.ts";

export type Directory = ReadonlyMap<string, DirectoryEntry>;

export type EntriesErrorCode =
  | "not_json"
  | "not_an_array"
  | "bad_entry"
  | "bad_domain"
  | "public_domain"
  | "duplicate_domain"
  | "bad_region"
  | "bad_api_url";

export class EntriesError extends Error {
  override name = "EntriesError";
  readonly code: EntriesErrorCode;
  /** Position in the array, from 0. */
  readonly index: number | undefined;

  constructor(code: EntriesErrorCode, index?: number) {
    super(index === undefined ? code : `${code} at entry ${index}`);
    this.code = code;
    this.index = index;
  }
}

const KEYS = "api_url,domain,region";
const REGION = /^[a-z]{2}(-[a-z]+)+-[0-9]$/;
// A bare https host: no user, port (clients refuse one), path, query or fragment (as
// infra/terraform/variables.tf).
const API_URL = /^https:\/\/[A-Za-z0-9.-]+$/;

export function parseEntries(text: string): Directory {
  let list: unknown;
  try {
    list = JSON.parse(text);
  } catch {
    throw new EntriesError("not_json");
  }
  if (!Array.isArray(list)) throw new EntriesError("not_an_array");

  const directory = new Map<string, DirectoryEntry>();
  for (const [index, item] of list.entries()) {
    const fail = (code: EntriesErrorCode) => new EntriesError(code, index);
    if (typeof item !== "object" || item === null) throw fail("bad_entry");
    // No other field: nothing else belongs in a public list.
    if (Object.keys(item).sort().join() !== KEYS) throw fail("bad_entry");
    const { domain, region, api_url } = item as Record<string, unknown>;
    const name = typeof domain === "string" ? normalizeDomain(domain) : null;
    if (!name) throw fail("bad_domain");
    if (PUBLIC_DOMAINS.has(name)) throw fail("public_domain");
    if (directory.has(name)) throw fail("duplicate_domain");
    if (typeof region !== "string" || !REGION.test(region)) throw fail("bad_region");
    if (typeof api_url !== "string" || !API_URL.test(api_url) || !URL.canParse(api_url))
      throw fail("bad_api_url");
    directory.set(name, { region, api_url });
  }
  return directory;
}
