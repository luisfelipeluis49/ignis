// The client behind scripts/demo-m6.sh. The company the operator script made: its admin signs in by
// emailed link, adds two members and a glossary term by CSV; the members connect their (fake)
// calendars, which both list one meeting. Checks that the term is a recogniser keyterm, that it is
// explained to the listener, and that each voice is transcribed once. Exits non-zero otherwise.
//
// The gateway runs in this process, on the real Postgres and Valkey, because what is shown here
// (what the recogniser was given) cannot be seen from outside it. The recogniser, calendar,
// integration service, model and mail are fakes: nothing leaves this machine.
// Environment: DATABASE_URL (the application's login), REDIS_URL, SESSION_SIGNING_KEY,
// IGNIS_DEMO_ADMIN (the admin's email).
//
// Imports are by path: scripts/ is not a package of the workspace.
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import {
  type ClientMessage,
  encodeFrame,
  FRAME_SOURCE,
  type FrameSourceByte,
  type ServerEvent,
  validateServerEvent,
} from "../packages/contracts/src/index.js";
import { FakeAsr, FakeAsrStream } from "../services/core/src/asr/fake.ts";
import { loadSigningKey } from "../services/core/src/config.ts";
import { storagePeople } from "../services/core/src/gateway/auth.ts";
import { createFastLog } from "../services/core/src/gateway/fastlog.ts";
import { loud } from "../services/core/src/gateway/meetings.ts";
import { valkeyRateLimiter } from "../services/core/src/gateway/ratelimit.ts";
import { createGateway } from "../services/core/src/gateway/server.ts";
import type { Email } from "../services/core/src/integrations/email.ts";
import { FakeIntegrations } from "../services/core/src/integrations/fake.ts";
import { createLog } from "../services/core/src/log.ts";
import { valkeyPackStore } from "../services/core/src/memory/packstore.ts";
import { ScriptedModel } from "../services/core/src/models/scripted.ts";
import { openStorage } from "../services/core/src/storage/index.ts";
import { connectDependencies } from "../services/core/src/storage/ready.ts";
import { createPublisher } from "../services/core/src/workers/queue.ts";

const TERM = "Zephyr";
const MEANING = "o novo sistema de cobrança";
const SENTENCE = "We will move all the invoices to Zephyr next week";

function check(ok: unknown, what: string): asserts ok {
  if (ok) return;
  console.error(`demo: ${what}`);
  process.exit(1);
}

let step = "starting";
setTimeout(() => check(false, `timed out while ${step}`), 60_000);

async function until(what: string, ok: () => boolean): Promise<void> {
  step = what;
  while (!ok()) await Bun.sleep(20);
}

function env(name: string): string {
  const value = process.env[name];
  check(value, `${name} is not set`);
  return value;
}

/** What one recogniser stream was given: its keyterms, and how many packets of voice. */
class Spy extends FakeAsrStream {
  voiced = 0;
  constructor(readonly keyterms: string[]) {
    super();
  }
  override async send(pcm: Uint8Array): Promise<void> {
    if (loud(pcm)) this.voiced++;
    await super.send(pcm);
  }
}

class SpyAsr extends FakeAsr {
  readonly streams: Spy[] = [];
  override async open(_pair: string, keyterms: string[]): Promise<Spy> {
    const stream = new Spy([...keyterms]);
    this.streams.push(stream);
    return stream;
  }
}

// The gateway.
const databaseUrl = env("DATABASE_URL");
const redisUrl = env("REDIS_URL");
const webhookKey = "demo-only-webhook-key";
const logs: string[] = [];
const log = createLog((line) => logs.push(line));
const storage = openStorage({ databaseUrl, retentionDays: 30 });
const calendar = new FakeIntegrations(webhookKey);
const mic = new SpyAsr();
const system = new SpyAsr();
const mail: Email[] = [];
const gateway = createGateway({
  region: "sa-east-1",
  env: "dev",
  signingKey: loadSigningKey(process.env),
  people: storagePeople(storage, "sa-east-1"),
  dependencies: connectDependencies(databaseUrl, redisUrl, log),
  asr: mic,
  systemAsr: system,
  model: new ScriptedModel([]),
  slow: { storage, queue: createPublisher(redisUrl, log) },
  signIn: {
    url: "http://localhost:5173/sign-in",
    email: { send: async (email) => void mail.push(email) },
    limiter: valkeyRateLimiter(redisUrl, log),
  },
  integrations: { port: calendar },
  calendar,
  packs: valkeyPackStore(redisUrl, log),
  log,
  fastLog: createFastLog((line) => logs.push(line)),
});
const base = `http://127.0.0.1:${gateway.listen("127.0.0.1", 0)}`;

async function call(
  method: string,
  path: string,
  token: string | null,
  body?: object | string,
): Promise<unknown> {
  const csv = typeof body === "string";
  const response = await fetch(`${base}/v1${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "content-type": csv ? "text/csv" : "application/json" }),
    },
    ...(body === undefined ? {} : { body: csv ? body : JSON.stringify(body) }),
  });
  check(response.ok, `${method} ${path} answered ${response.status}`);
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

/** By the emailed link, as a person does. */
async function signIn(email: string): Promise<string> {
  await call("POST", "/auth/magic-link", null, { email });
  const sent = () => mail.find((message) => message.to === email);
  await until("the sign-in email", () => sent() !== undefined);
  const link = /#token=(\S+)/.exec(sent()?.text ?? "")?.[1];
  check(link, "the email has no link");
  const reply = await call("POST", "/auth/magic-link/exchange", null, { token: link });
  return (reply as { token: string }).token;
}

const admin = await signIn(env("IGNIS_DEMO_ADMIN"));
const settings = (await call("GET", "/company/settings", admin)) as object;
await call("PUT", "/company/settings", admin, { ...settings, listener_help_enabled: true });

interface Member {
  user_id: string;
  email: string;
  token: string;
}

async function member(name: string): Promise<Member> {
  const email = `${name}@demo.invalid`;
  const added = (await call("POST", "/company/members", admin, {
    email,
    display_name: name,
    role: "member",
    native_language: "pt-BR",
    learning_language: "en",
  })) as { user_id: string };
  return { user_id: added.user_id, email, token: await signIn(email) };
}
const ana = await member("ana");
const ben = await member("ben");

const imported = (await call(
  "POST",
  "/company/terms/import",
  admin,
  `surface,language,kind,meaning,meaning_language,plain\n${TERM},en,product,${MEANING},pt-BR,\n`,
)) as { imported: number };
check(imported.imported === 1, "the CSV term was not imported");
console.log("ok: a company, two members and one glossary term from CSV");

// Each member connects a calendar: the same way as with the real service, up to its webhook.
const company = ((await call("GET", "/me", admin)) as { company_id: string }).company_id;
const start = Date.now() - 5 * 60_000;
const meeting = {
  event_id: "demo-event",
  uid: "demo-uid@calendar.invalid",
  occurrence_start: new Date(start).toISOString(),
  start,
  end: start + 60 * 60_000,
  title: "Invoices review",
  invitees: [ana, ben].map(({ email }) => ({ email, declined: false })),
  owner_declined: false,
};
for (const person of [ana, ben]) {
  const connect = await call("POST", "/me/integrations/google/connect", person.token, {});
  const integration_id = (connect as { redirect_url: string }).redirect_url.split("/").at(-1);
  const connectionId = `conn-${person.user_id}`;
  const body = JSON.stringify({
    type: "auth",
    operation: "creation",
    success: true,
    connectionId,
    tags: { integration_id, company_id: company, user_id: person.user_id },
  });
  const signature = createHmac("sha256", webhookKey).update(body).digest("hex");
  const hooked = await fetch(`${base}/v1/integrations/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-nango-hmac-sha256": signature },
    body,
  });
  check(hooked.ok, `the webhook answered ${hooked.status}`);
  // Each reads their own copy, which marks them as its calendar's owner.
  const invitees = meeting.invitees.map((i) => ({ ...i, self: i.email === person.email }));
  calendar.events.set(connectionId, [{ ...meeting, invitees }]);
}
await gateway.integrationsSettled();

async function join(person: Member) {
  const { session_id, stream_url } = (await call("POST", "/sessions", person.token, {})) as {
    session_id: string;
    stream_url: string;
  };
  const events: ServerEvent[] = [];
  const socket = new WebSocket(stream_url, {
    headers: { authorization: `Bearer ${person.token}` },
  });
  socket.addEventListener("error", () => check(false, "a socket failed"));
  socket.addEventListener("message", ({ data }) => {
    if (typeof data !== "string") return;
    const event: unknown = JSON.parse(data);
    check(validateServerEvent(event), "an event breaks the contract");
    check((event as ServerEvent).type !== "error", "an error event");
    events.push(event as ServerEvent);
  });
  await until("opening a socket", () => socket.readyState === WebSocket.OPEN);
  const opened = { mic: mic.streams.length, system: system.streams.length };
  const message: ClientMessage = {
    type: "session.start",
    mode: "meeting",
    profile: "team",
    meeting_hint: { calendar_event_id: null, join_code: null },
    sources: ["mic", "system"],
    client: { kind: "desktop", version: "0.0.0", os: "linux" },
  };
  socket.send(JSON.stringify(message));
  const state = () => events.findLast((event) => event.type === "session.state")?.payload;
  await until(
    "a session to start",
    () => !!state() && mic.streams.length > opened.mic && system.streams.length > opened.system,
  );
  let sequence = 0;
  return {
    session_id,
    events,
    socket,
    state,
    mic: mic.streams[opened.mic] as Spy,
    system: system.streams[opened.system] as Spy,
    say(source: FrameSourceByte, packets: Uint8Array[]) {
      for (const packet of packets) socket.send(encodeFrame(source, ++sequence, packet));
    },
  };
}

const a = await join(ana);
const b = await join(ben);
const meetingId = a.state()?.meeting_id;
check(meetingId && b.state()?.meeting_id === meetingId, "the two are not in one meeting");
await until("both on Ignis", () =>
  [a, b].every((s) => s.state()?.participants.filter((p) => p.on_ignis).length === 2),
);
console.log("ok: two members of one calendar meeting are grouped");

for (const stream of [a.mic, a.system, b.mic, b.system])
  check(stream.keyterms.includes(TERM), "the term is not among a recogniser's keyterms");
console.log(`ok: "${TERM}" is a keyterm of every recogniser stream`);

// 20 ms packets of a loud tone: a voice, as far as the gateway can tell.
const OpusScript = createRequire(new URL("../services/core/package.json", import.meta.url))(
  "opusscript",
);
const encoder = new OpusScript(16000, 1, OpusScript.Application.VOIP);
const pcm = Buffer.alloc(640);
const tone: Uint8Array[] = Array.from({ length: 10 }, (_, n) => {
  for (let i = 0; i < 320; i++) {
    const phase = (2 * Math.PI * 440 * (n * 320 + i)) / 16000;
    pcm.writeInt16LE(Math.round(9000 * Math.sin(phase)), i * 2);
  }
  return new Uint8Array(encoder.encode(pcm, 320));
});

/** Long enough for what was sent to be decoded, and past the hangover of what was said. */
const settle = () => Bun.sleep(900);

// Ana speaks: Ben's call audio carries her voice too, and must not be transcribed.
a.say(FRAME_SOURCE.mic, tone);
await until("Ana's voice on her microphone", () => a.mic.voiced > 5);
b.say(FRAME_SOURCE.system, tone);
await Bun.sleep(300);
check(b.system.voiced === 0, "Ana's voice was transcribed a second time, from Ben's call audio");
check(b.mic.voiced === 0 && a.system.voiced === 0, "a voice reached a stream it was not sent to");
// Nobody on a grouped microphone: someone not on Ignis is heard.
await settle();
b.say(FRAME_SOURCE.system, tone);
await until("the far end to be transcribed", () => b.system.voiced > 5);
console.log("ok: each voice is transcribed once; others are still heard on the call audio");

await settle();
a.mic.inject(SENTENCE);
const cards = (s: { events: ServerEvent[] }) =>
  s.events.flatMap((event) => (event.type === "card.shown" ? [event.payload] : []));
await until("the listener's card", () => cards(b).length > 0);
await settle();
const [card, ...more] = cards(b);
check(more.length === 0 && card, "the listener got more than one card");
check(
  card.kind === "listener_explain" &&
    card.expression === TERM &&
    card.meaning === MEANING &&
    card.meaning_source === "glossary" &&
    card.targets.join() === ben.user_id,
  "the card is not the glossary's explanation for the listener",
);
check(cards(a).length === 0, "the speaker got a card");
const heard = (s: { events: ServerEvent[] }) =>
  s.events.filter((e) => e.type === "transcript.line" && e.payload.text === SENTENCE).length;
check(heard(a) === 1 && heard(b) === 0, "the sentence did not go to its speaker alone, once");
console.log(
  `ok: Ben, listening, is told "${TERM}" means "${MEANING}" (glossary); Ana gets nothing`,
);

const stop: ClientMessage = { type: "session.stop", reason: "user" };
for (const session of [a, b]) session.socket.send(JSON.stringify(stop));
await until("both to stop", () => [a, b].every((s) => s.state()?.status === "stopped"));
const fault = /"event":"(invalid_event|fastpath_failed|queue_failed|queue_error|pack_failed)"/;
check(!logs.some((line) => fault.test(line)), "the gateway reported a fault");
process.exit(0);
