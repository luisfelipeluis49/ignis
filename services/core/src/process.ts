// Shared process behaviour of the three entry points.
import { errorCode, type Log } from "./log.ts";

/** Crashes are logged by code only: Node's default printer would print messages and stacks. */
export function guardProcess(log: Log, service: string): void {
  const fatal = (error: unknown) => {
    log("fatal", { service, code: errorCode(error) });
    process.exit(1);
  };
  process.on("uncaughtException", fatal);
  process.on("unhandledRejection", fatal);
}

export function onShutdown(stop: () => Promise<void> | void): void {
  let stopping = false;
  const handle = () => {
    if (stopping) return;
    stopping = true;
    void Promise.resolve(stop()).finally(() => process.exit(0));
  };
  process.on("SIGTERM", handle);
  process.on("SIGINT", handle);
}

const HEARTBEAT_MS = 60_000;

/** M0 body of `workers` and `practice`: start, report health, do nothing. */
export function runIdleService(service: string, log: Log): void {
  guardProcess(log, service);
  log("started", { service });
  log("healthy", { service });
  const timer = setInterval(() => log("healthy", { service }), HEARTBEAT_MS);
  onShutdown(() => {
    clearInterval(timer);
    log("stopped", { service });
  });
}
