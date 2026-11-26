// Operator entry point: proposes glossary terms from a company's Slack channels (F13), as an admin
// of that company. Needs IGNIS_ENV, DATABASE_URL (the application's role), the NANGO_ variables and
// IGNIS_REPORT_MODEL (glossary extraction is the report model's task, AGENTS.md 10.3). Prints
// counts only.
import { loadEnv } from "../config.ts";
import { createLog, errorCode } from "../log.ts";
import { createModel } from "../models/index.ts";
import { loadReportModelConfig } from "../models/report-config.ts";
import { loadRetentionDays, openStorage } from "../storage/index.ts";
import { createIntegrations } from "./index.ts";
import { proposeSlackTerms } from "./slack-terms.ts";

const [company_id, user_id] = process.argv.slice(2);
const databaseUrl = process.env.DATABASE_URL;
if (!company_id || !user_id || !databaseUrl) {
  process.stderr.write("usage: DATABASE_URL=... slack-terms.sh <company_id> <admin_user_id>\n");
  process.exit(2);
}

try {
  const env = loadEnv(process.env);
  const port = createIntegrations(process.env);
  if (!port) throw new Error("NANGO_SECRET_KEY is not set");
  const model = createModel(loadReportModelConfig(process.env, env));
  const storage = openStorage({ databaseUrl, retentionDays: loadRetentionDays(process.env) });
  try {
    const repo = storage.forCompany({ company_id, user_id });
    const result = await proposeSlackTerms({ repo, port, model, log: createLog() });
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } finally {
    await storage.close();
  }
} catch (error) {
  process.stderr.write(`slack-terms: ${errorCode(error)}\n`);
  process.exit(1);
}
