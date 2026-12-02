// Guests (D-054) through the gateway against a real Postgres: any member adds one on any domain,
// and a guest is refused everything not made for them. Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { validateGuestCreated } from "@ignis/contracts";
import { GUESTS_PER_PERSON } from "../src/gateway/company.ts";
import { newUuid, type Scope } from "../src/storage/index.ts";
import { createGuestsDb, enabled, person, query } from "./guests-helpers.ts";

describe.skipIf(!enabled)("guests", () => {
  const ctx = createGuestsDb("core");
  let guest: Scope;

  beforeAll(() => ctx.init());
  afterAll(() => ctx.cleanup());

  it("are added by any member, on any domain", async () => {
    const made = await ctx.call("POST", "/company/guests", ctx.member, person("Gil@Outside.test"));
    expect(made.status).toBe(201);
    expect(validateGuestCreated(made.body)).toBe(true);
    guest = { company_id: ctx.admin.company_id, user_id: made.body.user_id };
    expect(await ctx.storage.forCompany(guest).account()).toMatchObject({
      role: "guest",
      email: "gil@outside.test",
      status: "active",
    });
    // An address in use, a guest's or a member's: the same reply, and nothing made (D-066).
    for (const taken of ["gil@outside.test", "boss@acme.test"]) {
      const again = await ctx.call("POST", "/company/guests", ctx.member, person(taken));
      expect(again.status).toBe(201);
      expect(Object.keys(again.body)).toEqual(Object.keys(made.body));
      expect(validateGuestCreated(again.body)).toBe(true);
      expect(await ctx.storage.forCompany(ctx.member).colleagues([again.body.user_id])).toEqual([]);
    }
    expect(await ctx.storage.forCompany(ctx.admin).account()).toMatchObject({ role: "admin" });
    expect(
      (await ctx.call("POST", "/company/guests", ctx.member, person("not an address"))).status,
    ).toBe(422);
    // A member address outside the domains is still only the operator's to add (D-047).
    const body = { ...person("x@outside.test"), role: "member" };
    expect((await ctx.call("POST", "/company/members", ctx.admin, body)).status).toBe(422);
  });

  it("are refused every other route", async () => {
    const id = newUuid();
    const routes: [string, string, unknown?][] = [
      ["PATCH", "/me", { display_name: "x" }],
      ["GET", "/me/words"],
      ["GET", "/me/reports"],
      ["GET", `/me/reports/${id}`],
      ["GET", "/me/digest?week=2026-W47"],
      ["GET", "/me/integrations"],
      ["POST", "/me/integrations/google/connect"],
      ["DELETE", "/me/integrations/google"],
      ["GET", "/company/members"],
      ["POST", "/company/members", { ...person("y@acme.test"), role: "member" }],
      ["PATCH", `/company/members/${id}`, { status: "deactivated" }],
      ["POST", "/company/guests", person("z@outside.test")],
      ["GET", "/company/settings"],
      ["PUT", "/company/settings", {}],
      ["GET", "/company/terms"],
      ["POST", "/company/terms", {}],
      ["POST", `/company/terms/${id}/approve`],
      ["GET", "/integrations"],
      ["POST", "/integrations/slack/connect"],
      ["DELETE", "/integrations/slack"],
      ["GET", "/rooms"],
      ["POST", "/rooms", { name: "x" }],
      ["PATCH", `/rooms/${id}`, {}],
      ["POST", "/devices/room/pair", { room_id: id, pairing_code: "x" }],
      ["DELETE", `/devices/${id}`],
      ["POST", "/rooms/ABCD/join", {}],
      ["POST", "/sessions"],
      ["POST", `/sessions/${id}/stop`],
    ];
    for (const [method, path, body] of routes) {
      const { status } = await ctx.call(method, path, guest, body);
      expect([method, path, status]).toEqual([method, path, 401]);
    }
    // Only who they are.
    expect((await ctx.call("GET", "/me", guest)).body).toMatchObject({ role: "guest" });
  });

  it("are refused by the database too, and are nobody's colleague", async () => {
    const repo = ctx.storage.forCompany(guest);
    expect(await repo.approvedTerms()).toEqual([]);
    await expect(
      repo.meetingFor({ calendar_event_id: null, profile: "team", language_pair: "en__pt-BR" }),
    ).rejects.toThrow();
    await expect(repo.addGuest(person("w@outside.test"))).rejects.toThrow("not allowed");
    expect(
      await ctx.storage.forCompany(ctx.member).colleaguesByEmail(["gil@outside.test"]),
    ).toEqual([]);
    expect(await ctx.storage.forCompany(ctx.member).colleagues([guest.user_id])).toEqual([]);
  });

  it("have sentences and cards kept at most 30 days (D-015)", async () => {
    const retention = (days: number) =>
      query(
        ctx.urlFor(ctx.database),
        `UPDATE companies SET settings = settings || '{"retention_days": ${days}}'`,
      );
    await ctx.storage.forVoice(guest).consent("v1");
    await ctx.storage.forVoice(ctx.member).consent("v1");
    /** The days a recognised sentence and a card of this person are kept; null when not stored. */
    const kept = async (who: Scope) => {
      const repo = ctx.storage.forUser(who);
      const [segment_id, session_id, intervention_id] = [newUuid(), newUuid(), newUuid()];
      const now = Date.now();
      const sentence = await repo.saveSentence(session_id, {
        segment_id,
        source: "system",
        recognised: true,
        user_id: who.user_id,
        text: "I need to adiar.",
        language: "en",
        started_at: now - 1000,
        ended_at: now,
        asr_confidence: 0.9,
      });
      const card = await repo.saveIntervention({
        intervention_id,
        session_id,
        segment_id,
        kind: "word_hint",
        signal: "code_switch",
        target_user_id: who.user_id,
        expression: "postpone",
        meaning: "adiar",
        plain: null,
        card: null,
        tier: 1,
        latency_ms: 5,
        shown: true,
        dropped_reason: null,
        created_at: new Date(now).toISOString(),
      });
      if (sentence === "not_stored" && card === "not_stored") return null;
      const found = await query(
        ctx.urlFor(ctx.database),
        `SELECT round(extract(epoch FROM u.expires_at - u.ended_at) / 86400)::int AS sentence,
                round(extract(epoch FROM i.expires_at - i.created_at) / 86400)::int AS card
           FROM utterances u JOIN interventions i ON i.segment_id = u.id
          WHERE u.id = '${segment_id}'`,
      );
      return found.rows[0];
    };
    await retention(90);
    expect(await kept(guest)).toEqual({ sentence: 30, card: 30 });
    expect(await kept(ctx.member)).toEqual({ sentence: 90, card: 90 });
    // A shorter company setting still wins.
    await retention(10);
    expect(await kept(guest)).toEqual({ sentence: 10, card: 10 });
    await retention(0);
    expect(await kept(guest)).toBeNull();
    await retention(30);
  });

  it("do not become members on an outside address", async () => {
    const changed = await ctx.call("PATCH", `/company/members/${guest.user_id}`, ctx.admin, {
      role: "member",
    });
    expect(changed.status).toBe(422);
  });

  it("are limited per person", async () => {
    let last = 0;
    for (let i = 0; i <= GUESTS_PER_PERSON; i++)
      last = (await ctx.call("POST", "/company/guests", ctx.admin, person(`g${i}@outside.test`)))
        .status;
    expect(last).toBe(429);
  });
});
