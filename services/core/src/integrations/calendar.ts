// Calendars behind a port (AGENTS.md 10.8, D-024, D-039), read through the integration service's
// proxy. Checked on 2026-11-26 against:
//   https://developers.google.com/workspace/calendar/api/v3/reference/events/list and .../events
//     (`attendees[].self` and `organizer.self`: whether it is the calendar this copy of the event
//     appears on; `timeMin` bounds an event's end, `timeMax` its start; every occurrence of a series has the
//     same `iCalUID`, and `originalStartTime` identifies one even when moved)
//   https://learn.microsoft.com/en-us/graph/api/calendar-list-calendarview and
//   https://learn.microsoft.com/en-us/graph/api/resources/event
//     (`iCalUId` differs per occurrence; times are UTC without an offset unless asked otherwise)
//   https://learn.microsoft.com/en-us/graph/api/calendar-get and .../resources/calendar
//     (`GET /me/calendar` needs a Calendars.Read* permission; its `owner` is the user who created
//     or added the calendar. Attendees carry no such mark of their own)
//   https://github.com/NangoHQ/nango/blob/master/packages/providers/providers.yaml
//     (proxy base: www.googleapis.com for google-calendar, graph.microsoft.com for outlook)
// Never called live. Titles and addresses are never logged.

export type CalendarProvider = "google" | "microsoft";

export interface Invitee {
  /** Lower case. */
  email: string;
  declined: boolean;
  /** The owner of the calendar this copy was read from. Absent: not. */
  self?: boolean;
}

/** One occurrence of a timed, not cancelled event. */
export interface CalendarEvent {
  /** The provider's id in this calendar: what a client's hint may name. */
  event_id: string;
  /** iCalUID. */
  uid: string;
  /** The start the series gave this occurrence, ISO 8601 in UTC: the same for every invitee. */
  occurrence_start: string;
  /** Epoch milliseconds. */
  start: number;
  end: number;
  title: string;
  /** The attendees the calendar shows, and the organizer. Rooms are left out. */
  invitees: Invitee[];
  /** The rooms and places the event names (D-060): its location and its booked resources. */
  places?: string[];
  /** The connected calendar's owner declined it. */
  owner_declined: boolean;
}

export interface CalendarPort {
  /** The events of a connection's primary calendar that overlap `from`..`to`. */
  calendarEvents(
    external_id: string,
    provider: CalendarProvider,
    from: Date,
    to: Date,
  ): Promise<CalendarEvent[]>;
}

const MAX_EVENTS = 25;

/** The person's Graph calendar, for the address of its owner. */
export const OWNER_REQUEST = "/v1.0/me/calendar?$select=owner";

/** Lower case; null when the answer does not name one. */
export function parseOwner(answer: unknown): string | null {
  return text(object(object(answer).owner).address).toLowerCase() || null;
}

/** The provider's own path and query. */
export function eventsRequest(provider: CalendarProvider, from: Date, to: Date): string {
  if (provider === "google") {
    const query = new URLSearchParams({
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: String(MAX_EVENTS),
      timeMin: from.toISOString(),
      timeMax: to.toISOString(),
      fields:
        "items(id,iCalUID,status,summary,location,start,end,originalStartTime," +
        "attendees(email,displayName,self,responseStatus,resource),organizer(email,self))",
    });
    return `/calendar/v3/calendars/primary/events?${query}`;
  }
  const query = new URLSearchParams({
    startDateTime: from.toISOString(),
    endDateTime: to.toISOString(),
    $top: String(MAX_EVENTS),
    $select:
      "id,iCalUId,subject,start,end,originalStart,isCancelled,isAllDay,attendees,organizer," +
      "responseStatus,location,locations",
  });
  return `/v1.0/me/calendarView?${query}`;
}

type Fields = Record<string, unknown>;
const object = (value: unknown): Fields => (value ?? {}) as Fields;
const list = (value: unknown): Fields[] => (Array.isArray(value) ? value.map(object) : []);
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** Epoch milliseconds. A time without an offset is UTC, never this machine's zone. */
function utc(value: unknown): number {
  const written = text(value);
  if (!written.includes("T")) return Number.NaN;
  return Date.parse(/(Z|[+-]\d\d:?\d\d)$/i.test(written) ? written : `${written}Z`);
}

const iso = (at: number): string => (Number.isNaN(at) ? "" : new Date(at).toISOString());

function invitees(entries: { email: unknown; declined: boolean; self?: boolean }[]): Invitee[] {
  const found = new Map<string, Invitee>();
  // The attendee entry comes first: the organizer's added one must not undo a decline.
  for (const { email, declined, self } of entries) {
    const address = text(email).toLowerCase();
    if (!address) continue;
    const entry = found.get(address) ?? { email: address, declined };
    if (self) entry.self = true;
    found.set(address, entry);
  }
  return [...found.values()];
}

/** A location lists several places as one line; a resource's name is one. */
const places = (locations: unknown[], resources: unknown[]): string[] =>
  [...locations.flatMap((line) => text(line).split(/[,;]/)), ...resources.map(text)]
    .map((place) => place.trim())
    .filter((place) => place);

function google(item: Fields): CalendarEvent | null {
  if (item.status === "cancelled") return null;
  // All-day events have `date` only.
  const start = utc(object(item.start).dateTime);
  const original = utc(object(item.originalStartTime).dateTime);
  const attendees = list(item.attendees);
  return {
    event_id: text(item.id),
    uid: text(item.iCalUID),
    occurrence_start: iso(Number.isNaN(original) ? start : original),
    start,
    end: utc(object(item.end).dateTime),
    title: text(item.summary),
    invitees: invitees([
      ...attendees
        .filter((a) => a.resource !== true)
        .map((a) => ({
          email: a.email,
          declined: a.responseStatus === "declined",
          self: a.self === true,
        })),
      {
        email: object(item.organizer).email,
        declined: false,
        self: object(item.organizer).self === true,
      },
    ]),
    places: places(
      [item.location],
      attendees
        .filter((a) => a.resource === true && a.responseStatus !== "declined")
        .map((a) => a.displayName),
    ),
    owner_declined: attendees.some((a) => a.self === true && a.responseStatus === "declined"),
  };
}

function microsoft(item: Fields, owner: string | null): CalendarEvent | null {
  if (item.isCancelled === true || item.isAllDay === true) return null;
  const zoned = (value: unknown) => {
    const { dateTime, timeZone } = object(value);
    // UTC is what we get without a Prefer header; anything else we cannot read.
    return timeZone === undefined || timeZone === "UTC" ? utc(dateTime) : Number.NaN;
  };
  const start = zoned(item.start);
  const original = utc(item.originalStart);
  return {
    event_id: text(item.id),
    uid: text(item.iCalUId),
    occurrence_start: iso(Number.isNaN(original) ? start : original),
    start,
    end: zoned(item.end),
    title: text(item.subject),
    invitees: invitees(
      [
        ...list(item.attendees)
          .filter((a) => a.type !== "resource")
          .map((a) => ({
            email: object(a.emailAddress).address,
            declined: object(a.status).response === "declined",
          })),
        { email: object(object(item.organizer).emailAddress).address, declined: false },
      ].map((e) => ({ ...e, self: owner !== null && text(e.email).toLowerCase() === owner })),
    ),
    places: places(
      [item.location, ...list(item.locations)].map((l) => object(l).displayName),
      list(item.attendees)
        .filter((a) => a.type === "resource" && object(a.status).response !== "declined")
        .map((a) => object(a.emailAddress).name),
    ),
    owner_declined: object(item.responseStatus).response === "declined",
  };
}

/** The events of an answer; what cannot be read is left out. */
export function parseEvents(
  provider: CalendarProvider,
  answer: unknown,
  /** Microsoft only: the calendar's owner (parseOwner). */
  owner: string | null = null,
): CalendarEvent[] {
  const items = list(object(answer)[provider === "google" ? "items" : "value"]);
  return items.flatMap((item) => {
    const event = provider === "google" ? google(item) : microsoft(item, owner);
    const usable = event?.uid && event.occurrence_start && Number.isFinite(event.start + event.end);
    return event && usable ? [event] : [];
  });
}
