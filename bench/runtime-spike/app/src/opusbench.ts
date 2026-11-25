// Decode cost per 20 ms packet and memory of 200 decoders, for one implementation.
import process from "node:process";
import { type Decoder, decoderFactory, encodeCorpus, type OpusImpl } from "./opus.ts";

const impl = process.argv[2] as OpusImpl;
try {
  const corpus = encodeCorpus(500);
  const factory = await decoderFactory(impl);
  const before = process.memoryUsage().rss;
  const decoders: Decoder[] = [];
  for (let i = 0; i < 200; i++) decoders.push(await factory());
  const run = (frames: number) => {
    let samples = 0;
    const t = performance.now();
    for (let i = 0; i < frames; i++) samples += decoders[i % 200]!.decode(corpus[i % 500]!);
    if (samples !== frames * 320) throw new Error(`decoded ${samples} samples`);
    return ((performance.now() - t) * 1000) / frames;
  };
  run(20000);
  const trials = Array.from({ length: 5 }, () => run(50000)).sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      impl,
      ok: true,
      usPerFrame: trials[2],
      trials,
      rss200DecodersMiB: (process.memoryUsage().rss - before) / 1048576,
    }),
  );
} catch (error) {
  console.log(JSON.stringify({ impl, ok: false, error: String(error).slice(0, 400) }));
}
process.exit(0);
