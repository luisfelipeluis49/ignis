// What a meeting session needs besides its audio (AGENTS.md 9.1, 9.4): the meeting from the
// calendar, its row and the context pack. It runs beside the capture, with a time limit, and
// never stops one: without an answer the session goes on alone, knowing its user only.
import type { Profile } from "@ignis/contracts";
import type { CalendarPort } from "../integrations/calendar.ts";
import type { GlossaryTerm, Participant } from "../intelligence/types.ts";
import { errorCode, type Log } from "../log.ts";
import { type Found, meetingKey, readCalendars, resolveMeeting } from "../memory/meeting.ts";
import { compilePack, normalized, type SessionPack } from "../memory/pack.ts";
import type { CompanyRepository, Scope, Storage } from "../storage/index.ts";
import type { ListenerAllowance } from "./listener.ts";
import type { Meetings } from "./meetings.ts";
import { languagePair, type Person } from "./participants.ts";

const CALENDAR_TIMEOUT_MS = 2500;
const PLAN_TIMEOUT_MS = 4000;
/** Calendar answers read when the session was created are good for this long. */
const PREFETCH_TTL_MS = 60_000;
const OFF: ListenerAllowance = { enabled: false, leftSeconds: 0 };

export interface Prefetch {
  at: number;
  events: Promise<Found[]>;
}

export interface Plan extends SessionPack {
  meeting: {
    key: string;
    /** Null when its row could not be written. */
    meeting_id: string | null;
    invitees: ReadonlySet<string>;
    /** What the event names as its rooms and places. */
    places: readonly string[];
  } | null;
  /** The approved terms, to count which were said. */
  terms: { term_id: string; normalized: string }[];
  /** Listener help (F4, D-031, D-042) as the company set it and what is left of this month. */
  listener: ListenerAllowance;
}

export interface PlanRequest extends Scope {
  session_id: string;
  person: Person;
  profile: Profile;
  /** The client's calendar_event_id: a hint only. */
  hint: string | null;
  prefetch: Prefetch | null;
  /** The meeting an earlier start of this session joined, if its row exists. */
  meeting_id: string | null;
}

export interface PlannerDeps {
  storage: Storage;
  calendar: CalendarPort | null;
  log: Log;
  /** Added to every pack's gate entries. */
  extra?: readonly GlossaryTerm[];
  /** The live groups (9.4), asked which meeting row is this person's. */
  meetings: Pick<Meetings, "row">;
}

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("late"), { code: "timeout" })), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

export function createPlanner({ storage, calendar, log, extra, meetings }: PlannerDeps) {
  const failed = (event: string, session_id?: string) => (error: unknown) =>
    log(event, { code: errorCode(error), ...(session_id ? { session_id } : {}) });

  function prefetch(scope: Scope): Prefetch {
    const unread = failed("calendar_failed");
    const events = calendar
      ? within(
          Promise.resolve().then(() =>
            readCalendars(storage.forCompany(scope), calendar, Date.now(), unread),
          ),
          CALENDAR_TIMEOUT_MS,
        ).catch((error) => {
          unread(error);
          return [];
        })
      : Promise.resolve([]);
    return { at: Date.now(), events };
  }

  async function allowance(repo: CompanyRepository): Promise<ListenerAllowance> {
    const settings = await repo.settings();
    if (!settings.listener_help_enabled) return OFF;
    const cap = settings.listener_help_hours_cap;
    if (cap === null) return { enabled: true, leftSeconds: null };
    return { enabled: true, leftSeconds: cap * 3600 - (await repo.listenerSeconds()) };
  }

  async function build(request: PlanRequest): Promise<Plan> {
    const { company_id, user_id, session_id, person, profile, hint } = request;
    const scope = { company_id, user_id };
    const repo = storage.forCompany(scope);
    const early = request.prefetch;
    const read = early && Date.now() - early.at < PREFETCH_TTL_MS ? early : prefetch(scope);
    const [found, terms, uses, cards] = await Promise.all([
      read.events,
      repo.approvedTerms(),
      repo.termUses(),
      storage.forUser(scope).cards(),
    ]);
    const event = resolveMeeting(found, person.email ?? "", hint, Date.now());
    const addresses = event?.invitees.map((i) => i.email) ?? [];
    const colleagues = addresses.length ? await repo.colleaguesByEmail(addresses) : [];
    const participants: Participant[] = [
      {
        user_id,
        display_name: person.display_name,
        native_language: person.native_language,
        learning_language: person.learning_language,
        on_ignis: true,
      },
      // On Ignis only once their own session joins.
      ...colleagues
        .filter((c) => c.user_id !== user_id)
        .map(({ email: _email, ...c }) => ({ ...c, on_ignis: false })),
    ];
    let meeting: Plan["meeting"] = null;
    if (event) {
      const key = meetingKey(company_id, event);
      const invitees: ReadonlySet<string> = new Set(addresses);
      const email = person.email?.toLowerCase() ?? "";
      const live = await meetings.row({ company_id, key, user_id, email, invitees });
      // Never the row of a live group that does not list this person: one of their own.
      const meeting_id =
        request.meeting_id ??
        live ??
        (await repo
          .meetingFor({
            calendar_event_id: live === null ? null : key,
            profile,
            language_pair: languagePair(person.native_language, person.learning_language),
          })
          .catch((error) => {
            failed("meeting_unrecorded", session_id)(error);
            return null;
          }));
      meeting = { key, meeting_id, invitees, places: event.places ?? [] };
    }
    const compiled = compilePack({
      company_id,
      session_id,
      participants,
      terms,
      uses,
      title: event?.title ?? null,
      cards,
      ...(extra ? { extra } : {}),
    });
    return {
      ...compiled,
      listener: await allowance(repo).catch((error) => {
        // Without an answer listener help is off, and the rest of the plan stands.
        failed("listener_unread", session_id)(error);
        return OFF;
      }),
      meeting,
      terms: terms.map((t) => ({ term_id: t.term_id, normalized: normalized(t.surface) })),
    };
  }

  return {
    prefetch,
    /** Null when it could not be made in time: never an error. */
    plan: (request: PlanRequest): Promise<Plan | null> =>
      within(
        Promise.resolve().then(() => build(request)),
        PLAN_TIMEOUT_MS,
      ).catch((error) => {
        failed("pack_failed", request.session_id)(error);
        return null;
      }),
  };
}

export type Planner = ReturnType<typeof createPlanner>;
