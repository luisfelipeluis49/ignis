// The slow path's queue (AGENTS.md 9.1): one Valkey stream from the gateway to the workers, and one
// channel back for what a person's open sockets should hear.
//
// Entries carry what the session's user said. Other people's sentences are never in them: the
// gateway keeps those in memory and sends only what the learning rules concluded (8.4). An entry
// is deleted as soon as it is done (XACK, XDEL). One that keeps failing leaves a dead letter of
// ids and a code, never its content. Nothing here is logged but ids, counts and codes.
import type { Language, LearningEvent, ReportWordNeeded, SessionMode } from "@ignis/contracts";
import { Redis } from "iovalkey";
import type { Intervention } from "../intelligence/types.ts";
import { errorCode, type Log } from "../log.ts";
import type { LearningProposal } from "../memory/types.ts";
import type { ReportOwnSentence } from "../models/types.ts";
import type { Scope } from "../storage/db.ts";
import type { Spoken } from "../storage/privacy.ts";
import type { SentenceToStore } from "../storage/repository.ts";

interface Base {
  /** From the verified token. */
  scope: Scope;
  session_id: string;
}

export type Job =
  /**
   * One final sentence of the user's own voice: their microphone or seat, or recognised as theirs
   * with their consent (D-056). Idempotent by its segment_id.
   */
  | (Base & { type: "sentence"; sentence: SentenceToStore })
  /**
   * Somebody on the session's call audio spoke: for a marker in the shared transcript (D-069).
   * Never their words.
   */
  | (Base & { type: "other_spoke"; spoken: Spoken })
  /** One record of a card, shown or dropped. */
  | (Base & { type: "intervention"; intervention: Intervention })
  /** `heard` pairs a segment id with the words a hint answered there, never the whole sentence. */
  | (Base & { type: "learning"; proposals: LearningProposal[]; heard: [string, string][] })
  /** After stop. It carries all the report needs, so it works with a retention of 0 days. */
  | (Base & {
      type: "stopped";
      mode: SessionMode;
      learning_language: Language;
      native_language: Language;
      proposals: LearningProposal[];
      heard: [string, string][];
      /** False: the report keeps no word of what was said (D-085). */
      quotes: boolean;
      sentences: ReportOwnSentence[];
      words_needed: ReportWordNeeded[];
    });

export type Notification = Scope &
  (
    | { type: "learning_event.updated"; payload: LearningEvent }
    | { type: "report.ready"; payload: { report_id: string; session_id: string } }
  );

export interface QueueNames {
  stream: string;
  dead: string;
  channel: string;
}

export const queueNames = (prefix = "ignis"): QueueNames => ({
  stream: `${prefix}:turns`,
  dead: `${prefix}:turns:dead`,
  channel: `${prefix}:notify`,
});

const GROUP = "workers";
/** Entries nobody took are dropped after a day, so that text cannot pile up. */
const MAX_AGE_MS = 24 * 3600_000;
const MAX_DELIVERIES = 5;
/** Longer than the longest job: a report may take 60 s. */
const RETRY_AFTER_MS = 120_000;
const MAX_IN_FLIGHT = 16;

function client(url: string, log: Log): Redis {
  const redis = new Redis(url, { maxRetriesPerRequest: 2 });
  let reported = false;
  // Without a listener the event would print its message.
  redis.on("error", (error: unknown) => {
    if (!reported) log("queue_error", { code: errorCode(error) });
    reported = true;
  });
  redis.on("ready", () => {
    reported = false;
  });
  return redis;
}

const SCAN = 500;

/**
 * Deletes the person's entries still in the stream, with what they carry (D-073), and returns the
 * sessions they were of. A worker that is already on one writes nothing of it (0018).
 */
export async function dropQueued(
  redis: Redis,
  { company_id, user_id }: Scope,
  names = queueNames(),
): Promise<string[]> {
  const sessions = new Set<string>();
  let from = "-";
  for (;;) {
    const entries = (await redis.xrange(names.stream, from, "+", "COUNT", SCAN)) as Entry[];
    const theirs: string[] = [];
    for (const [id, fields] of entries) {
      let job: Job;
      try {
        job = JSON.parse(fields?.[1] ?? "") as Job;
      } catch {
        continue;
      }
      if (job.scope.company_id !== company_id || job.scope.user_id !== user_id) continue;
      sessions.add(job.session_id);
      theirs.push(id);
    }
    if (theirs.length) {
      await redis.xack(names.stream, GROUP, ...theirs);
      await redis.xdel(names.stream, ...theirs);
    }
    const last = entries.at(-1);
    if (entries.length < SCAN || !last) return [...sessions];
    from = `(${last[0]}`;
  }
}

export interface Publisher {
  publish(job: Job): Promise<void>;
  /** Calls `deliver` for every notification until `close`. */
  subscribe(deliver: (notification: Notification) => void): Promise<void>;
  close(): Promise<void>;
}

/** The gateway's side. */
export function createPublisher(redisUrl: string, log: Log, names = queueNames()): Publisher {
  const redis = client(redisUrl, log);
  let listener: Redis | undefined;
  return {
    async publish(job) {
      const oldest = `${Date.now() - MAX_AGE_MS}`;
      await redis.xadd(names.stream, "MINID", "~", oldest, "*", "job", JSON.stringify(job));
    },
    async subscribe(deliver) {
      // A subscribed connection can do nothing else.
      listener = client(redisUrl, log);
      listener.on("message", (_channel: string, message: string) => {
        try {
          deliver(JSON.parse(message) as Notification);
        } catch (error) {
          log("notify_failed", { code: errorCode(error) });
        }
      });
      await listener.subscribe(names.channel);
    },
    async close() {
      listener?.disconnect();
      await redis.quit().catch(() => redis.disconnect());
    },
  };
}

export type Notify = (notification: Notification) => Promise<void>;

export interface Consumer {
  close(): Promise<void>;
}

type Entry = [id: string, fields: string[] | null];

/** The workers' side. Jobs run side by side; each must be safe to run again. */
export function startConsumer(options: {
  redisUrl: string;
  log: Log;
  handle(job: Job, notify: Notify): Promise<void>;
  names?: QueueNames;
  retryAfterMs?: number;
}): Consumer {
  const { redisUrl, log, handle } = options;
  const names = options.names ?? queueNames();
  const retryAfter = options.retryAfterMs ?? RETRY_AFTER_MS;
  const redis = client(redisUrl, log);
  // Blocking reads hold their connection.
  const reader = client(redisUrl, log);
  const consumer = `worker-${crypto.randomUUID()}`;
  const running = new Map<string, Promise<void>>();
  let closed = false;

  const notify: Notify = async (notification) => {
    await redis.publish(names.channel, JSON.stringify(notification));
  };

  async function done(id: string): Promise<void> {
    await redis.xack(names.stream, GROUP, id);
    await redis.xdel(names.stream, id);
  }

  async function failed(id: string, job: Job | null, code: string): Promise<void> {
    const segment = segmentOf(job);
    const ids = {
      ...(job ? { session_id: job.session_id } : {}),
      ...(segment ? { segment_id: segment } : {}),
    };
    log("job_failed", { ...ids, code });
    const [pending] = (await redis.xpending(names.stream, GROUP, id, id, 1)) as [
      string,
      string,
      number,
      number,
    ][];
    // A job that cannot even be read will never do better.
    if (job && (pending?.[3] ?? 0) < MAX_DELIVERIES) return;
    await redis.xadd(
      names.dead,
      "MAXLEN",
      "~",
      "1000",
      "*",
      "dead",
      JSON.stringify({ type: job?.type, ...ids, code }),
    );
    await done(id);
  }

  async function run(id: string, fields: string[]): Promise<void> {
    let job: Job | null = null;
    try {
      job = JSON.parse(fields[1] ?? "") as Job;
      await handle(job, notify);
      await done(id);
    } catch (error) {
      // pg and parse messages can quote what was said: the code only.
      await failed(id, job, errorCode(error));
    }
  }

  function take(entries: Entry[]): void {
    for (const [id, fields] of entries) {
      if (running.has(id) || !fields) continue;
      running.set(
        id,
        run(id, fields)
          .catch((error) => log("queue_error", { code: errorCode(error) }))
          .finally(() => running.delete(id)),
      );
    }
  }

  async function loop(): Promise<void> {
    let ready = false;
    while (!closed) {
      try {
        if (!ready) {
          await redis.xgroup("CREATE", names.stream, GROUP, "0", "MKSTREAM").catch((error) => {
            if (!String(error?.message).startsWith("BUSYGROUP")) throw error;
          });
          ready = true;
        }
        if (running.size >= MAX_IN_FLIGHT) {
          await Promise.race(running.values());
          continue;
        }
        // What failed, or was left by a worker that died, then what is new.
        const [, stale] = (await redis.xautoclaim(
          names.stream,
          GROUP,
          consumer,
          retryAfter,
          "0",
          "COUNT",
          MAX_IN_FLIGHT,
        )) as [string, Entry[]];
        take(stale);
        const read = (await reader.xreadgroup(
          "GROUP",
          GROUP,
          consumer,
          "COUNT",
          MAX_IN_FLIGHT,
          "BLOCK",
          500,
          "STREAMS",
          names.stream,
          ">",
        )) as [string, Entry[]][] | null;
        take(read?.[0]?.[1] ?? []);
      } catch (error) {
        if (closed) break;
        log("queue_error", { code: errorCode(error) });
        // The stream or the group may be gone.
        ready = false;
        await Bun.sleep(1000);
      }
    }
  }

  const looping = loop();

  return {
    async close() {
      closed = true;
      reader.disconnect();
      await looping;
      await Promise.all(running.values());
      await redis.quit().catch(() => redis.disconnect());
    },
  };
}

function segmentOf(job: Job | null): string | undefined {
  if (job?.type === "sentence") return job.sentence.segment_id;
  if (job?.type === "intervention") return job.intervention.segment_id;
  if (job?.type === "other_spoke") return job.spoken.segment_id;
  return job?.type === "learning" ? job.proposals[0]?.segment_id : undefined;
}
