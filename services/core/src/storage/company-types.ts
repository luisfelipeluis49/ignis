// Types, interface, and retention defaults for the company-side repository (AGENTS.md 11.1, 11.2).
import type {
  CompanySettings,
  GuestCreateRequest,
  Integration,
  IntegrationProvider,
  Me,
  Member,
  MemberCreateRequest,
  MembersPage,
  MemberUpdateRequest,
  MeUpdateRequest,
  PersonalIntegrationProvider,
  Term,
  TermCreateRequest,
  TermStatus,
  TermsPage,
} from "@ignis/contracts";

export type CompanyPlan = "pilot" | "team" | "enterprise";
export type TermSource = "admin" | "csv" | "slack";

/** The person of the scope. Check `status` on every request: a deactivated one is still read. */
export type Account = Omit<Me, "notice_required"> & { status: Member["status"] };

export interface PageRequest {
  /** `next_cursor` of the page before. */
  cursor?: string | null;
  limit?: number;
}

export interface NewTerm extends TermCreateRequest {
  /** "admin" and "csv" terms are approved at once; "slack" ones are proposed (D-043). */
  source: TermSource;
}

/** What a meeting needs to know of another person (9.1). */
export type Colleague = Pick<
  Me,
  "user_id" | "display_name" | "native_language" | "learning_language"
>;

export interface CompanyIntegration extends Integration {
  /** Our id of the connection: what the integration service sends back in its webhook. */
  integration_id: string;
  external_id: string | null;
}

export interface CompanyRepository {
  /** Null when the scope's user is not in the scope's company. */
  account(): Promise<Account | null>;
  updateAccount(change: MeUpdateRequest): Promise<Account | null>;
  /** The company's plan and name. */
  company(): Promise<{ name: string; plan: CompanyPlan; region: string }>;
  /** Admin. Active people who are not guests (D-136). */
  seatsUsed(): Promise<number>;
  /** With the defaults for what was never set. */
  settings(): Promise<CompanySettings>;
  /** Admin. */
  saveSettings(settings: CompanySettings): Promise<CompanySettings>;

  /** Anyone: those of `user_ids` who are active people of the company. */
  colleagues(user_ids: readonly string[]): Promise<Colleague[]>;

  /** Anyone: those of `emails` that are active people of the company. */
  colleaguesByEmail(emails: readonly string[]): Promise<(Colleague & { email: string })[]>;
  /** Anyone: how often each term was said, by term id. */
  termUses(): Promise<Map<string, number>>;
  /** Anyone: each of these terms was said once more. No person is recorded. */
  countTerms(term_ids: readonly string[]): Promise<void>;
  endMeeting(meeting_id: string): Promise<void>;

  /** Admin. Oldest first. */
  members(page?: PageRequest): Promise<MembersPage>;
  /**
   * Admin. `domain_not_allowed` outside the company's domains (D-047); `email_taken` when any
   * company has the email (D-041).
   */
  /** `released` is told how many guest accounts gave way (D-066), once that is committed. */
  addMember(member: MemberCreateRequest, released?: (count: number) => void): Promise<Member>;
  /** Anyone but a guest (D-054), any domain. `email_taken` when any company has the email. */
  addGuest(guest: GuestCreateRequest): Promise<{ user_id: string }>;
  /** Admin. Null when the company has no such member; `last_admin` for the last one (D-043). */
  updateMember(user_id: string, change: MemberUpdateRequest): Promise<Member | null>;

  /** Admin. Oldest first. */
  terms(filter?: PageRequest & { status?: TermStatus }): Promise<TermsPage>;
  /** Anyone: what the system recognises and explains with. Oldest first. */
  approvedTerms(): Promise<Term[]>;
  /** Admin. `term_exists` when the company has the same words in the same language. */
  addTerm(term: NewTerm): Promise<Term>;
  /**
   * Admin. The one audit entry of a whole import, whose terms add none themselves. Slack's is the
   * system's.
   */
  recordTermImport(done: {
    source: "csv" | "slack";
    imported: number;
    skipped: number;
  }): Promise<void>;
  /** Admin: approve or reject. Null when the company has no such term. */
  setTermStatus(term_id: string, status: "approved" | "rejected"): Promise<Term | null>;

  /** Admin: the company's connections. */
  companyIntegrations(): Promise<CompanyIntegration[]>;
  /** The person's own calendar connections. */
  myIntegrations(): Promise<CompanyIntegration[]>;
  /** Anyone: the team's connected shared calendars (D-039). */
  teamCalendars(): Promise<{ integration_id: string; provider: string; external_id: string }[]>;
  /**
   * Makes the connection pending (again) and returns its id. `"company"` is admin only, and its
   * calendars are for Enterprise only (D-039); `"me"` takes a calendar provider.
   */
  startIntegration(owner: "company", provider: IntegrationProvider): Promise<string>;
  startIntegration(owner: "me", provider: PersonalIntegrationProvider): Promise<string>;
  /** False when there was none. `"company"` is admin only. */
  removeIntegration(owner: "company" | "me", provider: IntegrationProvider): Promise<boolean>;

  /** The meeting of this calendar key (9.4), made once; without a key, always a new one. */
  meetingFor(meeting: {
    calendar_event_id: string | null;
    profile: "team" | "boardroom";
    language_pair: string;
  }): Promise<string>;
  /** The person's own session, once. */
  startSession(session: {
    session_id: string;
    meeting_id: string | null;
    mode: "meeting" | "practice";
  }): Promise<void>;
  endSession(session_id: string, stop_reason: string): Promise<void>;

  /** Adds this person's share, `seconds / sharedBy`, of a meeting's listener help (D-042). */
  addListenerTime(time: {
    meeting_id: string;
    seconds: number;
    sharedBy: number;
    at?: Date;
  }): Promise<void>;
  /** The person's seconds of listener help in the UTC calendar month of `at`. */
  listenerSeconds(at?: Date): Promise<number>;
}

/** Months. Another value is Enterprise only (D-096, D-099). */
export const RETENTION_DEFAULTS = { report_retention_months: 12, audit_retention_months: 24 };
export const RETENTION_RANGES = [
  ["report_retention_months", 0, 12],
  ["audit_retention_months", 12, 84],
] as const;

/** Default company settings seeded when no company override is stored yet. */
export const settingsDefaults = (retentionDays: number): CompanySettings => ({
  reports_enabled: true,
  notice_required: false,
  retention_days: retentionDays,
  listener_help_enabled: false,
  listener_help_hours_cap: null,
  ...RETENTION_DEFAULTS,
});
