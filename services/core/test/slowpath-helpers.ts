import { expect } from "bun:test";
import {
  type LearningState,
  type ReportsPage,
  validateReportsPage,
  validateWordsPage,
  type WordsPage,
} from "@ignis/contracts";
import { Redis } from "iovalkey";
import pg from "pg";
import { devId } from "../src/dev/ids.ts";
import { createLog } from "../src/log.ts";
import { ScriptedModel } from "../src/models/scripted.ts";
import { newUuid, openStorage, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { seedDev } from "../src/storage/operator.ts";
import {
  type Consumer,
  createPublisher,
  type Job,
  type Publisher,
  queueNames,
  startConsumer,
} from "../src/workers/queue.ts";
import { slowPath } from "../src/workers/slowpath.ts";
import { ANA, Client, eventually, type Gateway, startGateway } from "./helpers.ts";

export const adminUrl = process.env.DATABASE_URL;
export const redisUrl = process.env.REDIS_URL;
export const enabled = Boolean(adminUrl && redisUrl) || process.env.CI === "true";
export const PASSWORD = "ignis_test_only";

export const ADIAR = "I need to adiar my meeting tomorrow.";
export const USED = "Then let us postpone it to Friday.";
export const FILLER = "That is all from my side.";
export const CHUVA = "I forgot my guarda-chuva at the office.";
export const WRONG = "I finish the slides yesterday.";
/** Said by someone else, on system audio: it must go nowhere. */
export const COLLEAGUE = "Quokka zephyr, send me the numbers.";

export const reportModel = () =>
  new ScriptedModel([
    {
      text: WRONG,
      report: {
        answer: {
          better: "I finished the slides yesterday.",
          mistakes: [{ kind: "grammar", topic: "verb_tense", why: "Passado: finished." }],
          went_well: ["Você explicou com clareza."],
          focus_next: "Passado dos verbos.",
        },
      },
    },
  ]);

export async function query(url: string, sql: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await client.query(sql);
  } finally {
    await client.end();
  }
}

export function createSlowPathEnv(tag: string) {
  const suffix = newUuid().replaceAll("-", "").slice(-12);
  const database = `ignis_slow_${tag}_${suffix}`;
  const login = `ignis_slow_${tag}_app_${suffix}`;
  const names = queueNames(`test-${tag}-${suffix}`);

  function urlFor(db: string, user?: string): string {
    const url = new URL(adminUrl as string);
    url.pathname = `/${db}`;
    if (user) {
      url.username = user;
      url.password = PASSWORD;
    }
    return url.toString();
  }

  let storage: Storage;
  let queue: Publisher;
  let consumer: Consumer;
  let gateway: Gateway;
  let redis: Redis;
  const model = reportModel();
  const jobs: Job[] = [];
  const workerLogs: string[] = [];

  async function init() {
    await query(adminUrl as string, `CREATE DATABASE ${database}`);
    await migrate(urlFor(database));
    await seedDev(urlFor(database));
    for (const name of ["usr_boss", "usr_carla", "usr_rec", "usr_win"])
      await query(
        urlFor(database),
        `INSERT INTO users (company_id, id, email, display_name, native_language,
           learning_language, role) VALUES ('${devId("cmp_dev")}', '${devId(name)}',
           '${name}@test.invalid', 'p', 'pt-BR', 'en', 'member')`,
      );
    await query(
      urlFor(database),
      `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
    );
    storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30 });
    const publisher = createPublisher(
      redisUrl as string,
      createLog(() => {}),
      names,
    );
    queue = {
      ...publisher,
      publish(job) {
        jobs.push(job);
        return publisher.publish(job);
      },
    };
    const log = createLog((line) => workerLogs.push(line));
    consumer = startConsumer({
      redisUrl: redisUrl as string,
      log,
      names,
      retryAfterMs: 100,
      handle: slowPath({ storage, model, log }),
    });
    redis = new Redis(redisUrl as string);
    gateway = await startGateway("dev", undefined, { slow: { queue, storage }, pageSize: 1 });
  }

  async function cleanup() {
    await gateway?.close();
    await consumer?.close();
    await queue?.close();
    await storage?.close();
    await redis?.del(names.stream, names.dead);
    redis?.disconnect();
    await query(adminUrl as string, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await query(adminUrl as string, `DROP ROLE IF EXISTS ${login}`);
  }

  /** A started meeting of one user, with a way to say things in it. */
  async function meeting(auth: string, user = ANA) {
    const session = await gateway.createSession(auth);
    const client = await Client.open(session.stream_url, auth);
    await client.start();
    const say = async (text: string, source: "mic" | "system" = "mic") => {
      const body = JSON.stringify({ text, source, speaker_user_id: user });
      await gateway.post(`/v1/dev/sessions/${session.session_id}/say`, auth, body);
      await client.next("transcript.line");
    };
    const stop = () => client.send({ type: "session.stop", reason: "user" });
    return { ...session, client, say, stop };
  }

  async function get<T>(path: string, auth: string): Promise<{ status: number; body: T }> {
    const response = await fetch(`${gateway.base}${path}`, {
      headers: { authorization: `Bearer ${auth}` },
    });
    return { status: response.status, body: (await response.json()) as T };
  }

  /** Every page, checked against the contract. */
  async function words(auth: string, state?: LearningState) {
    const items: WordsPage["items"] = [];
    let cursor: string | null = null;
    do {
      const search = new URLSearchParams(state ? { state } : {});
      if (cursor) search.set("cursor", cursor);
      const { body } = await get<WordsPage>(`/v1/me/words?${search}`, auth);
      expect(validateWordsPage(body)).toBe(true);
      items.push(...body.items);
      cursor = body.next_cursor;
    } while (cursor);
    return items;
  }

  const states = async (auth: string) =>
    Object.fromEntries((await words(auth)).map((w) => [w.expression, w.learning_state]));

  const reports = async (auth: string) => {
    const { body } = await get<ReportsPage>("/v1/me/reports", auth);
    expect(validateReportsPage(body)).toBe(true);
    return body.items;
  };

  const drained = () =>
    eventually(async () => expect(await redis.xlen(names.stream)).toBe(0), 5000);

  return {
    database,
    login,
    names,
    urlFor,
    get storage() {
      return storage;
    },
    get queue() {
      return queue;
    },
    get gateway() {
      return gateway;
    },
    get redis() {
      return redis;
    },
    model,
    jobs,
    workerLogs,
    init,
    cleanup,
    meeting,
    get,
    words,
    states,
    reports,
    drained,
  };
}
