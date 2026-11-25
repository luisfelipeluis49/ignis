// Entry point "practice" (voice loop). M0: starts, reports health, does nothing.
import { loadEnv } from "../config.ts";
import { createLog } from "../log.ts";
import { runIdleService } from "../process.ts";

loadEnv(process.env);
runIdleService("practice", createLog());
