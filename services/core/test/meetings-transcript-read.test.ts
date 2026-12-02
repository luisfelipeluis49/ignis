// Shared transcript reading, culture expressions, spans and cached translations (D-069 to D-072).
// Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  type SharedTranscript,
  validateMeetingsPage,
  validateSharedTranscript,
} from "@ignis/contracts";
import { signToken } from "../src/auth.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import type { PragmaticEntry } from "../src/intelligence/pragmatics.ts";
import type { ModelPort } from "../src/models/types.ts";
import { newUuid, type Scope } from "../src/storage/index.ts";
import { KEY, startGateway } from "./helpers.ts";
import {
  createMeetingsHarness,
  type MeetingsHarness,
  meetingsPgEnabled,
} from "./meetings-helpers.ts";

describe.skipIf(!meetingsPgEnabled)(
  "the shared transcript reading & translations (D-069 to D-072)",
  () => {
    let h: MeetingsHarness;

    beforeAll(async () => {
      h = await createMeetingsHarness("str");
    }, 30_000);

    afterAll(async () => {
      await h?.close();
    });

    it("marks an approved culture expression, and only while it stays approved", async () => {
      const { ana, jobs, storage, queue, consent, meet, setCatalogue } = h;
      jobs.length = 0;
      const entry: PragmaticEntry = {
        id: "test-friday",
        language: "en",
        pattern: "on friday",
        expression: "on Friday",
        intended_meaning: { en: "Often means by the end of Friday." },
        misread_meaning: { en: "It can be read as Friday morning." },
        example: "On Friday.",
        status: "approved",
        reviewed_by: "test data",
        version: 1,
      };
      setCatalogue([entry]);
      await consent(ana, true);
      const meeting = await meet("uid-shared-culture");
      setCatalogue([]);
      const culture = async (pragmatics: PragmaticEntry[]) => {
        const reader = await startGateway("dev", undefined, {
          people: storagePeople(storage, "sa-east-1"),
          slow: { storage, queue },
          pragmatics,
        });
        const auth = signToken({ ...ana, role: "member" }, KEY, "sa-east-1", "dev");
        const response = await fetch(`${reader.base}/v1/meetings/${meeting}/transcript`, {
          headers: { authorization: `Bearer ${auth}` },
        });
        const body = (await response.json()) as SharedTranscript;
        expect(validateSharedTranscript(body)).toBe(true);
        await reader.close();
        return body.lines.flatMap((l) => l.spans).filter((s) => s.kind === "culture");
      };
      expect(await culture([entry])).toMatchObject([
        { meaning: "Often means by the end of Friday.", meaning_language: "en" },
      ]);
      // Taken back, or changed since: the span kept with the line is not answered.
      expect(await culture([])).toEqual([]);
      expect(await culture([{ ...entry, version: 2 }])).toEqual([]);
      await consent(ana, false);
    }, 30_000);

    it("is read only by sharing attendees, with spans and cached translations", async () => {
      const {
        ana,
        ben,
        eve,
        acme,
        gil,
        jobs,
        storage,
        queue,
        consent,
        meet,
        sql,
        urlFor,
        database,
      } = h;
      jobs.length = 0;
      const asked: string[] = [];
      const reader = await startGateway("dev", undefined, {
        people: storagePeople(storage, "sa-east-1"),
        slow: { storage, queue },
        model: {
          translate: async ({ text, languages }) => {
            asked.push(text);
            return `[${languages[1]}] ${text}`;
          },
        } as Pick<ModelPort, "translate"> as ModelPort,
      });
      const get = async (who: Scope, path: string) => {
        const auth = signToken({ ...who, role: "member" }, KEY, "sa-east-1", "dev");
        const response = await fetch(`${reader.base}/v1${path}`, {
          headers: { authorization: `Bearer ${auth}` },
        });
        const cache = response.headers.get("cache-control");
        // biome-ignore lint/suspicious/noExplicitAny: validated against the contracts below
        return { status: response.status, cache, body: (await response.json()) as any };
      };
      /** Whose lines have a translation kept. */
      const cached = async (meeting: string) => {
        const rows = await sql(
          urlFor(database),
          `SELECT user_id FROM shared_lines
          WHERE meeting_id = '${meeting}' AND translations <> '{}'`,
        );
        return rows.map((row) => (row as { user_id: string }).user_id);
      };

      await consent(ana, true);
      await consent(ben, true);
      await consent(eve, true);
      await storage.forCompany(acme).addTerm({
        surface: "invoices",
        language: "en",
        kind: "jargon",
        meaning: "os boletos",
        meaning_language: "pt-BR",
        source: "admin",
      });
      const meeting = await meet("uid-shared-read");
      const path = `/meetings/${meeting}/transcript`;
      // A hint of Ana's, in words that appear in no line.
      const [first] = (await get(ana, path)).body.lines;
      await storage.forUser(ana).saveIntervention({
        intervention_id: newUuid(),
        session_id: newUuid(),
        segment_id: first.segment_id,
        kind: "word_hint",
        signal: "trails_off",
        target_user_id: ana.user_id,
        expression: "umbrella",
        meaning: "guarda-chuva",
        plain: null,
        tier: 2,
        latency_ms: 10,
        shown: true,
        dropped_reason: null,
        created_at: new Date().toISOString(),
        card: null,
      });

      const list = await get(ana, "/me/meetings");
      expect(validateMeetingsPage(list.body)).toBe(true);
      expect(list.cache).toBe("no-store");
      const summary = list.body.items.find((m: { meeting_id: string }) => m.meeting_id === meeting);
      expect(summary.title).toBeNull();
      expect(summary.participants.map((p: { display_name: string }) => p.display_name)).toEqual([
        "ana",
        "ben",
      ]);

      const read = await get(ben, path);
      expect([read.status, read.cache]).toEqual([200, "no-store"]);
      expect(validateSharedTranscript(read.body)).toBe(true);
      expect(read.body.lines.map((l: { speaker: { label: string } }) => l.speaker.label)).toEqual([
        "ana",
        "ben",
        "Someone who isn't sharing spoke",
      ]);
      expect(read.body.lines[2]).toMatchObject({ text: "", spans: [], translation: null });
      expect(read.body.lines[0].translation).toBeNull();
      expect(JSON.stringify(read.body)).not.toMatch(/umbrella|guarda-chuva|intervention|word_hint/);
      expect(asked).toEqual([]);

      // Not there, an admin, another company, no such meeting.
      for (const other of [eve, acme, gil]) {
        expect((await get(other, path)).status).toBe(404);
        expect(JSON.stringify((await get(other, "/me/meetings")).body)).not.toContain(meeting);
      }
      expect((await get(ana, `/meetings/${newUuid()}/transcript`)).status).toBe(404);
      expect((await get(ana, "/meetings/x/transcript")).status).toBe(404);
      expect((await get(ana, `${path}?translate=fr`)).status).toBe(400);

      // Translated once, then from the cache; markers are never sent to a model.
      const translated = await get(ana, `${path}?translate=pt-BR`);
      expect(validateSharedTranscript(translated.body)).toBe(true);
      expect(translated.body.lines[0].translation).toBe("[pt-BR] We ship the invoices on Friday.");
      expect(translated.body.lines[2].translation).toBeNull();
      expect(asked.length).toBe(2);
      await get(ben, `${path}?translate=pt-BR`);
      expect(asked.length).toBe(2);
      expect((await cached(meeting)).length).toBe(2);

      // Hover meanings are English, and the translation's language when it is on.
      expect(translated.body.lines[0].spans).toEqual([
        expect.objectContaining({ meaning: "os boletos", meaning_language: "pt-BR" }),
      ]);
      expect((await get(ana, path)).body.lines[0].spans).toEqual([
        expect.objectContaining({ meaning: "os boletos", meaning_language: "pt-BR" }),
      ]);
      const esTranslated = await get(ana, `${path}?translate=es-419`);
      expect(esTranslated.status).toBe(200);
      expect(esTranslated.body.lines[0].translation).toBe(
        "[es-419] We ship the invoices on Friday.",
      );
      await get(ben, `${path}?translate=es-419`);
      expect(asked.length).toBe(4);

      // Over the limit: nothing new is translated; what needs no model is still read.
      const limited = await startGateway("dev", undefined, {
        people: storagePeople(storage, "sa-east-1"),
        slow: { storage, queue },
        model: { translate: async () => "x" } as Pick<ModelPort, "translate"> as ModelPort,
        limiter: { take: async () => false, close: async () => {} },
      });
      const over = async (query: string) =>
        (
          await fetch(`${limited.base}/v1${path}${query}`, {
            headers: {
              authorization: `Bearer ${signToken({ ...ana, role: "member" }, KEY, "sa-east-1", "dev")}`,
            },
          })
        ).status;
      expect(await over("")).toBe(200);
      expect(await over("?translate=pt-BR")).toBe(200);
      await sql(
        urlFor(database),
        `UPDATE shared_lines SET translations = '{}' WHERE meeting_id = '${meeting}'`,
      );
      expect(await over("?translate=pt-BR")).toBe(429);
      await limited.close();
      await get(ana, `${path}?translate=pt-BR`);

      // A reader who does not share reads nothing.
      await consent(ben, false);
      expect((await get(ben, path)).status).toBe(404);
      expect((await get(ben, "/me/meetings")).body.items).toEqual([]);
      // Withdrawing took Ben's line and its translation with it.
      expect(await cached(meeting)).toEqual([ana.user_id]);
      const after = await get(ana, path);
      expect(JSON.stringify(after.body)).not.toContain("budget worry");
      expect(after.body.lines.length).toBe(2);

      // A deleted line goes with its translation; an expired one is not read.
      await sql(
        urlFor(database),
        `DELETE FROM shared_lines WHERE meeting_id = '${meeting}' AND user_id IS NULL`,
      );
      expect((await get(ana, path)).body.lines.length).toBe(1);
      await sql(
        urlFor(database),
        `UPDATE shared_lines SET at = at - interval '31 days',
         expires_at = expires_at - interval '31 days' WHERE meeting_id = '${meeting}'`,
      );
      expect((await get(ana, path)).status).toBe(404);
      await storage.purgeExpired();
      expect(await cached(meeting)).toEqual([]);
      await consent(ana, false);
      await consent(eve, false);
      await reader.close();
    }, 40_000);
  },
);
