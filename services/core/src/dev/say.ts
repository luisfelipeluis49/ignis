// The client behind scripts/say.sh: creates a session, opens the speaker's socket, starts it,
// injects a final transcript and prints the transcript.line that comes back.
//   say "<sentence>" [--as usr_ana] [--source mic|system]
// Environment: IGNIS_API_URL (default http://127.0.0.1:8080), IGNIS_SAY_TIMEOUT_MS (default 5000),
// SESSION_SIGNING_KEY. Exit code 0 only if the line arrived.
import { parseArgs } from "node:util";
import {
  AUDIO_SOURCES,
  type AudioSource,
  type ClientMessage,
  type ServerEvent,
  validateServerEvent,
  validateSessionCreated,
} from "@ignis/contracts";
import { signToken } from "../auth.ts";
import { loadEnv, loadRegion, loadSigningKey } from "../config.ts";
import { devId } from "./ids.ts";

const USAGE = 'usage: say.sh "<sentence>" [--as usr_ana] [--source mic|system]';

function fail(message: string, code = 1): never {
  console.error(`say: ${message}`);
  process.exit(code);
}

function parse() {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: {
        as: { type: "string", default: "usr_ana" },
        source: { type: "string", default: "mic" },
      },
    });
    const [text, ...rest] = positionals;
    const source = values.source as AudioSource;
    if (!text || rest.length || !AUDIO_SOURCES.includes(source)) fail(USAGE, 2);
    return { text, source, user: devId(values.as) };
  } catch {
    fail(USAGE, 2);
  }
}

const { text, source, user } = parse();
const base = process.env.IGNIS_API_URL || "http://127.0.0.1:8080";
const timeoutMs = Number(process.env.IGNIS_SAY_TIMEOUT_MS || 5000);
const token = signToken(
  { company_id: devId("cmp_dev"), user_id: user, role: "member" },
  loadSigningKey(process.env),
  loadRegion(process.env, "dev"),
  loadEnv({ IGNIS_ENV: process.env.IGNIS_ENV || "dev" }),
);
const authorization = `Bearer ${token}`;

let step = "creating the session";
setTimeout(() => fail(`timed out after ${timeoutMs} ms while ${step}`), timeoutMs).unref();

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

step = "opening the socket";
const socket = new WebSocket(stream_url, { headers: { authorization } });
const send = (message: ClientMessage) => socket.send(JSON.stringify(message));

let done = false;
socket.addEventListener("error", () => fail("the socket failed"));
socket.addEventListener("close", () => {
  if (!done) fail(`the socket closed while ${step}`);
});
socket.addEventListener("open", () => {
  step = "waiting for session.state";
  send({
    type: "session.start",
    mode: "meeting",
    profile: "team",
    meeting_hint: { calendar_event_id: null, join_code: null },
    sources: ["mic", "system"],
    client: { kind: "desktop", version: "0.0.0", os: "linux" },
  });
});

let injected = false;
socket.addEventListener("message", async ({ data }) => {
  const event: unknown = JSON.parse(String(data));
  if (!validateServerEvent(event)) fail("the server sent an event that breaks the contract");
  const received = event as ServerEvent;
  if (received.type === "error") fail(`error event: ${received.payload.code}`);
  if (received.type === "session.state" && received.payload.status === "active" && !injected) {
    injected = true;
    step = "waiting for transcript.line";
    await post(`/dev/sessions/${encodeURIComponent(session_id)}/say`, {
      text,
      speaker_user_id: user,
      source,
    });
  }
  if (received.type === "transcript.line" && !done) {
    done = true;
    console.log(JSON.stringify(received));
    send({ type: "session.stop", reason: "user" });
    await post(`/sessions/${encodeURIComponent(session_id)}/stop`);
    socket.close();
    process.exit(0);
  }
});
