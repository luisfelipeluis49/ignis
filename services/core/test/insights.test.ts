// The team view (F14, D-074) against a real Postgres: nothing of fewer than three people, in any
// period, and nothing that two answers subtracted from each other could add. Setup as
// company.test.ts. People's rows are written back in time by the database's superuser.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { type CompanyInsights, validateCompanyInsights } from "@ignis/contracts";
import pg from "pg";
import { signToken } from "../src/auth.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { newUuid, openStorage, type Scope, type Storage } from "../src/storage/index.ts";
import { isoWeek } from "../src/storage/insights.ts";
import { migrate } from "../src/storage/migrate.ts";
import { createCompany } from "../src/storage/operator.ts";
import { KEY, startGateway } from "./helpers.ts";

const adminUrl = process.env.DATABASE_URL;
const enabled = Boolean(adminUrl) || process.env.CI === "true";
const suffix = newUuid().replaceAll("-", "").slice(-12);
const database = `ignis_test_in_${suffix}`;
const login = `ignis_test_in_app_${suffix}`;
const PASSWORD = "ignis_test_only";
const DAY_MS = 86_400_000;

function urlFor(db: string, user?: string): string {
  const url = new URL(adminUrl as string);
  url.pathname = `/${db}`;
  if (user) {
    url.username = user;
    url.password = PASSWORD;
  }
  return url.toString();
}

async function query(url: string, sql: string, values: unknown[] = []) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await client.query(sql, values);
  } finally {
    await client.end();
  }
}

/** The Monday of the last week the database counts. */
function lastWeek(): Date {
  const day = new Date(Date.now() - DAY_MS);
  const monday = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate());
  return new Date(monday - (((day.getUTCDay() + 6) % 7) + 7) * DAY_MS);
}

/** Noon on a day of the week `ago` weeks before the last counted one; -1 is the week after it. */
const at = (ago: number, day = 2) =>
  new Date(lastWeek().getTime() + (day - 7 * ago) * DAY_MS + DAY_MS / 2).toISOString();

describe("the ISO week", () => {
  it("names a week by its Monday, across years", () => {
    expect(isoWeek(new Date("2026-11-16T00:00:00Z"))).toBe("2026-W47");
    expect(isoWeek(new Date("2026-12-28T00:00:00Z"))).toBe("2026-W53");
    expect(isoWeek(new Date("2027-01-04T00:00:00Z"))).toBe("2027-W01");
  });
});

describe.skipIf(!enabled)("the team view", () => {
  let storage: Storage;
  let gateway: Awaited<ReturnType<typeof startGateway>>;
  let companies = 0;

  const put = (sql: string, values: unknown[]) => query(urlFor(database), sql, values);

  /** A company with an admin who has no activity, and `count` members and a guest. */
  async function team(count: number) {
    const name = `co${++companies}`;
    const admin = await createCompany(urlFor(database), {
      name,
      plan: "team",
      region: "sa-east-1",
      domains: [`${name}.test`],
      admin: {
        email: `boss@${name}.test`,
        display_name: "Boss",
        native_language: "pt-BR",
        learning_language: "en",
      },
    });
    const people: Scope[] = [];
    for (let i = 0; i < count; i++) {
      const added = await storage.forCompany(admin).addMember({
        email: `p${i}@${name}.test`,
        display_name: `Person ${i}`,
        role: "member",
        native_language: "pt-BR",
        learning_language: "en",
      });
      people.push({ company_id: admin.company_id, user_id: added.user_id });
    }
    return { admin, people };
  }

  /** These people were each in a meeting of their own that week. */
  async function met(people: Scope[], ago: number, meeting: string | null = null) {
    for (const who of people) {
      const id = meeting ?? newUuid();
      await put(
        `INSERT INTO meetings (company_id, id, profile, language_pair)
         VALUES ($1, $2, 'team', 'en|pt-BR') ON CONFLICT DO NOTHING`,
        [who.company_id, id],
      );
      await put(
        `INSERT INTO sessions (company_id, id, meeting_id, user_id, mode, started_at)
         VALUES ($1, $2, $3, $4, 'meeting', $5)`,
        [who.company_id, newUuid(), id, who.user_id, at(ago)],
      );
    }
  }

  async function needed(who: Scope, expression: string, ago: number, meaning = "adiar") {
    await put(
      `INSERT INTO word_moments (company_id, id, user_id, session_id, segment_id, expression,
         expression_key, meaning, language, signal, heard, at)
       VALUES ($1, $2, $3, $4, $5, $6, $6, $7, 'en', 'code_switch', 'a private sentence', $8)`,
      [who.company_id, newUuid(), who.user_id, newUuid(), newUuid(), expression, meaning, at(ago)],
    );
  }

  async function mistaken(who: Scope, topic: string, count: number, ago: number) {
    const mistake = { kind: "grammar", topic, said: "private", better: "private", count };
    await put(
      `INSERT INTO conversation_reports (company_id, id, user_id, session_id, body, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [who.company_id, newUuid(), who.user_id, newUuid(), { mistakes: [mistake] }, at(ago)],
    );
  }

  async function explained(who: Scope, expression: string, ago: number, shown = true) {
    await put(
      `INSERT INTO interventions (company_id, id, session_id, segment_id, kind, signal,
         target_user_id, expression, tier, latency_ms, shown, created_at, expires_at)
       VALUES ($1, $2, $3, $4, 'listener_explain', 'idiom', $5, $6, 2, 100, $7, $8,
         $8::timestamptz + interval '80 days')`,
      [who.company_id, newUuid(), newUuid(), newUuid(), who.user_id, expression, shown, at(ago)],
    );
  }

  async function saved(who: Scope, states: string[], ago: number) {
    const history = states.map((learning_state) => ({ learning_state, at: at(ago) }));
    const word = `w${newUuid()}`;
    await put(
      `INSERT INTO learning_events (company_id, id, user_id, expression, expression_key,
         language, meaning, first_signal, learning_state, state_history, last_moment_at)
       VALUES ($1, $2, $3, $4, $4, 'en', 'm', 'code_switch', $5, $6, $7)`,
      [
        who.company_id,
        newUuid(),
        who.user_id,
        word,
        states.at(-1),
        JSON.stringify(history),
        at(ago),
      ],
    );
  }

  async function ask(who: Scope, path = "") {
    const response = await fetch(`${gateway.base}/v1/company/insights${path}`, {
      headers: {
        authorization: `Bearer ${signToken({ ...who, role: "member" }, KEY, "sa-east-1", "dev")}`,
      },
    });
    return { status: response.status, text: await response.text() };
  }

  async function view(who: Scope, days = 30): Promise<CompanyInsights> {
    const reply = await ask(who, `?days=${days}`);
    expect(reply.status).toBe(200);
    const body = JSON.parse(reply.text) as CompanyInsights;
    expect(validateCompanyInsights(body)).toBe(true);
    return body;
  }

  beforeAll(async () => {
    expect(Boolean(adminUrl), "DATABASE_URL must be set in CI").toBe(true);
    await query(adminUrl as string, `CREATE DATABASE ${database}`);
    await migrate(urlFor(database));
    await query(
      adminUrl as string,
      `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
    );
    storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30, max: 6 });
    gateway = await startGateway("dev", undefined, {
      people: storagePeople(storage, "sa-east-1"),
      slow: {
        storage,
        queue: { publish: async () => {}, subscribe: async () => {}, close: async () => {} },
      },
    });
  }, 60_000);

  afterAll(async () => {
    await gateway?.close();
    await storage?.close();
    if (!adminUrl) return;
    await query(adminUrl, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await query(adminUrl, `DROP ROLE IF EXISTS ${login}`);
  });

  it("counts what three people share, and leaves out what two do", async () => {
    const { admin, people } = await team(5);
    const [a, b, c, d, e] = people as [Scope, Scope, Scope, Scope, Scope];
    const shared = newUuid();
    await met([a, b, c], 0, shared);
    await met([a, d, e], 0);
    for (const who of [a, b, c]) {
      await needed(who, "postpone", 0);
      await mistaken(who, "verb_tense", 2, 0);
      await explained(who, "Circle back", 0);
      await saved(who, ["DISCOVERED", "ASSISTED", "REINFORCED", "USED_INDEPENDENTLY"], 0);
    }
    await needed(a, "postpone", 0);
    for (const who of [a, b]) {
      await needed(who, "umbrella", 0);
      await mistaken(who, "articles", 9, 0);
      await explained(who, "piece of cake", 0);
    }
    // Three times from two people is still two people; a card not shown explained nothing.
    await needed(a, "umbrella", 0);
    await explained(c, "piece of cake", 0, false);

    const body = await view(admin);
    expect(body).toMatchObject({
      min_people: 3,
      suppressed: false,
      active_seats: 5,
      meetings: 4,
      needed_expressions: [
        { expression: "postpone", meaning: "adiar", language: "en", people: 3, times: 4 },
      ],
      mistakes: [{ kind: "grammar", topic: "verb_tense", people: 3, times: 6 }],
      terms_explained: [{ expression: "circle back", people: 3, times: 3 }],
      learning_states: { DISCOVERED: 3, ASSISTED: 3, REINFORCED: 3, USED_INDEPENDENTLY: 3 },
      weekly: [{ week: isoWeek(lastWeek()), meetings: 4, active_seats: 5 }],
    });
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/umbrella|articles|piece of cake|private|Person/);
    for (const who of people) expect(text).not.toContain(who.user_id);
  });

  it("hides everything under three active people, and guests are none", async () => {
    const { admin, people } = await team(2);
    const guest = await storage.forCompany(admin).addGuest({
      email: `guest@elsewhere${companies}.test`,
      display_name: "Guest",
      native_language: "en",
      learning_language: "pt-BR",
    });
    const all = [...people, { company_id: admin.company_id, user_id: guest.user_id }];
    await met(all, 0);
    for (const who of all) {
      await needed(who, "postpone", 0);
      await explained(who, "circle back", 0);
    }
    expect(await view(admin, 90)).toMatchObject({
      suppressed: true,
      active_seats: 0,
      meetings: 0,
      needed_expressions: [],
      mistakes: [],
      terms_explained: [],
      learning_states: null,
      weekly: [],
    });
  });

  it("gives learning states only when each has three people behind it", async () => {
    const { admin, people: all } = await team(5);
    const people = all.slice(0, 3);
    await met(all, 0);
    for (const who of people) await saved(who, ["DISCOVERED", "ASSISTED", "REINFORCED"], 0);
    await saved(people[0] as Scope, ["USED_INDEPENDENTLY"], 0);
    expect((await view(admin)).learning_states).toBeNull();
  });

  it("cannot be made to isolate a person by changing days", async () => {
    const { admin, people } = await team(5);
    const [a, b, c, d, e] = people as [Scope, Scope, Scope, Scope, Scope];
    // Three people needed it last week; one more, alone, six weeks before.
    await met([a, b, c, d, e], 0);
    for (const who of [a, b, c]) await needed(who, "postpone", 0);
    await met([a, b, d], 6);
    await needed(d, "postpone", 6);
    await mistaken(d, "plurals", 4, 6);
    // A week that only one person was in, and a word spread over three weeks, one person each.
    await met([e], 2);
    await needed(e, "postpone", 2);
    for (const [who, ago] of [
      [a, 0],
      [b, 6],
      [c, 9],
    ] as const)
      await needed(who, "umbrella", ago);
    // The week still open: not counted at all.
    await met([a, b, c], -1);
    for (const who of [a, b, c]) await needed(who, "receipt", -1);

    const answers = new Map<string, CompanyInsights>();
    for (let days = 7; days <= 90; days++) {
      const body = await view(admin, days);
      expect(Date.parse(body.to) - Date.parse(body.from)).toBe(Math.floor(days / 7) * 7 * DAY_MS);
      answers.set(JSON.stringify(body.needed_expressions) + body.meetings, body);
      expect(body.needed_expressions).toEqual([
        { expression: "postpone", meaning: "adiar", language: "en", people: 3, times: 3 },
      ]);
      expect(body.mistakes).toEqual([]);
      expect(body.active_seats).toBe(5);
    }
    // Only the meetings of whole weeks of three people or more ever differ: 5, then 8.
    expect([...answers.values()].map((body) => body.meetings)).toEqual([5, 8]);
  });

  it("keeps a counted week as it was, whatever is deleted, added or expired later", async () => {
    const { admin, people } = await team(5);
    const [a, b, c, d, e] = people as [Scope, Scope, Scope, Scope, Scope];
    await met([a, b, c, d, e], 0);
    for (const who of [a, b, c]) {
      await needed(who, "postpone", 0);
      await explained(who, "circle back", 0);
    }
    await storage.purgeExpired(); // the worker counts the week
    const before = await view(admin);
    expect(before.terms_explained).toHaveLength(1);

    await put("DELETE FROM word_moments WHERE user_id = $1", [a.user_id]);
    await put("DELETE FROM interventions WHERE company_id = $1", [admin.company_id]);
    await needed(d, "postpone", 0);
    await storage.purgeExpired();
    expect(await view(admin)).toEqual(before);
  });

  it("hides what covers all, or all but one, of the week's active people (D-086)", async () => {
    // Under five active people no figure at all: totals only.
    const small = await team(4);
    await met(small.people, 0);
    for (const who of small.people.slice(0, 3)) await needed(who, "postpone", 0);
    expect(await view(small.admin)).toMatchObject({
      suppressed: false,
      active_seats: 4,
      meetings: 4,
      needed_expressions: [],
    });

    const { admin, people } = await team(6);
    await met(people, 0);
    await met(people.slice(0, 5), 1);
    const some = (count: number) => people.slice(0, count);
    // Last week, of six: four may show, five and six may not.
    for (const [word, count] of [
      ["four", 4],
      ["five", 5],
      ["six", 6],
    ] as const) {
      for (const who of some(count)) {
        await needed(who, word, 0);
        await explained(who, word, 0);
        await mistaken(who, word === "four" ? "articles" : "plurals", 1, 0);
      }
    }
    for (const who of some(5))
      await saved(who, ["DISCOVERED", "ASSISTED", "REINFORCED", "USED_INDEPENDENTLY"], 0);
    // The week before, of five: three may show, four may not.
    for (const who of some(3)) await needed(who, "three", 1);
    for (const who of some(4)) await needed(who, "five", 1);

    for (let days = 7; days <= 90; days++) {
      const body = await view(admin, days);
      const words = body.needed_expressions.map((n) => [n.expression, n.people, n.times]);
      expect(words).toEqual(
        days < 14
          ? [["four", 4, 4]]
          : [
              ["four", 4, 4],
              ["three", 3, 3],
            ],
      );
      expect(body.terms_explained.map((t) => t.expression)).toEqual(["four"]);
      expect(body.mistakes.map((m) => m.topic)).toEqual(["articles"]);
      expect(body.learning_states).toBeNull();
    }
  });

  it("holds weeks counted before to the same rule (D-086)", async () => {
    const { admin } = await team(0);
    const item = (people: number) => ({ expression: `p${people}`, people, times: people });
    const figures = {
      active_seats: 5,
      meetings: 1,
      needed_expressions: [item(3), item(4), item(5)],
      mistakes: [item(4)],
      terms_explained: [item(3)],
      learning_states: { DISCOVERED: 9 },
    };
    await put("INSERT INTO insight_weeks (company_id, week_start, figures) VALUES ($1, $2, $3)", [
      admin.company_id,
      "2020-01-06",
      figures,
    ]);
    const sql = await Bun.file(
      new URL("../src/storage/migrations/0026_insights_bound.sql", import.meta.url),
    ).text();
    await put(sql.slice(sql.indexOf("UPDATE insight_weeks")), []);
    const kept = await put("SELECT figures FROM insight_weeks WHERE company_id = $1", [
      admin.company_id,
    ]);
    expect(kept.rows[0].figures).toEqual({
      ...figures,
      needed_expressions: [item(3)],
      mistakes: [],
      learning_states: {},
    });
  });

  it("is for the company's admins, from 7 to 90 days, with no team filter", async () => {
    const { admin, people } = await team(3);
    const other = await team(0);
    await met(people, 0);
    for (const who of people) await needed(who, "postpone", 0);
    const member = people[0] as Scope;
    expect((await ask(member)).status).toBe(403);
    for (const bad of ["?days=6", "?days=91", "?days=x", "?days=7.5", "?days="])
      expect((await ask(admin, bad)).status).toBe(400);
    expect((await view(other.admin)).needed_expressions).toEqual([]);
    const plain = (await ask(admin)).text;
    expect((await ask(admin, `?team=x&user_id=${member.user_id}`)).text).toBe(plain);

    // In the database too: no member, and no admin, reads anybody's rows.
    const app = new pg.Client({ connectionString: urlFor(database, login) });
    await app.connect();
    try {
      const as = async (who: Scope, sql: string) => {
        await app.query("SELECT set_config('app.company_id', $1, false)", [who.company_id]);
        await app.query("SELECT set_config('app.user_id', $1, false)", [who.user_id]);
        return app.query(sql);
      };
      expect((await as(member, "SELECT * FROM insight_weeks")).rows).toEqual([]);
      await as(admin, `SELECT set_config('ignis.insights', '${admin.company_id}', false)`);
      expect((await as(admin, "SELECT * FROM word_moments")).rows).toEqual([]);
      for (const sql of [
        "UPDATE insight_weeks SET figures = '{}'",
        "DELETE FROM insight_weeks",
        `SELECT ignis_insight_week('${admin.company_id}', current_date)`,
        `SELECT ignis_freeze_insights('${other.admin.company_id}')`,
      ])
        await expect(as(admin, sql)).rejects.toMatchObject({ code: "42501" });
    } finally {
      await app.end();
    }
  });
});
