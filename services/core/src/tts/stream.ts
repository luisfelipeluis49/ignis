// What the engines share: PCM in, Opus packets out, abort, and one log line per outcome. Logged:
// the engine, the number of characters, the number of packets and the time. Never the text, the
// voice, the key or what a vendor said.
import { createLog, type Log } from "../log.ts";
import { OpusFramer } from "./opus.ts";
import { TtsError } from "./types.ts";

export async function* speakPcm(
  engine: string,
  text: string,
  signal: AbortSignal,
  pcm: () => AsyncIterable<Uint8Array>,
  log: Log = createLog(),
): AsyncGenerator<Uint8Array> {
  signal.throwIfAborted();
  const started = performance.now();
  const fields = () => ({
    code: engine,
    chars: text.length,
    ms: Math.round(performance.now() - started),
  });
  const framer = await OpusFramer.create();
  let count = 0;
  // Stays "aborted" when the listener stops early.
  let outcome: "done" | "failed" | "aborted" = "aborted";
  let status: number | undefined;
  function* out(frames: Iterable<Uint8Array>) {
    for (const frame of frames) {
      signal.throwIfAborted();
      if (count++ === 0) log("tts.first_audio", fields());
      yield frame;
    }
  }
  try {
    for await (const chunk of pcm()) yield* out(framer.push(chunk));
    yield* out(framer.flush());
    signal.throwIfAborted();
    if (count === 0) throw new TtsError("bad_audio");
    outcome = "done";
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    outcome = "failed";
    const failure = error instanceof TtsError ? error : new TtsError("unreachable");
    status = failure.status;
    throw failure;
  } finally {
    framer.close();
    log(`tts.${outcome}`, { ...fields(), count, ...(status === undefined ? {} : { status }) });
  }
}
