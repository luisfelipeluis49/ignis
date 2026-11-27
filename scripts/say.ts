// The client behind scripts/say.sh: creates a session, opens the speaker's socket, starts it,
// injects final transcripts and prints the transcript.line, card.shown and suggestion.shown
// events that come back, one JSON line each.
//   say "<sentence>" [--as usr_ana] [--source mic|system] [--before "<sentence>"]...
//   say --script <file.jsonl> [--as usr_ana]      lines of { text, source }
// --before sentences are said first, on the microphone, in the same session.
// Environment: IGNIS_API_URL (default http://127.0.0.1:8080), SESSION_SIGNING_KEY,
// IGNIS_SAY_TIMEOUT_MS (5000: the longest wait for any one step) and IGNIS_SAY_WAIT_MS (2500: how
// long to listen for cards after the last sentence). Exit code 0 only if every line arrived.
//
// Imports are by path: scripts/ is not a package of the workspace.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  AUDIO_SOURCES,
  type AudioSource,
  type ClientMessage,
  type ServerEvent,
  validateServerEvent,
  validateSessionCreated,
} from "../packages/contracts/src/index.js";
import { signToken } from "../services/core/src/auth.ts";
import { loadEnv, loadRegion, loadSigningKey } from "../services/core/src/config.ts";
import { devId } from "../services/core/src/dev/ids.ts";

const USAGE =
  'usage: say.sh "<sentence>" [--as usr_ana] [--source mic|system] [--before "<sentence>"]\n' +
  "       say.sh --script <file.jsonl> [--as usr_ana]";

interface Sentence {
  text: string;
  source: AudioSource;
}

function fail(message: string, code = 1): never {
  console.error(`say: ${message}`);
  process.exit(code);
}

function parse(): { user: string; sentences: Sentence[]; quiet: boolean } {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: {
        as: { type: "string", default: "usr_ana" },
        source: { type: "string", default: "mic" },
        before: { type: "string", multiple: true, default: [] },
        script: { type: "string" },
      },
    });
    const [text, ...rest] = positionals;
    let sentences: Sentence[];
    if (values.script) {
      if (text) fail(USAGE, 2);
      sentences = readFileSync(values.script, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Sentence);
    } else {
      if (!text || rest.length) fail(USAGE, 2);
      sentences = [
        ...values.before.map((earlier) => ({ text: earlier, source: "mic" as const })),
        { text, source: values.source as AudioSource },
      ];
    }
    const valid = sentences.every((s) => s.text && AUDIO_SOURCES.includes(s.source));
    if (!sentences.length || !valid) fail(USAGE, 2);
    // A script prints cards only: its lines would be most of the output.
    return { user: devId(values.as), sentences, quiet: values.script !== undefined };
  } catch {
    fail(USAGE, 2);
  }
}

const { user, sentences, quiet } = parse();
const base = process.env.IGNIS_API_URL || "http://127.0.0.1:8080";
const timeoutMs = Number(process.env.IGNIS_SAY_TIMEOUT_MS || 5000);
const waitMs = Number(process.env.IGNIS_SAY_WAIT_MS || 2500);
const token = signToken(
  { company_id: devId("cmp_dev"), user_id: user, role: "member" },
  loadSigningKey(process.env),
  loadRegion(process.env, "dev"),
  loadEnv({ IGNIS_ENV: process.env.IGNIS_ENV || "dev" }),
);
const authorization = `Bearer ${token}`;

let step = "creating the session";
let watchdog: ReturnType<typeof setTimeout> | undefined;
function expect(next: string): void {
  step = next;
  clearTimeout(watchdog);
  watchdog = setTimeout(() => fail(`timed out after ${timeoutMs} ms while ${step}`), timeoutMs);
}
expect(step);

async function post(path: string, body?: object): Promise<Response> {
  const response = await fetch(`${base}/v1${path}`, {
    method: "POST",
    headers: { authorization, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(timeoutMs),
  }).catch(() => fail(`no answer from ${base} (is scripts/dev.sh running?)`));
  if (!response.ok) fail(`POST /v1${path} answered ${response.status}`);
  return response;
}

const created: unknown = await (await post("/sessions")).json();
if (!validateSessionCreated(created)) fail("POST /v1/sessions answered an unexpected body");
const { session_id, stream_url } = created as { session_id: string; stream_url: string };
const path = `/sessions/${encodeURIComponent(session_id)}`;

expect("opening the socket");
const socket = new WebSocket(stream_url, { headers: { authorization } });
const send = (message: ClientMessage) => socket.send(JSON.stringify(message));

let done = false;
socket.addEventListener("error", () => fail("the socket failed"));
socket.addEventListener("close", () => {
  if (!done) fail(`the socket closed while ${step}`);
});
socket.addEventListener("open", () => {
  expect("waiting for session.state");
  send({
    type: "session.start",
    mode: "meeting",
    profile: "team",
    meeting_hint: { calendar_event_id: null, join_code: null },
    sources: ["mic", "system"],
    client: { kind: "desktop", version: "0.0.0", os: "linux" },
  });
});

async function finish(): Promise<void> {
  done = true;
  clearTimeout(watchdog);
  send({ type: "session.stop", reason: "user" });
  await post(`${path}/stop`);
  socket.close();
  process.exit(0);
}

let sent = 0;
async function sayNext(): Promise<void> {
  const { text, source } = sentences[sent++] as Sentence;
  expect(`waiting for transcript.line ${sent} of ${sentences.length}`);
  // Only the request's own fields: a script's lines may carry more.
  await post(`/dev${path}/say`, { text, source, speaker_user_id: user });
}

let linger: ReturnType<typeof setTimeout> | undefined;
/** After the last line: done once nothing more has come for a while. */
function listen(): void {
  clearTimeout(watchdog);
  clearTimeout(linger);
  linger = setTimeout(() => void finish(), waitMs);
}

let lines = 0;
socket.addEventListener("message", ({ data }) => {
  // Binary frames are Ignis's voice (13.1, D-033): this client plays nothing.
  if (typeof data !== "string") return;
  const event: unknown = JSON.parse(data);
  if (!validateServerEvent(event)) fail("the server sent an event that breaks the contract");
  const received = event as ServerEvent;
  if (done) return;
  if (received.type === "error") fail(`error event: ${received.payload.code}`);
  if (received.type === "session.state" && received.payload.status === "active" && !sent)
    void sayNext();
  if (received.type === "transcript.line") {
    if (!quiet) console.log(JSON.stringify(received));
    if (++lines < sentences.length) void sayNext();
    else listen();
  }
  if (received.type === "card.shown" || received.type === "suggestion.shown") {
    console.log(JSON.stringify(received));
    if (lines === sentences.length) listen();
  }
});
