// Downloads the voice models of models.json into services/core/models/ (or the directory given)
// and checks each sha256. The files are never committed.
//   corepack pnpm --filter @ignis/core models [directory]
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DEFAULT_MODELS_DIR, MODEL_FILES, sha256 } from "./voice.ts";

const dir = resolve(process.argv[2] ?? DEFAULT_MODELS_DIR);
mkdirSync(dir, { recursive: true });

for (const model of MODEL_FILES) {
  const path = join(dir, model.file);
  if (existsSync(path) && sha256(readFileSync(path)) === model.sha256) {
    console.log(`${model.file}: already here, sha256 ok`);
    continue;
  }
  rmSync(path, { force: true });
  const response = await fetch(model.url);
  if (!response.ok) throw new Error(`${model.file}: download answered ${response.status}`);
  const data = new Uint8Array(await response.arrayBuffer());
  if (sha256(data) !== model.sha256) throw new Error(`${model.file}: sha256 does not match`);
  writeFileSync(path, data);
  console.log(`${model.file}: downloaded, sha256 ok`);
}
