import { parentPort, workerData } from "node:worker_threads";
import { loadModels, type ModelName } from "./models.ts";

const port = parentPort;
if (!port) throw new Error("not in a worker");
const models = await loadModels(workerData.models);

port.on("message", async (message: ModelName | "close") => {
  if (message === "close") {
    await models.release();
    port.close();
    return;
  }
  const started = performance.now();
  const value = await models.call(message);
  port.postMessage({ runMs: performance.now() - started, value });
});
port.postMessage({ loadMs: models.loadMs });
