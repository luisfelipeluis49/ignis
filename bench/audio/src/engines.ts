// The one place that touches the backend: the real recognisers, by engine name. Loaded when a
// live run asks for it, so the harness and its tests do not depend on it. The path is held in a
// variable so that type-checking does not depend on the file either.
import type { AsrAdapter } from "../../../services/core/src/asr/types.ts";
import { VENDORS } from "./corpus.ts";
import { BenchError } from "./errors.ts";

// The same for every engine, so that none is measured with a more patient timeout than another.
export const TIMEOUTS = { finalizeIdleMs: 500, abandonMs: 2000 };

/** ElevenLabs benchmarks Scribe v3 Live (the model that documents mid-sentence code-switching, D-106). */
export const ELEVENLABS_ENTRIES = ["elevenlabs:scribe_v3_live"];

/** What a live run can compare. */
export const ENGINES: string[] = VENDORS.flatMap((v) =>
  v === "elevenlabs" ? ELEVENLABS_ENTRIES : [v],
);

/** Active benchmark suite for `--engine all` (Soniox deferred per D-115: US$100 minimum balance). */
export const ACTIVE_ENGINES: string[] = ENGINES.filter((e) => e !== "soniox");

export const vendorOf = (engine: string) => engine.split(":")[0] as string;

type CoreAsr = typeof import("../../../services/core/src/asr/index.ts");

export async function liveAdapter(
  engine: string,
  env: Record<string, string | undefined>,
): Promise<AsrAdapter> {
  // The adapters use Bun's WebSocket with headers.
  if (!process.versions.bun) throw new BenchError("live engines need Bun");
  const path = new URL("../../../services/core/src/asr/index.ts", import.meta.url).href;
  let core: CoreAsr;
  try {
    core = (await import(path)) as CoreAsr;
  } catch {
    throw new BenchError("services/core/src/asr/index.ts cannot be loaded: no live engines");
  }
  const [vendor, model] = [vendorOf(engine), engine.split(":")[1]];
  if (!core.ASR_ENGINES.some((known) => known === vendor))
    throw new BenchError(`the backend has no engine named ${engine}`);
  // The adapters' own log (fixed codes only). No diarisation: speakers come from the labels.
  // The entry names the model: a setting in the environment does not change it.
  const settings = model ? { ...env, IGNIS_ELEVENLABS_MODEL: model } : env;
  return core.createAsrAdapter(vendor, settings, { diarize: false, ...TIMEOUTS });
}
