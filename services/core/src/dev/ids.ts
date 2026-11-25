// Development only: readable names such as `--as usr_ana` stand for fixed UUIDs (D-011). Used by
// the dev token and the say scripts; the backend itself accepts UUIDs and nothing else.
import { createHash } from "node:crypto";
import { isUuid } from "../ids.ts";

const FIXED: Record<string, string> = {
  usr_ana: "00000000-0000-7000-8000-0000000000a1",
  usr_ben: "00000000-0000-7000-8000-0000000000b2",
  usr_e2e: "00000000-0000-7000-8000-0000000000e2",
  cmp_dev: "00000000-0000-7000-8000-00000000c001",
};

/** A UUID is kept; a known name has its fixed UUID; another name always gives the same one. */
export function devId(name: string): string {
  if (isUuid(name)) return name.toLowerCase();
  const fixed = FIXED[name];
  if (fixed) return fixed;
  const hex = createHash("sha256").update(name).digest("hex");
  const parts = [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ];
  return parts.join("-");
}
