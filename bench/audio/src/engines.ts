// The one place that touches the backend: the real recognisers, by engine name. Loaded when a
// live run asks for it, so the harness and its tests do not depend on it. The path is held in a
// variable so that type-checking does not depend on the file either.
import type { AsrAdapter } from "../../../services/core/src/asr/types.ts";
import { BenchError } from "./errors.ts";

interface CoreAsr {
  ASR_ENGINES: readonly string[];
  createAsrAdapter(engine: string, env: Record<string, string | undefined>): AsrAdapter;
}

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
  if (!core.ASR_ENGINES.includes(engine))
    throw new BenchError(`the backend has no engine named ${engine}`);
  return core.createAsrAdapter(engine, env);
}
