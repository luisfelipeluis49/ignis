// Generates src/generated/types.ts from the JSON Schema sources.
// `node scripts/generate.js` writes the file; `--check` fails if it is stale.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { compile } from "json-schema-to-typescript";

const schemaDir = new URL("../schema/", import.meta.url);
export const outputFile = new URL("../src/generated/types.ts", import.meta.url);

const banner = `// Generated from schema/*.schema.json by scripts/generate.js. Do not edit.
// Regenerate with: pnpm --filter @ignis/contracts run generate`;

// Points every $ref at the single merged document.
function localise(node) {
  if (Array.isArray(node)) return node.map(localise);
  if (node === null || typeof node !== "object") return node;
  return Object.fromEntries(
    Object.entries(node).map(([key, value]) => [
      key,
      key === "$ref" ? value.replace(/^.*#\/\$defs\//, "#/definitions/") : localise(value),
    ]),
  );
}

export async function generate() {
  const definitions = {};
  for (const file of readdirSync(schemaDir).sort()) {
    if (!file.endsWith(".schema.json")) continue;
    const schema = JSON.parse(readFileSync(new URL(file, schemaDir), "utf8"));
    for (const [name, def] of Object.entries(schema.$defs)) {
      if (name in definitions) throw new Error(`duplicate definition name: ${name}`);
      definitions[name] = { ...localise(def), title: name };
    }
  }
  const root = { type: "object", additionalProperties: false, definitions };
  return compile(root, "ContractsRoot", {
    bannerComment: banner,
    unreachableDefinitions: true,
    additionalProperties: false,
    cwd: fileURLToPath(schemaDir),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const next = await generate();
  if (process.argv.includes("--check")) {
    let current = "";
    try {
      current = readFileSync(outputFile, "utf8");
    } catch {
      // A missing file is stale.
    }
    if (current !== next) {
      console.error("src/generated/types.ts is stale. Run the generate script.");
      process.exit(1);
    }
  } else {
    mkdirSync(new URL(".", outputFile), { recursive: true });
    writeFileSync(outputFile, next);
  }
}
