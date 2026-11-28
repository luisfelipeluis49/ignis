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

// Vendor retention policies (official docs checked 2026-11-28, D-107). None gives
// out-of-the-box zero retention on standard API keys, so --accept-retention must name each
// vendor explicitly even when running synthetic benchmark inputs.
export const RETENTION: Record<string, string> = {
  anthropic:
    "no training by default; commercial API retains inputs/outputs up to 30 days unless ZDR is arranged with sales",
  google:
    "Paid Services only (unpaid keys allow training/review and are forbidden); 55-day abuse-monitoring logs unless Vertex AI ZDR is used",
  openai:
    "store=false sent, no training by default; up to 30-day abuse-monitoring logs unless ZDR is approved",
};
