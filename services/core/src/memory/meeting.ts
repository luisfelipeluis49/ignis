// Which meeting a person is in (AGENTS.md 9.4, D-039): decided here, from the calendars the
// backend reads, never from what a client says. A client's hint only picks among the events the
// person is invited to.
import { createHash } from "node:crypto";
import type { CalendarEvent, CalendarPort, CalendarProvider } from "../integrations/calendar.ts";
import type { CompanyRepository } from "../storage/index.ts";

/** How far ahead the calendar is read: people join early. Provisional. */
export const LOOK_AHEAD_MS = 15 * 60_000;
/** An event that starts within this counts as being held now. Provisional. */
export const EARLY_MS = 5 * 60_000;

export interface Found {
  event: CalendarEvent;
  /** From the person's own calendar, not only the team's. */
  own: boolean;
}

/** The events around `now` of the person's own calendars and the team's. */
export async function readCalendars(
  repo: Pick<CompanyRepository, "myIntegrations" | "teamCalendars">,
  calendar: CalendarPort,
  now: number,
  failed: (error: unknown) => void,
  lookAhead = LOOK_AHEAD_MS,
): Promise<Found[]> {
  const [mine, team] = await Promise.all([repo.myIntegrations(), repo.teamCalendars()]);
  const connections = [
    ...mine
      .filter((c) => c.status === "connected" && c.external_id && c.provider !== "slack")
      .map((c) => ({ external_id: c.external_id as string, provider: c.provider, own: true })),
    ...team.map((c) => ({ external_id: c.external_id, provider: c.provider, own: false })),
  ];
  const read = await Promise.allSettled(
    connections.map(async ({ external_id, provider, own }) => {
      const events = await calendar.calendarEvents(
        external_id,
        provider as CalendarProvider,
        new Date(now),
        new Date(now + lookAhead),
      );
      return events.map((event) => ({ event, own }));
    }),
  );
  return read.flatMap((result) => {
    if (result.status === "fulfilled") return result.value;
    failed(result.reason);
    return [];
  });
}

/** How far ahead "your next meeting" looks (D-136). */
export const NEXT_MEETING_MS = 24 * 60 * 60_000;

/** Whether the person at `address` is invited to the event and has not declined it. */
function attends({ event, own }: Found, address: string): boolean {
  const invitee = event.invitees.find((i) => i.email === address);
  if (!invitee || invitee.declined) return false;
  return !own || (Boolean(invitee.self) && !event.owner_declined);
}

/** When the person's next meeting starts, epoch milliseconds; one just begun counts. */
export function nextMeetingStart(
  found: readonly Found[],
  email: string,
  now: number,
): number | null {
  const address = email.toLowerCase();
  const starts = found
    .filter((f) => f.event.end > now && f.event.start >= now - EARLY_MS && attends(f, address))
    .map((f) => f.event.start);
  return starts.length ? Math.min(...starts) : null;
}

const occurrence = (event: CalendarEvent) => `${event.uid}|${event.occurrence_start}`;

/**
 * The one event the person at `email` is invited to and holding now; null when there is none, or
 * several and the hint names none of them. In their own calendar the address must also be that
 * calendar's owner: whoever connects some other calendar writes its attendee lists.
 */
export function resolveMeeting(
  found: readonly Found[],
  email: string,
  hint: string | null,
  now: number,
): CalendarEvent | null {
  const address = email.toLowerCase();
  const candidates = new Map<string, CalendarEvent>();
  for (const { event, own } of found) {
    if (event.end <= now || event.start > now + LOOK_AHEAD_MS) continue;
    if (!attends({ event, own }, address)) continue;
    // The same event in two calendars: the first (the person's own) wins.
    if (!candidates.has(occurrence(event))) candidates.set(occurrence(event), event);
  }
  const all = [...candidates.values()];
  if (hint) {
    const named = all.filter((event) => event.event_id === hint || event.uid === hint);
    if (named.length === 1) return named[0] as CalendarEvent;
  }
  const held = all.filter((event) => event.start <= now + EARLY_MS);
  const choice = held.length ? held : all;
  return choice.length === 1 ? (choice[0] as CalendarEvent) : null;
}

/**
 * The grouping key (9.4): iCalUID and occurrence start, hashed with the company, so that no
 * company's key is another's and no organiser's address (iCalUIDs can carry one) is stored.
 */
export function meetingKey(company_id: string, event: CalendarEvent): string {
  return createHash("sha256")
    .update(`${company_id}\n${occurrence(event)}`)
    .digest("hex");
}
