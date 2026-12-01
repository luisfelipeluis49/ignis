// Generates and checks the security documents of M9 (D-093, D-097). Run through
// scripts/security-docs.sh [--check].
//
// Sources: docs/security/subprocessors.yaml and docs/security/answers.src.txt.
// Written:  docs/SUBPROCESSORS.md, the table in docs/PRIVACY.md section 15 and
//           docs/security/CAIQ-ANSWERS.md.
// --check writes nothing and fails if a written file differs, a source breaks a rule, a citation
// does not hold, or the code can call a company that is not listed.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

declare const Bun: { YAML: { parse(text: string): unknown } };

const root = resolve(import.meta.dirname, "..");
const check = process.argv.includes("--check");
const problems: string[] = [];
const fail = (message: string) => problems.push(message);
const read = (path: string) => readFileSync(join(root, path), "utf8");

// Subprocessors

interface Fact {
  verified: boolean;
  text: string;
  url?: string;
  read?: string | Date;
}
interface Vendor {
  id: string;
  name: string;
  status: "candidate" | "decided" | "source";
  purpose: string;
  gets: string;
  names: string[];
  hosts: string[];
  sdk?: string[];
  notes?: string;
  location: Fact[];
  retention: Fact[];
  training: Fact[];
}
interface Subprocessors {
  vendors: Vendor[];
  build_only: { name: string; hosts: string[]; use: string }[];
  not_used: string[];
}

const subs = Bun.YAML.parse(read("docs/security/subprocessors.yaml")) as Subprocessors;
const STATUS = {
  candidate: "Candidate, not chosen",
  decided: "Decided, no agreement",
  source: "Your own system",
} as const;
const ASPECTS = ["location", "retention", "training"] as const;
const day = (value: Fact["read"]) =>
  value instanceof Date ? value.toISOString().slice(0, 10) : String(value);

for (const vendor of subs.vendors) {
  const at = `subprocessors.yaml: ${vendor.id}`;
  if (!(vendor.status in STATUS)) fail(`${at}: unknown status`);
  for (const key of ["name", "purpose", "gets"] as const)
    if (!vendor[key]) fail(`${at}: no ${key}`);
  for (const aspect of ASPECTS) {
    if (!vendor[aspect]?.length) fail(`${at}: no ${aspect}`);
    for (const fact of vendor[aspect] ?? []) {
      if (typeof fact.verified !== "boolean" || !fact.text) fail(`${at}: ${aspect}: bad fact`);
      if (!fact.verified) continue;
      if (!fact.url?.startsWith("https://")) fail(`${at}: ${aspect}: verified without a page`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day(fact.read)))
        fail(`${at}: ${aspect}: verified without the date it was read`);
    }
  }
}

const cell = (text: string) => text.replaceAll("|", "\\|");
const sentence = (text: string) => (/[.?!]$/.test(text) ? text : `${text}.`);
const plain = (facts: Fact[]) =>
  facts
    .map((fact) => sentence(fact.verified ? fact.text : `**To be confirmed:** ${fact.text}`))
    .join(" ");

function privacyTable(): string {
  const rows = subs.vendors.map(
    (v) =>
      `| ${v.name}. ${STATUS[v.status]} | ${v.purpose} | ${v.gets} | ${plain(v.location)} | ${plain(v.retention)} | ${plain(v.training)} |`,
  );
  return [
    "| Company | Purpose | What it gets | Where | How long it keeps it | Training |",
    "|---|---|---|---|---|---|",
    ...rows,
  ].join("\n");
}

function subprocessorsPage(): string {
  const dates = subs.vendors.flatMap((v) =>
    ASPECTS.flatMap((a) => v[a].filter((f) => f.verified).map((f) => day(f.read))),
  );
  const out = [
    "<!-- Generated from docs/security/subprocessors.yaml by scripts/security-docs.sh. Do not edit. -->",
    "# Subprocessors",
    "",
    "> **DRAFT. Not reviewed by a lawyer.** No agreement is signed with any company here, nothing is deployed, and no company has received real data from Ignis.",
    "",
    `A line with a page and a date says what that page said when it was read (latest: ${dates.sort().at(-1)}). It is not a contract, an agreement or a test, and zero data retention is confirmed for nobody. Everything else is **to be confirmed**.`,
    "",
    "| Company | Status | Purpose |",
    "|---|---|---|",
    ...subs.vendors.map((v) => `| ${cell(v.name)} | ${STATUS[v.status]} | ${cell(v.purpose)} |`),
    "",
  ];
  const titles = {
    location: "Processing location",
    retention: "Retention",
    training: "Training",
  } as const;
  for (const v of subs.vendors) {
    out.push(`## ${v.name}`, "", `${STATUS[v.status]}. ${v.purpose}. Receives: ${v.gets}.`, "");
    if (v.notes) out.push(v.notes, "");
    for (const aspect of ASPECTS) {
      out.push(`**${titles[aspect]}**`, "");
      for (const f of v[aspect])
        out.push(
          f.verified
            ? `- ${sentence(f.text)} ([page](${f.url}), read ${day(f.read)})`
            : `- To be confirmed: ${sentence(f.text)}`,
        );
      out.push("");
    }
  }
  out.push("## Used to build, not given customer data", "");
  for (const b of subs.build_only) out.push(`- ${b.name}: ${sentence(b.use)}`);
  out.push("", "## Named in plans, not called by the code", "");
  for (const n of subs.not_used) out.push(`- ${n}`);
  return `${out.join("\n")}\n`;
}

// Every company the code can call is listed.

function files(dir: string, keep: (name: string) => boolean): string[] {
  if (!existsSync(join(root, dir))) return [];
  const skip = new Set(["node_modules", "target", "dist", "test", "tests", "models", "gen"]);
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return skip.has(entry.name) ? [] : files(path, keep);
    return keep(entry.name) ? [path] : [];
  });
}

function checkCode() {
  const known = [
    ...subs.vendors.flatMap((v) => v.hosts),
    ...subs.build_only.flatMap((b) => b.hosts),
  ];
  const source = (name: string) =>
    /\.(ts|tsx|rs|json)$|Dockerfile$/.test(name) &&
    !/\.test\.|tests\.rs$|^package\.json$|^tsconfig/.test(name);
  const dirs = ["services", "apps", "packages/ui/src", "crates", "device", "infra/docker"];
  for (const path of dirs.flatMap((d) => files(d, source))) {
    for (const [i, line] of read(path).split("\n").entries()) {
      if (/^\s*(\/\/|\*|\/\*|#)/.test(line) || line.includes('"$schema"')) continue;
      // Editorial citation links on the public marketing site are not runtime subprocessors.
      if (path.startsWith("apps/site/") && /<a\s+[^>]*href="/.test(line)) continue;
      for (const match of line.matchAll(/(?:https|wss):\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)) {
        const host = (match[1] ?? "").toLowerCase();
        // Loopback, names reserved for tests and examples, and XML namespaces.
        if (/^127\.|\.(invalid|test|example)$|(^|\.)example\.(com|org)$|(^|\.)w3\.org$/.test(host))
          continue;
        if (!known.includes(host))
          fail(`${path}:${i + 1}: ${host} is not in docs/security/subprocessors.yaml`);
      }
    }
  }
  const listed = new Set(subs.vendors.flatMap((v) => v.names));
  const names = [
    ["services/core/src/asr/engines.ts", /ASR_ENGINES = \[([^\]]*)\]/],
    ["services/core/src/tts/engines.ts", /TTS_ENGINES = \[([^\]]*)\]/],
    ["services/core/src/config.ts", /MODEL_KEY_VARIABLES = \{([^}]*)\}/],
  ] as const;
  for (const [path, pattern] of names) {
    const body = pattern.exec(read(path))?.[1];
    if (!body) {
      fail(`${path}: the list of vendors was not found`);
      continue;
    }
    const found = body.includes('"fake"')
      ? [...body.matchAll(/"([a-z0-9-]+)"/g)].map((m) => m[1] ?? "")
      : [...body.matchAll(/^\s*([a-z0-9]+):/gm)].map((m) => m[1] ?? "");
    for (const name of found)
      if (name !== "fake" && !listed.has(name))
        fail(`${path}: ${name} is not in docs/security/subprocessors.yaml`);
  }
  const sdks = new Set(subs.vendors.flatMap((v) => v.sdk ?? []));
  const manifest = JSON.parse(read("services/core/package.json")) as {
    dependencies: Record<string, string>;
  };
  for (const name of Object.keys(manifest.dependencies))
    if (name.startsWith("@aws-sdk/") && !sdks.has(name))
      fail(`services/core/package.json: ${name} is not in docs/security/subprocessors.yaml`);
}

// The answer sheet

interface Answer {
  id: string;
  answer: string;
  legal: boolean;
  tsc: string[];
  question: string;
  note: string;
  cites: { path: string; text: string }[];
}

const ANSWERS = ["yes", "partly", "planned", "no"];
const TSC =
  /^(CC1\.[1-5]|CC2\.[1-3]|CC3\.[1-4]|CC4\.[12]|CC5\.[1-3]|CC6\.[1-8]|CC7\.[1-5]|CC8\.1|CC9\.[12]|A1\.[1-3]|C1\.[12]|PI1\.[1-5]|P1\.1|P2\.1|P3\.[12]|P4\.[1-3]|P5\.[12]|P6\.[1-7]|P7\.1|P8\.1)$/;
const IS_TEST = /(^|\/)tests?\/|\.test\.tsx?$|\.tftest\.hcl$/;
// Statements the sheet must carry (docs/plans/M9.md, D-082).
const REQUIRED = [
  "Database backups keep deleted data for 7 days",
  "Webhooks and mail need per-region setup",
  "Moving a company between regions is out of scope",
  "The region directory reveals customer domains",
  "identity-system administrator could sign in",
  "No penetration test and no SOC 2 audit has been done",
];

function parseAnswers() {
  const notes = new Map<string, string>();
  const aliases = new Map<string, string>();
  const preamble: string[] = [];
  const sections: { title: string; answers: Answer[] }[] = [];
  for (const [i, line] of read("docs/security/answers.src.txt").split("\n").entries()) {
    const at = `answers.src.txt:${i + 1}`;
    if (line.startsWith("## ")) {
      if (line !== "## Read first") sections.push({ title: line.slice(3), answers: [] });
    } else if (line.startsWith("> ")) preamble.push(line.slice(2));
    else if (line.startsWith("@") || line.startsWith("$")) {
      const [name = "", ...rest] = line.split(" = ");
      (line.startsWith("@") ? notes : aliases).set(name, rest.join(" = "));
    } else if (line.startsWith("#") || !line.trim()) continue;
    else {
      const fields = line.split("|").map((f) => f.trim());
      if (fields.length !== 6) {
        fail(`${at}: expected 6 fields`);
        continue;
      }
      const [id, verdict, tsc, question, note, cites] = fields as [
        string,
        string,
        string,
        string,
        string,
        string,
      ];
      const [answer = "", flag] = verdict.split("!");
      if (flag !== undefined && flag !== "legal") fail(`${at}: unknown flag`);
      const section = sections.at(-1);
      if (!section) {
        fail(`${at}: a question before any section`);
        continue;
      }
      section.answers.push({
        id,
        answer,
        legal: flag === "legal",
        tsc: tsc.split(",").map((t) => t.trim()),
        question,
        note: note.replace(/@[a-z]+/g, (name) => {
          const text = notes.get(name);
          if (!text) fail(`${at}: unknown note ${name}`);
          return text ?? name;
        }),
        cites: cites
          .split(" ; ")
          .filter(Boolean)
          .map((c) => {
            const full = c.startsWith("$") ? (aliases.get(c) ?? "") : c;
            const split = full.indexOf("::");
            if (split < 0) fail(`${at}: bad citation ${c}`);
            return { path: full.slice(0, split), text: full.slice(split + 2) };
          }),
      });
    }
  }
  return { preamble, sections };
}

function checkAnswers(sheet: ReturnType<typeof parseAnswers>) {
  const all = sheet.sections.flatMap((s) => s.answers);
  const ids = read("docs/security/caiq-ids.txt").split("\n").filter(Boolean);
  const seen = new Set<string>();
  for (const a of all) {
    if (seen.has(a.id)) fail(`${a.id}: answered twice`);
    seen.add(a.id);
    if (!ids.includes(a.id)) fail(`${a.id}: not a question id in caiq-ids.txt`);
    if (!ANSWERS.includes(a.answer)) fail(`${a.id}: answer must be one of ${ANSWERS.join(", ")}`);
    if (!a.question) fail(`${a.id}: no question`);
    for (const t of a.tsc) if (!TSC.test(t)) fail(`${a.id}: ${t} is not a criteria id`);
    if (a.legal && a.answer !== "planned") fail(`${a.id}: waits for legal review, so "planned"`);
    if ((a.answer === "yes" || a.answer === "partly") && !a.cites.length)
      fail(`${a.id}: "${a.answer}" needs a citation`);
    if (a.answer === "yes" && !a.cites.some((c) => IS_TEST.test(c.path)))
      fail(`${a.id}: "yes" needs a test among its citations`);
    if (a.cites.some((c) => c.path.startsWith("infra/"))) {
      if (a.answer === "yes") fail(`${a.id}: infrastructure is not deployed, so not "yes"`);
      if (!a.note.includes("written, not deployed"))
        fail(`${a.id}: cites infra/, so the note must say "written, not deployed"`);
    }
    for (const { path, text } of a.cites) {
      const full = join(root, path);
      if (relative(root, full).startsWith("..") || !existsSync(full) || !statSync(full).isFile())
        fail(`${a.id}: cited file ${path} does not exist`);
      // The sheet cannot prove itself.
      else if (/answers\.src\.txt|CAIQ-ANSWERS\.md/.test(path))
        fail(`${a.id}: cites the answer sheet`);
      else if (!text || !readFileSync(full, "utf8").includes(text))
        fail(`${a.id}: ${path} does not contain "${text}"`);
    }
  }
  for (const id of ids) if (!seen.has(id)) fail(`${id}: not answered`);
  const preamble = sheet.preamble.join("\n");
  for (const statement of REQUIRED)
    if (!preamble.includes(statement)) fail(`answers.src.txt: "Read first" lacks "${statement}"`);
}

function answersPage(sheet: ReturnType<typeof parseAnswers>): string {
  const all = sheet.sections.flatMap((s) => s.answers);
  const out = [
    "<!-- Generated from docs/security/answers.src.txt by scripts/security-docs.sh. Do not edit. -->",
    "# Security answer sheet (CAIQ v4.1.0 question ids)",
    "",
    "> **DRAFT. Not reviewed by a lawyer or an auditor. Do not send it before a person has checked it.** Nothing is deployed. The software has been tested with stand-ins only.",
    "",
    "- Question ids are those of CSA's Consensus Assessments Initiative Questionnaire (CAIQ) 4.1.0, taken from [CSA's machine-readable bundle](https://cloudsecurityalliance.org/artifacts/ccm-machine-readable-bundle-json-yaml-oscal) (downloaded 2026-11-27 without an account). **The questions below are our own short wording, not CSA's**; read the official questionnaire for the exact text. This is not a STAR Registry submission.",
    "- The SOC 2 Trust Services criteria ids are **our proposed mapping and have not been checked against the AICPA publication**, which needs an account to download.",
    "- **yes**: built, and a test in the repository covers it; it has not run in production. **partly**: some of it exists. **planned**: intended or drafted, or waiting for legal review, or left to a supplier whose evidence we have not seen. **no**: not done.",
    "- Citations name a file in the repository and are checked to exist.",
    "",
    "## Read first",
    "",
    ...sheet.preamble,
    "",
    "## Totals",
    "",
    "| yes | partly | planned | no | all |",
    "|---|---|---|---|---|",
    `| ${ANSWERS.map((v) => all.filter((a) => a.answer === v).length).join(" | ")} | ${all.length} |`,
  ];
  for (const section of sheet.sections) {
    out.push("", `## ${section.title}`, "");
    out.push("| Id | Question (our words) | Answer | SOC 2 (proposed) | Note | Evidence |");
    out.push("|---|---|---|---|---|---|");
    for (const a of section.answers) {
      const evidence = [...new Set(a.cites.map((c) => `\`${c.path}\``))].join(", ");
      const note = a.legal && !/legal/i.test(a.note) ? `${a.note} Waits for legal review.` : a.note;
      out.push(
        `| ${a.id} | ${cell(a.question)} | ${a.answer} | ${a.tsc.join(", ")} | ${cell(note)} | ${evidence} |`,
      );
    }
  }
  return `${out.join("\n")}\n`;
}

// Write or compare

const START = "<!-- subprocessors:start (generated by scripts/security-docs.sh) -->";
const END = "<!-- subprocessors:end -->";

function output(path: string, text: string) {
  const current = existsSync(join(root, path)) ? read(path) : "";
  if (current === text) return;
  if (check) fail(`${path} is out of step: run scripts/security-docs.sh`);
  else writeFileSync(join(root, path), text);
}

const privacy = read("docs/PRIVACY.md");
const from = privacy.indexOf(START);
const to = privacy.indexOf(END);
const withTable =
  from >= 0 && to > from
    ? `${privacy.slice(0, from + START.length)}\n${privacyTable()}\n${privacy.slice(to)}`
    : null;

checkCode();
if (withTable === null) fail("docs/PRIVACY.md: the table's markers are missing");
// Nothing is written from a source that breaks a rule. The list is written first: answers cite it.
if (check || !problems.length) {
  if (withTable !== null) output("docs/PRIVACY.md", withTable);
  output("docs/SUBPROCESSORS.md", subprocessorsPage());
}
const sheet = parseAnswers();
checkAnswers(sheet);
if (check || !problems.length) output("docs/security/CAIQ-ANSWERS.md", answersPage(sheet));

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(
  `security docs ${check ? "in step" : "written"}: ${subs.vendors.length} companies, ${sheet.sections.flatMap((s) => s.answers).length} answers`,
);
