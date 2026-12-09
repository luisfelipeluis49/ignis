// Calendar readers, meeting resolver, pack store and next meeting (AGENTS.md 9.1, 9.4, D-038, D-039, D-136).
import { describe, expect, it } from "bun:test";
import { Redis } from "iovalkey";
import { type CalendarEvent, eventsRequest, parseEvents } from "../src/integrations/calendar.ts";
import { Nango } from "../src/integrations/nango.ts";
import { meetingKey, nextMeetingStart, resolveMeeting } from "../src/memory/meeting.ts";
import type { SessionPack } from "../src/memory/pack.ts";
import { compilePack, MAX_CARD_KEYTERMS, MAX_KEYTERMS } from "../src/memory/pack.ts";
import { packKey, valkeyPackStore } from "../src/memory/packstore.ts";
import type { WordCard } from "../src/memory/types.ts";
import { newUuid } from "../src/storage/index.ts";
import { event, MINUTE, seenBy } from "./meetings-helpers.ts";

describe("the calendar readers", () => {
  it("reads Google events, keyed by the series' start, without all-day or cancelled ones", () => {
    const at = { dateTime: "2026-11-26T10:00:00-03:00" };
    const item = {
      id: "a_1",
      iCalUID: "u@google.com",
      summary: "Planning",
      start: { dateTime: "2026-11-26T11:00:00-03:00" },
      originalStartTime: at,
      end: { dateTime: "2026-11-26T12:00:00-03:00" },
      attendees: [
        { email: "Ana@Acme.test", self: true, responseStatus: "declined" },
        { email: "room@resource.test", resource: true },
      ],
      organizer: { email: "ben@acme.test" },
    };
    const answer = {
      items: [item, { ...item, status: "cancelled" }, { ...item, start: { date: "2026-11-26" } }],
    };
    const [first, ...rest] = parseEvents("google", answer);
    // The moved all-day one keeps its original start but has no time of day.
    expect(rest).toEqual([]);
    expect(first).toMatchObject({
      uid: "u@google.com",
      occurrence_start: "2026-11-26T13:00:00.000Z",
      owner_declined: true,
      invitees: [
        { email: "ana@acme.test", declined: true, self: true },
        { email: "ben@acme.test", declined: false },
      ],
    });
    const organized = { ...item, attendees: [], organizer: { email: "ana@acme.test", self: true } };
    expect(parseEvents("google", { items: [organized] })[0]?.invitees).toEqual([
      { email: "ana@acme.test", declined: false, self: true },
    ]);
  });

  it("reads Microsoft times without an offset as UTC", () => {
    const item = {
      id: "m1",
      iCalUId: "040000008200E000",
      subject: "Planning",
      start: { dateTime: "2026-11-26T13:00:00.0000000", timeZone: "UTC" },
      end: { dateTime: "2026-11-26T14:00:00.0000000", timeZone: "UTC" },
      attendees: [{ emailAddress: { address: "ana@acme.test" }, status: { response: "none" } }],
      organizer: { emailAddress: { address: "ben@acme.test" } },
    };
    const answer = { value: [item, { ...item, isCancelled: true }, { ...item, isAllDay: true }] };
    const found = parseEvents("microsoft", answer);
    expect(found.length).toBe(1);
    expect(found[0]?.start).toBe(Date.parse("2026-11-26T13:00:00Z"));
    expect(found[0]?.invitees.map((i) => i.email)).toEqual(["ana@acme.test", "ben@acme.test"]);
    // Without the calendar's owner nobody is.
    expect(found[0]?.invitees.some((i) => i.self)).toBe(false);
    const owned = parseEvents("microsoft", answer, "ben@acme.test")[0]?.invitees;
    expect(owned?.filter((i) => i.self).map((i) => i.email)).toEqual(["ben@acme.test"]);
    const booked = parseEvents("google", {
      items: [
        {
          iCalUID: "r@google.com",
          start: { dateTime: "2026-11-26T13:00:00Z" },
          end: { dateTime: "2026-11-26T14:00:00Z" },
          location: "Atlantic, 2nd floor",
          attendees: [
            { email: "r@resource.test", resource: true, displayName: "HQ-Pacific (8)" },
            {
              email: "s@resource.test",
              resource: true,
              displayName: "Indian",
              responseStatus: "declined",
            },
          ],
        },
      ],
    });
    expect(booked[0]?.places).toEqual(["Atlantic", "2nd floor", "HQ-Pacific (8)"]);
    const at = { dateTime: "2026-11-26T13:00:00", timeZone: "UTC" };
    const resource = (name: string, response: string) => ({
      type: "resource",
      emailAddress: { address: `${name}@resource.test`, name },
      status: { response },
    });
    const [graph] = parseEvents("microsoft", {
      value: [
        {
          iCalUId: "m",
          start: at,
          end: { ...at, dateTime: "2026-11-26T14:00:00" },
          location: { displayName: "Atlantic; Pacific" },
          locations: [{ displayName: "Arctic" }],
          attendees: [resource("Indian", "accepted"), resource("Southern", "declined")],
        },
      ],
    });
    expect(graph?.places).toEqual(["Atlantic", "Pacific", "Arctic", "Indian"]);
  });

  it("asks through the integration service's proxy", async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const nango = new Nango({
      secretKey: "k",
      webhookKey: null,
      integrations: { google: "google-calendar", microsoft: "outlook", slack: "slack" },
      fetch: async (url, init) => {
        calls.push({ url, headers: init.headers as Record<string, string> });
        return Response.json({ items: [], value: [] });
      },
    });
    const from = new Date("2026-11-26T10:00:00Z");
    await nango.calendarEvents("conn", "google", from, new Date(from.getTime() + MINUTE));
    await nango.calendarEvents("conn", "microsoft", from, new Date(from.getTime() + MINUTE));
    expect(calls[0]?.url).toStartWith(
      "https://api.nango.dev/proxy/calendar/v3/calendars/primary/events?singleEvents=true",
    );
    expect(calls[1]?.url).toStartWith("https://api.nango.dev/proxy/v1.0/me/calendarView?");
    expect(calls[1]?.headers["provider-config-key"]).toBe("outlook");
    expect(calls[0]?.headers["connection-id"]).toBe("conn");
    expect(calls[2]?.url).toBe("https://api.nango.dev/proxy/v1.0/me/calendar?$select=owner");
    expect(calls.length).toBe(3);
    expect(eventsRequest("google", from, from)).toContain("iCalUID");
  });
});

describe("the resolver", () => {
  const me = "ana@acme.test";
  const own = (e: CalendarEvent) => ({ event: e, own: true });

  it("takes only an event the person is invited to, whatever the hint names", () => {
    const mine = seenBy(event([me]), me);
    const theirs = event(["ben@acme.test"], { event_id: "evt-2", uid: "uid-2" });
    const found = [own(mine), { event: theirs, own: false }];
    expect(resolveMeeting(found, me, "evt-2", Date.now())).toBe(mine);
    expect(resolveMeeting(found, me, "uid-2", Date.now())).toBe(mine);
    expect(resolveMeeting([{ event: theirs, own: false }], me, "evt-2", Date.now())).toBeNull();
    const declined = seenBy(event([me], { owner_declined: true }), me);
    expect(resolveMeeting([own(declined)], me, null, Date.now())).toBeNull();
    const over = seenBy(event([me], { end: Date.now() - 1 }), me);
    expect(resolveMeeting([own(over)], me, null, Date.now())).toBeNull();
  });

  it("takes from a person's own calendar only an event that names its owner as them", () => {
    // A calendar of another address, listing them and a colleague.
    const foreign = seenBy(event([me, "x@else.test", "ben@acme.test"]), "x@else.test");
    expect(resolveMeeting([own(foreign)], me, "evt-1", Date.now())).toBeNull();
    // The team's calendar is not theirs: an invitation is enough.
    expect(resolveMeeting([{ event: foreign, own: false }], me, null, Date.now())).toBe(foreign);
  });

  it("does not guess between two meetings held now, and lets the hint choose", () => {
    const one = seenBy(event([me]), me);
    const two = seenBy(event([me], { event_id: "evt-2", uid: "uid-2" }), me);
    const found = [own(one), own(two)];
    expect(resolveMeeting(found, me, null, Date.now())).toBeNull();
    expect(resolveMeeting(found, me, "evt-2", Date.now())).toBe(two);
    const next = seenBy(event([me], { uid: "uid-3", start: Date.now() + 10 * MINUTE }), me);
    expect(resolveMeeting([own(one), own(next)], me, null, Date.now())).toBe(one);
  });

  it("keys a meeting by company, iCalUID and occurrence", () => {
    const e = event([me]);
    expect(meetingKey("a", e)).toBe(meetingKey("a", { ...e, event_id: "other" }));
    expect(meetingKey("a", e)).not.toBe(meetingKey("b", e));
    expect(meetingKey("a", e)).not.toBe(
      meetingKey("a", { ...e, occurrence_start: "2027-01-01T00:00:00.000Z" }),
    );
  });

  it("gives at most 100 keyterms: the title's and the people, then the most used", () => {
    const terms = Array.from({ length: 150 }, (_, i) => ({
      term_id: `t${i}`,
      surface: i === 149 ? "Zephyr" : `term${i}`,
      language: "en" as const,
      kind: "product" as const,
      status: "approved" as const,
      meaning: "m",
      meaning_language: "en" as const,
      plain: null,
    }));
    const compiled = compilePack({
      company_id: "c",
      session_id: "s",
      participants: [
        {
          user_id: "u",
          display_name: "Ana",
          native_language: "pt-BR",
          learning_language: "en",
          on_ignis: true,
        },
      ],
      terms,
      uses: new Map([["t120", 7]]),
      title: "Roadmap with Zephyr",
      cards: [],
    });
    expect(compiled.keyterms.length).toBe(MAX_KEYTERMS);
    expect(compiled.keyterms.slice(0, 4)).toEqual(["Ignis", "Zephyr", "Ana", "term120"]);
    expect(compiled.pack.terms.length).toBe(150);
  });

  it("includes up to MAX_CARD_KEYTERMS recent single-word card meanings after priority keyterms", () => {
    const card = (id: number, meaning: string | null, minute: number): WordCard => ({
      learning_event_id: `le_${id}`,
      user_id: "u",
      language: "en",
      expression: `expr-${id}`,
      meaning: meaning as unknown as string,
      first_signal: "code_switch",
      learning_state: "DISCOVERED",
      state_history: [
        {
          learning_state: "DISCOVERED",
          at: `2026-11-26T10:${String(minute).padStart(2, "0")}:00Z`,
        },
      ],
      moments: 1,
      moment_segments: [`seg_${id}`],
      last_moment_at: `2026-11-26T10:${String(minute).padStart(2, "0")}:00Z`,
    });
    const terms = Array.from({ length: 120 }, (_, i) => ({
      term_id: `t${i}`,
      surface: i === 119 ? "Zephyr" : `term${i}`,
      language: "en" as const,
      kind: "product" as const,
      status: "approved" as const,
      meaning: "m",
      meaning_language: "en" as const,
      plain: null,
    }));
    const compiled = compilePack({
      company_id: "c",
      session_id: "s",
      participants: [
        {
          user_id: "u",
          display_name: "Ana",
          native_language: "pt-BR",
          learning_language: "en",
          on_ignis: true,
        },
      ],
      terms,
      uses: new Map([["t80", 5]]),
      title: "Roadmap with Zephyr",
      cards: [
        card(1, "antigo", 1),
        card(2, "orçamento", 20),
        card(3, "Orçamento", 19),
        card(4, "linha do tempo", 18),
        card(5, null, 17),
        card(6, "  adiar  ", 16),
        card(7, "ana", 15),
        card(8, "zephyr", 14),
        card(9, "ignis", 13),
        card(10, "pré-venda", 12),
        card(11, "planilha", 11),
        card(12, "desconto", 10),
        card(13, "prazo", 9),
        card(14, "escopo", 8),
        card(15, "entrega", 7),
        card(16, "reunião", 6),
        card(17, "contrato", 5),
        card(18, "proposta", 4),
      ],
    });
    expect(compiled.keyterms.length).toBe(MAX_KEYTERMS);
    expect(compiled.keyterms.slice(0, 3)).toEqual(["Ignis", "Zephyr", "Ana"]);
    const expectedCards = [
      "orçamento",
      "adiar",
      "pré-venda",
      "planilha",
      "desconto",
      "prazo",
      "escopo",
      "entrega",
      "reunião",
      "contrato",
    ];
    expect(expectedCards.length).toBe(MAX_CARD_KEYTERMS);
    expect(compiled.keyterms.slice(3, 3 + MAX_CARD_KEYTERMS)).toEqual(expectedCards);
    expect(compiled.keyterms[3 + MAX_CARD_KEYTERMS]).toBe("term80");
    expect(compiled.keyterms).not.toContain("linha do tempo");
    expect(compiled.keyterms).not.toContain("Orçamento");
    expect(compiled.keyterms).not.toContain("proposta");
    expect(compiled.keyterms).not.toContain("antigo");
  });
});

describe.skipIf(!process.env.REDIS_URL)("the pack store", () => {
  it("keeps a pack under its company and session, for a limited time, until removed", async () => {
    const redisUrl = process.env.REDIS_URL as string;
    const store = valkeyPackStore(redisUrl, () => {});
    const valkey = new Redis(redisUrl);
    const [company, session] = [newUuid(), newUuid()];
    const pack = { keyterms: ["Ignis"], cards: [] } as unknown as SessionPack;
    await store.save(company, session, pack);
    const key = packKey(company, session);
    expect(JSON.parse((await valkey.get(key)) as string)).toEqual(pack);
    expect(await valkey.ttl(key)).toBeGreaterThan(0);
    await store.remove(company, session);
    expect(await valkey.exists(key)).toBe(0);
    await store.close();
    await valkey.quit();
  });
});

describe("the next meeting (D-136)", () => {
  const now = Date.parse("2026-12-02T12:00:00.000Z");
  const at = (minutes: number, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    event_id: `e${minutes}`,
    uid: `u${minutes}`,
    occurrence_start: new Date(now + minutes * 60_000).toISOString(),
    start: now + minutes * 60_000,
    end: now + (minutes + 30) * 60_000,
    title: "x",
    invitees: [{ email: "ana@acme.test", declined: false, self: true }],
    owner_declined: false,
    ...over,
  });
  const next = (events: CalendarEvent[], own = true) =>
    nextMeetingStart(
      events.map((event) => ({ event, own })),
      "Ana@acme.test",
      now,
    );

  it("is the earliest one the person attends, also one just begun", () => {
    expect(next([at(90), at(45)])).toBe(now + 45 * 60_000);
    expect(next([at(-3), at(45)])).toBe(now - 3 * 60_000);
  });

  it("skips what is over, long begun, declined or not theirs", () => {
    expect(next([at(-60), at(-20)])).toBeNull();
    expect(next([at(30, { owner_declined: true })])).toBeNull();
    expect(next([at(30, { invitees: [] })])).toBeNull();
  });
});
