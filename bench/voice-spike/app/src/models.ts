// The two models, loaded and called the same way on the main thread and in the worker.
// Inputs are synthetic: Smart Turn gets the right shape (80 mel bins x 800 frames) but no mel
// feature extraction is built or timed.
import * as ort from "onnxruntime-node";

export type ModelName = "silero" | "smartTurn";

const options = { intraOpNumThreads: 1, interOpNumThreads: 1 };

export async function loadModels(dir: string) {
  let started = performance.now();
  const vad = await ort.InferenceSession.create(`${dir}/silero_vad.onnx`, options);
  const sileroLoadMs = performance.now() - started;
  started = performance.now();
  const turn = await ort.InferenceSession.create(`${dir}/smart-turn-v3.2-cpu.onnx`, options);
  const smartTurnLoadMs = performance.now() - started;

  // 32 ms at 16 kHz: 64 samples of context and 512 new samples.
  const audio = Float32Array.from({ length: 576 }, (_, i) => 0.3 * Math.sin(i / 5));
  const features = Float32Array.from({ length: 80 * 800 }, (_, i) => Math.sin(i / 11) * 0.5);
  const turnInput = turn.inputNames[0] as string;
  const turnOutput = turn.outputNames[0] as string;
  const sampleRate = new ort.Tensor("int64", BigInt64Array.from([16000n]), []);
  let state: ort.Tensor = new ort.Tensor("float32", new Float32Array(256), [2, 1, 128]);

  async function call(name: ModelName): Promise<number> {
    if (name === "silero") {
      const input = new ort.Tensor("float32", audio, [1, 576]);
      const out = await vad.run({ input, state, sr: sampleRate });
      state = out.stateN as ort.Tensor;
      return Number(out.output?.data[0]);
    }
    const out = await turn.run({ [turnInput]: new ort.Tensor("float32", features, [1, 80, 800]) });
    return Number(out[turnOutput]?.data[0]);
  }

  return {
    loadMs: { silero: sileroLoadMs, smartTurn: smartTurnLoadMs },
    call,
    release: async () => {
      await vad.release();
      await turn.release();
    },
  };
}
