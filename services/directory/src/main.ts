// The region directory (D-095). Environment: see config.ts. The list is read once, at start.
import { readFileSync } from "node:fs";
import { readConfig } from "./config.ts";
import { parseEntries } from "./entries.ts";
import { log, serve } from "./server.ts";

try {
  const { file, ...config } = readConfig(process.env);
  const directory = parseEntries(readFileSync(file, "utf8"));
  const server = serve({ ...config, directory });
  log("listening", { port: server.port, count: directory.size });
  // Bun is PID 1 in the container: without a handler a SIGTERM does nothing.
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    process.on(signal, () => void server.stop().then(() => process.exit(0)));
} catch (error) {
  // A code and a position only: a message of the file system or of the parser could quote values.
  const { code, index, name } = error as { code?: string; index?: number; name?: string };
  log("start_refused", { code: code ?? name ?? "unknown", index });
  process.exit(1);
}
