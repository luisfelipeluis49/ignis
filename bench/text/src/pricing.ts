// Reference prices in US$ per million tokens, from AGENTS.md 10.3 (checked there on 2026-11-24).
// They are used for the spend estimate and the cost column, not to choose a model. A model with
// no price here cannot be run live without --price.
export interface Price {
  input: number;
  output: number;
  mark: "[S]" | "[V]" | "given";
}

const CLAUDE: Record<string, Price> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, mark: "[V]" },
  "claude-sonnet-5-5": { input: 2, output: 10, mark: "[V]" },
  "claude-opus-5-5": { input: 4, output: 20, mark: "[V]" },
};

export function priceOf(
  vendor: string,
  model: string,
  given: ReadonlyMap<string, Price> = new Map(),
  now = new Date(),
): Price | null {
  const own = given.get(`${vendor}:${model}`);
  if (own) return own;
  if (vendor === "anthropic") return CLAUDE[model.replace(/-\d{8}$/, "")] ?? null;
  // Gemini Flash, the high end of a range its sources disagree on; about double from 2027. No
  // price is listed for Flash-Lite, and none at all for OpenAI.
  if (vendor === "google" && /^gemini-[\d.]+-flash(?!-lite)/.test(model)) {
    const factor = now.getUTCFullYear() >= 2027 ? 2 : 1;
    return { input: 0.75 * factor, output: 3.75 * factor, mark: "[S]" };
  }
  return null;
}

// What the adapters in services/core/src/models ask for. None of it was verified live, and no
// vendor is known to retain nothing, so each must be accepted before anything is sent.
export const RETENTION: Record<string, string> = {
  anthropic: "no request flag; retention is set by the account's terms (not verified)",
  google: "store=false turns off request logging, not abuse monitoring (not verified)",
  openai: "store=false is sent; abuse-monitoring retention may still apply (not verified)",
};
