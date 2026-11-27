// The client behind scripts/demo-m5.sh. usr_ana, who has the cards "postpone" and "umbrella",
// practises by voice with the scripted fakes: she repeats "umbrella" right after Ignis said it,
// then says "postpone" by herself. Only "postpone" may reach REINFORCED. Exits non-zero otherwise.
// Environment: IGNIS_API_URL, IGNIS_PRACTICE_HTTP (the practice service), SESSION_SIGNING_KEY.
//
// Imports are by path: scripts/ is not a package of the workspace.
import {
  type ClientMessage,
  type ServerEvent,
  validateServerEvent,
  validateSessionCreated,
  type WordsPage,
} from "../packages/contracts/src/index.js";
import { signToken } from "../services/core/src/auth.ts";
import { loadSigningKey } from "../services/core/src/config.ts";
import { devId } from "../services/core/src/dev/ids.ts";

const api = `${process.env.IGNIS_API_URL}/v1`;
const practice = `${process.env.IGNIS_PRACTICE_HTTP}/v1`;
const key = loadSigningKey(process.env);
const tokenOf = (user: string) =>
  signToken(
    { company_id: devId("cmp_dev"), user_id: devId(user), role: "member" },
    key,
    "sa-east-1",
    "dev",
  );
const ana = tokenOf("usr_ana");
const ben = tokenOf("usr_ben");

function check(ok: boolean, what: string): void {
  if (ok) return;
  console.error(`demo: ${what}`);
  process.exit(1);
}

let step = "starting";
setTimeout(() => check(false, `timed out while ${step}`), 60_000);

const request = (url: string, token: string, body?: object) =>
  fetch(url, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

async function states(token: string): Promise<string> {
  const page = (await (await request(`${api}/me/words`, token)).json()) as WordsPage;
  return page.items
    .map((word) => `${word.expression}=${word.learning_state}`)
    .sort()
    .join(" ");
}

async function until(what: string, ok: () => boolean | Promise<boolean>): Promise<void> {
  step = what;
  while (!(await ok())) await Bun.sleep(50);
}

async function open() {
  const response = await request(`${api}/me/practice`, ana, {});
  const created: unknown = await response.json();
  check(response.ok && validateSessionCreated(created), "POST /v1/me/practice failed");
  const { session_id, stream_url } = created as { session_id: string; stream_url: string };
  const events: ServerEvent[] = [];
  const socket = new WebSocket(stream_url, { headers: { authorization: `Bearer ${ana}` } });
  socket.addEventListener("error", () => check(false, "the practice socket failed"));
  socket.addEventListener("message", ({ data }) => {
    // Binary frames are Ignis's voice: this client plays nothing.
    if (typeof data !== "string") return;
    const event: unknown = JSON.parse(data);
    check(validateServerEvent(event), "an event breaks the contract");
    check((event as ServerEvent).type !== "error", "an error event");
    events.push(event as ServerEvent);
  });
  await until("opening the socket", () => socket.readyState === WebSocket.OPEN);
  const start: ClientMessage = {
    type: "session.start",
    mode: "practice",
    profile: "team",
    meeting_hint: { calendar_event_id: null, join_code: null },
    sources: ["mic"],
    client: { kind: "desktop", version: "0.0.0", os: "linux" },
  };
  socket.send(JSON.stringify(start));

  const count = (type: ServerEvent["type"]) => events.filter((event) => event.type === type).length;
  const stopped = () =>
    events.some((e) => e.type === "session.state" && e.payload.status === "stopped");
  /** Ignis has finished its `n`th line (every scripted line is one clause). */
  const heard = (n: number) =>
    until(`waiting for line ${n} of Ignis`, () => count("ignis.speaking.ended") >= n);
  const say = async (text: string) => {
    const body = { text, speaker_user_id: devId("usr_ana"), source: "mic" };
    const sent = await request(`${practice}/dev/sessions/${session_id}/say`, ana, body);
    check(sent.status === 204, `say answered ${sent.status}`);
  };
  return { session_id, events, heard, say, stopped, socket };
}

await until("the cards of the meeting", async () => {
  return (await states(ana)) === "postpone=ASSISTED umbrella=DISCOVERED";
});
console.log("ok: before practice: postpone=ASSISTED umbrella=DISCOVERED");

const first = await open();
await first.heard(1);
await first.say("I want to change our meeting.");
await first.heard(2);
await first.say("Yes my umbrella is in the car.");
await first.heard(3);
await first.say("We should postpone it.");
await first.heard(4);
await until("postpone to be recalled", async () =>
  (await states(ana)).includes("postpone=REINFORCED"),
);
check(
  (await states(ana)) === "postpone=REINFORCED umbrella=DISCOVERED",
  `after practice usr_ana has: ${await states(ana)}`,
);
console.log("ok: said unprompted, postpone=REINFORCED; repeated after Ignis, umbrella unchanged");
await until("learning_event.updated", () =>
  first.events.some((event) => event.type === "learning_event.updated"),
);
check((await states(ben)) === "", "usr_ben sees words");
console.log("ok: usr_ben sees none of it");

// One live practice per person: a new one ends the old, and starts at once.
const second = await open();
await until("the first practice to stop", first.stopped);
await second.heard(1);
const stop = await request(`${api}/sessions/${second.session_id}/stop`, ana, {});
check(stop.status === 204, `stop answered ${stop.status}`);
await until("the second practice to stop", second.stopped);
const third = await open();
await third.heard(1);
third.socket.send(JSON.stringify({ type: "session.stop", reason: "user" }));
await until("the third practice to stop", third.stopped);
console.log("ok: one live practice at a time; HTTP and socket stop end it");
process.exit(0);
