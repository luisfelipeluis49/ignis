// Silero VAD and Smart Turn through onnxruntime-node, off the main thread (D-006 condition 2:
// Smart Turn takes about 80 ms). Audio lives here only for the length of a call.
import { parentPort, workerData } from "node:worker_threads";
import * as ort from "onnxruntime-node";
import { MEL_FRAMES, MELS, turnFeatures } from "./features.ts";
import type { WorkerReply, WorkerRequest } from "./voice.ts";

const port = parentPort;
if (!port) throw new Error("not in a worker");
const { silero, smartTurn } = workerData as { silero: string; smartTurn: string };

const options = { intraOpNumThreads: 1, interOpNumThreads: 1 };
const vad = await ort.InferenceSession.create(silero, options);
const turn = await ort.InferenceSession.create(smartTurn, options);
const turnInput = turn.inputNames[0] as string;
const turnOutput = turn.outputNames[0] as string;
const sampleRate = new ort.Tensor("int64", BigInt64Array.from([16000n]), []);

async function run(request: WorkerRequest): Promise<WorkerReply> {
  const { id } = request;
  if (request.type === "vad") {
    const out = await vad.run({
      input: new ort.Tensor("float32", request.input, [1, request.input.length]),
      state: new ort.Tensor("float32", request.state, [2, 1, 128]),
      sr: sampleRate,
    });
    const state = Float32Array.from(out.stateN?.data as Float32Array);
    return { id, probability: Number(out.output?.data[0]), state };
  }
  const features = new ort.Tensor("float32", turnFeatures(request.audio), [1, MELS, MEL_FRAMES]);
  const out = await turn.run({ [turnInput]: features });
  // The model's output is already a probability.
  return { id, probability: Number(out[turnOutput]?.data[0]) };
}

port.on("message", (request: WorkerRequest) => {
  // The error is not passed on: it could quote its input.
  run(request).then(
    (reply) => port.postMessage(reply),
    () => port.postMessage({ id: request.id, failed: true } satisfies WorkerReply),
  );
});
port.postMessage({ ready: true });
