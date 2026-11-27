// The client behind scripts/demo-m7.sh: a scripted room device and four phones. The device sends
// directions of arrival and, through the dev "say" route, what the recogniser heard. Checks that
// each private card reaches its own phone only, that interpreter mode works both ways and stops on
// "Ignis, stop", and that a Boardroom shows and says nothing in the room. Exits non-zero otherwise.
//
// The gateway runs in this process, on the real Postgres and Valkey. The recogniser, model and
// speech synthesis are fakes: nothing leaves this machine, and no hardware is involved.
// Environment: DATABASE_URL (the application's login), REDIS_URL, SESSION_SIGNING_KEY,
// IGNIS_DEMO_COMPANY and IGNIS_DEMO_UNIT (what the operator scripts printed).
//
// Imports are by path: scripts/ is not a package of the workspace.
import {
  type ClientMessage,
  type ServerEvent,
  validateServerEvent,
} from "../packages/contracts/src/index.js";
import { FakeAsr } from "../services/core/src/asr/fake.ts";
import { signToken } from "../services/core/src/auth.ts";
import { loadSigningKey } from "../services/core/src/config.ts";
import { storagePeople } from "../services/core/src/gateway/auth.ts";
import { createFastLog } from "../services/core/src/gateway/fastlog.ts";
import { valkeyRateLimiter } from "../services/core/src/gateway/ratelimit.ts";
import { LIVE_MS } from "../services/core/src/gateway/seats.ts";
import { createGateway } from "../services/core/src/gateway/server.ts";
import { createLog } from "../services/core/src/log.ts";
import { valkeyPackStore } from "../services/core/src/memory/packstore.ts";
import { ScriptedModel } from "../services/core/src/models/scripted.ts";
import { openStorage } from "../services/core/src/storage/index.ts";
import { connectDependencies } from "../services/core/src/storage/ready.ts";
import { AskedWordAudio } from "../services/core/src/tts/cache.ts";
import { FakeTts } from "../services/core/src/tts/fake.ts";
import { createPublisher } from "../services/core/src/workers/queue.ts";

const PORTUGUESE = "Nós vamos enviar o relatório para o cliente";
const ENGLISH = "We are going to send the report to the client";
const QUESTION = "Can we move the review to Friday";
const ANSWER = "Podemos passar a revisão para sexta";
const ADIAR = "I need to adiar my meeting tomorrow";
const UMBRELLA = "I forgot my guarda-chuva at the office";

function check(ok: unknown, what: string): asserts ok {
  if (ok) return;
  console.error(`demo: ${what}`);
  process.exit(1);
}

let step = "starting";
setTimeout(() => check(false, `timed out while ${step}`), 90_000);

async function until(what: string, ok: () => boolean): Promise<void> {
  step = what;
  while (!ok()) await Bun.sleep(20);
}

function env(name: string): string {
  const value = process.env[name];
  check(value, `${name} is not set`);
  return value;
}

// The gateway.
const databaseUrl = env("DATABASE_URL");
const redisUrl = env("REDIS_URL");
const signingKey = loadSigningKey(process.env);
const logs: string[] = [];
const log = createLog((line) => logs.push(line));
const storage = openStorage({ databaseUrl, retentionDays: 30 });
const gateway = createGateway({
  region: "sa-east-1",
  env: "dev",
  signingKey,
  people: storagePeople(storage, "sa-east-1"),
  dependencies: connectDependencies(databaseUrl, redisUrl, log),
  asr: new FakeAsr(),
  model: new ScriptedModel([
    { text: PORTUGUESE, translate: { answer: ENGLISH } },
    { text: QUESTION, translate: { answer: ANSWER } },
  ]),
  speech: new AskedWordAudio(new FakeTts(() => {}), { en: "fake", "pt-BR": "fake" }),
  slow: { storage, queue: createPublisher(redisUrl, log) },
  limiter: valkeyRateLimiter(redisUrl, log),
  packs: valkeyPackStore(redisUrl, log),
  log,
  fastLog: createFastLog((line) => logs.push(line)),
});
const base = `http://127.0.0.1:${gateway.listen("127.0.0.1", 0)}`;

async function call<T>(method: string, path: string, token: string, body?: object): Promise<T> {
  const response = await fetch(`${base}/v1${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  check(response.ok, `${method} ${path} answered ${response.status}`);
  const text = await response.text();
  return (text ? JSON.parse(text) : null) as T;
}

/** One socket: its events, and how many frames of audio it was sent to play. */
async function connect(url: string, token: string, start: ClientMessage) {
  const events: ServerEvent[] = [];
  const audio = { frames: 0 };
  const socket = new WebSocket(url, { headers: { authorization: `Bearer ${token}` } });
  socket.addEventListener("error", () => check(false, "a socket failed"));
  socket.addEventListener("message", ({ data }) => {
    if (typeof data !== "string") {
      audio.frames++;
      return;
    }
    const event: unknown = JSON.parse(data);
    check(validateServerEvent(event), "an event breaks the contract");
    check((event as ServerEvent).type !== "error", "an error event");
    events.push(event as ServerEvent);
  });
  await until("opening a socket", () => socket.readyState === WebSocket.OPEN);
  const send = (message: ClientMessage) => socket.send(JSON.stringify(message));
  const of = <T extends ServerEvent["type"]>(type: T) =>
    events.flatMap((e) =>
      e.type === type ? [e.payload as Extract<ServerEvent, { type: T }>["payload"]] : [],
    );
  const stopped = () => of("session.state").some((state) => state.status === "stopped");
  send(start);
  await until("a session to start", () => of("session.state").length > 0);
  return { audio, send, of, stopped };
}

const start = (kind: "room" | "desktop", sources: "room"[]): ClientMessage => ({
  type: "session.start",
  mode: "meeting",
  profile: "team",
  meeting_hint: { calendar_event_id: null, join_code: null },
  sources,
  client: { kind, version: "0.0.0", os: "linux" },
});

// The admin and four people.
const { company_id, user_id } = JSON.parse(env("IGNIS_DEMO_COMPANY"));
const token = (id: string) =>
  signToken({ company_id, user_id: id, role: "member" }, signingKey, "sa-east-1", "dev");
const admin = token(user_id);

async function member(name: string) {
  const added = await call<{ user_id: string }>("POST", "/company/members", admin, {
    email: `${name}@demo.invalid`,
    display_name: name,
    role: "member",
    native_language: "pt-BR",
    learning_language: "en",
  });
  return { name, user_id: added.user_id, token: token(added.user_id) };
}
const ana = await member("ana");
const ben = await member("ben");
const carla = await member("carla");
const dan = await member("dan");

const unit = JSON.parse(env("IGNIS_DEMO_UNIT"));
const room = await call<{ room_id: string; join_code: string }>("POST", "/rooms", admin, {
  name: "Mesa",
});
await call("POST", "/devices/room/pair", admin, {
  room_id: room.room_id,
  pairing_code: unit.pairing_code,
});
const { device_token } = await call<{ device_token: string }>("POST", "/devices/room/token", "", {
  serial: unit.serial,
  secret: unit.secret,
});
console.log("ok: a room with its device paired, and four people");

/** The scripted device: a meeting of its room, its readings and what was heard. */
async function startDevice() {
  const made = await call<{ session_id: string; stream_url: string }>(
    "POST",
    "/sessions",
    device_token,
    { mode: "meeting" },
  );
  const socket = await connect(made.stream_url, device_token, start("room", ["room"]));
  return {
    ...socket,
    /** A voice from this direction, long enough after the one before not to be mixed up. */
    async from(angle_deg: number) {
      await Bun.sleep(LIVE_MS + 100);
      for (let i = 0; i < 5; i++) socket.send({ type: "doa", angle_deg, energy: 0.6, at_ms: i });
      await Bun.sleep(100);
    },
    async say(text: string) {
      await call("POST", `/dev/sessions/${made.session_id}/say`, device_token, {
        text,
        speaker_user_id: crypto.randomUUID(),
        source: "room",
      });
    },
  };
}

async function join(person: typeof ana) {
  const path = `/rooms/${room.join_code}/join`;
  const joined = await call<{ stream_url: string }>("POST", path, person.token, {});
  return { ...person, ...(await connect(joined.stream_url, person.token, start("desktop", []))) };
}

/** Presses the room's button once `count` phones wait at it (D-067). */
async function press(device: Awaited<ReturnType<typeof startDevice>>, count: number) {
  await until("phones waiting", () => device.of("join.requested").at(-1)?.count === count);
  device.send({ type: "join.accept" });
}

type Device = Awaited<ReturnType<typeof startDevice>>;
type Phone = Awaited<ReturnType<typeof join>>;

async function claim(device: Device, phone: Phone, angle: number) {
  await device.from(angle);
  const seen = phone.of("seat.state").length;
  phone.send({ type: "seat.claim" });
  await until("a seat", () => phone.of("seat.state").length > seen);
  check(phone.of("seat.state").at(-1)?.bound, `${phone.name} has no seat`);
}

/** A room never shows anything private (6.2). */
function silentRoom(device: Device) {
  for (const type of ["card.shown", "transcript.line", "suggestion.shown"] as const)
    check(device.of(type).length === 0, `the room was sent ${type}`);
}

// The team room.
const device = await startDevice();
const joining = Promise.all([join(ana), join(ben), join(carla), join(dan)]);
await press(device, 4);
const [first, second, third, fourth] = await joining;
const table = [
  { phone: first, angle: 0, sentence: ADIAR, word: "postpone" },
  { phone: second, angle: 90, sentence: UMBRELLA, word: "umbrella" },
  { phone: third, angle: 180, sentence: ADIAR, word: "postpone" },
  { phone: fourth, angle: 270, sentence: UMBRELLA, word: "umbrella" },
];
const phones = table.map((seat) => seat.phone);
for (const { phone, angle } of table) await claim(device, phone, angle);
console.log("ok: one press let four phones in and each took a seat around the table");

for (const { phone, angle, sentence, word } of table) {
  await device.from(angle);
  await device.say(sentence);
  await until(`${phone.name}'s card`, () => phone.of("card.shown").length > 0);
  const [card] = phone.of("card.shown");
  check(card?.expression === word, `${phone.name} was shown the wrong word`);
  check(card.targets.join() === phone.user_id, "a card is not for its phone alone");
}
await Bun.sleep(300);
for (const phone of phones) {
  check(phone.of("card.shown").length === 1, `${phone.name} got another's card`);
  check(phone.of("transcript.line").length === 1, `${phone.name} got another's line`);
}
silentRoom(device);
console.log("ok: each private card reached its own phone only; none reached the room");

// Interpreter mode, both ways.
await device.from(0);
await device.say("Oi Ignis, traduz pra gente");
await until("the interpreter", () => device.of("ignis.speaking").length > 0);
device.send({ type: "interrupt" });
for (const [sentence, translation, language] of [
  [PORTUGUESE, ENGLISH, "en"],
  [QUESTION, ANSWER, "pt-BR"],
] as const) {
  const seen = device.of("translation").length;
  await device.from(90);
  await device.say(sentence);
  await until(`a translation into ${language}`, () => device.of("translation").length > seen);
  const got = device.of("translation").at(-1);
  check(
    got?.text === translation && got.language === language && got.spoken,
    `the translation into ${language} is wrong or silent`,
  );
  await until("it to be said", () => device.of("ignis.speaking").at(-1)?.text === translation);
  device.send({ type: "interrupt" });
}
check(device.audio.frames > 0, "the room was sent no audio");
console.log("ok: interpreter mode works both ways, said aloud in the room");

await device.from(0);
await device.say("Ignis, stop");
const translations = device.of("translation").length;
await device.from(90);
await device.say(PORTUGUESE);
await Bun.sleep(500);
check(device.of("translation").length === translations, '"Ignis, stop" did not stop it');
check(!device.stopped(), '"Ignis, stop" ended the room instead of the interpreter');
console.log('ok: "Ignis, stop" turns the interpreter off');

device.send({ type: "session.stop", reason: "user" });
await until("everybody to stop", () => [device, ...phones].every((s) => s.stopped()));

// The same table as a Boardroom, greeting switched on: it still says nothing.
await call("PATCH", `/rooms/${room.room_id}`, admin, { profile: "boardroom", greeting_on: true });
const board = await startDevice();
const again = Promise.all([join(ana), join(ben)]);
await press(board, 2);
const [asker, colleague] = await again;
await claim(board, asker, 0);
await board.from(0);
await board.say("Ignis, como se diz guarda-chuva?");
await until("the private answer", () => asker.of("card.shown").length > 0);
check(asker.of("card.shown")[0]?.kind === "asked_answer", "the answer is not a private card");
await board.from(0);
await board.say("Ignis, translate for us");
await board.from(0);
await board.say(PORTUGUESE);
await Bun.sleep(1000);
check(colleague.of("card.shown").length === 0, "a colleague got the answer");
check(board.of("ignis.speaking").length === 0 && board.audio.frames === 0, "a Boardroom spoke");
check(board.of("translation").length === 0, "a Boardroom interpreted without being allowed");
check(asker.audio.frames === 0, "a phone in the room was sent audio");
silentRoom(board);
console.log("ok: the Boardroom showed and said nothing; the answer was a private card");

await board.from(0);
await board.say("Ignis, stop");
await until('"Ignis, stop" to end the room', () =>
  [board, asker, colleague].every((s) => s.stopped()),
);
console.log('ok: "Ignis, stop" ends the room');

const fault = /"event":"(invalid_event|fastpath_failed|queue_failed|queue_error|pack_failed)"/;
check(!logs.some((line) => fault.test(line)), "the gateway reported a fault");
process.exit(0);
