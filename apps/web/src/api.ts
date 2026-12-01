// The routes of 13.5 that the web app calls. Nothing here logs an address, a token or a body.
import type {
  AuditAction,
  AuditPage,
  AuthToken,
  CompanyInsights,
  CompanySettings,
  CompanySso,
  DevicePaired,
  DevicePairRequest,
  Digest,
  GuestCreated,
  GuestCreateRequest,
  IntegrationProvider,
  IntegrationRedirect,
  IntegrationsList,
  Job,
  JobAccepted,
  Language,
  LearningState,
  LinesPage,
  Me,
  MeetingSessionCreated,
  MeetingsPage,
  Member,
  MemberCreateRequest,
  MembersPage,
  MemberUpdateRequest,
  MeUpdateRequest,
  PlanSummary,
  Report,
  ReportsPage,
  Room,
  RoomCreateRequest,
  RoomsList,
  RoomUpdateRequest,
  SessionCreated,
  SharedTranscript,
  SharedTranscriptConsent,
  SsoPortalLink,
  SsoStarted,
  Term,
  TermCreateRequest,
  TermStatus,
  TermsImportResult,
  TermsPage,
  Voiceprint,
  WordsPage,
} from "@ignis/contracts";
import type { SessionStore } from "./session.ts";

/** The server's own message is never kept: the app has its own text per code. */
export class ApiError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

/** Whose connections: the company's (admins) or the person's own. */
export type Owner = "company" | "me";

export const MAX_CSV_BYTES = 256 * 1024;

/** The audit log's filters; times are RFC 3339. */
export interface AuditFilter {
  action?: AuditAction;
  from?: string;
  to?: string;
}

interface Sent {
  json?: unknown;
  csv?: Blob;
  /** A sign-in request: no token, and a 401 says nothing about the session. */
  anonymous?: boolean;
  /** Another region's server, for a sign-in request only (D-095). */
  at?: string;
  /** Gives up on the request. */
  signal?: AbortSignal;
  /** The reply is a file, not JSON. */
  file?: boolean;
}

export interface ApiOptions {
  base: string;
  session: SessionStore;
  /** The session is no longer accepted. */
  onSignedOut: () => void;
  fetch?: typeof fetch;
  /** Where a sign-in for this address starts (directory.ts); `base` unless given. */
  serverFor?: (email: string) => Promise<string>;
}

export function createApi(options: ApiOptions) {
  const { session, onSignedOut } = options;
  const v1 = (server: string) => `${server.replace(/\/+$/, "")}/v1`;
  const base = v1(options.base);
  const serverFor = options.serverFor ?? (async () => options.base);
  const send = options.fetch ?? ((input, init) => fetch(input, init));

  async function call<T>(method: string, path: string, sent: Sent = {}): Promise<T> {
    const headers: Record<string, string> = {};
    const token = sent.anonymous ? null : session.token();
    if (token) headers.authorization = `Bearer ${token}`;
    if (sent.json !== undefined) headers["content-type"] = "application/json";
    // Set here: what a browser guesses for a .csv file varies.
    if (sent.csv) headers["content-type"] = "text/csv";
    const body = sent.csv ?? (sent.json === undefined ? undefined : JSON.stringify(sent.json));
    let response: Response;
    try {
      // The token goes to this build's server only: another one never gets it.
      const to = sent.anonymous && sent.at ? v1(sent.at) : base;
      response = await send(`${to}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body }),
        credentials: "omit",
        redirect: "error",
        ...(sent.signal ? { signal: sent.signal } : {}),
      });
    } catch {
      throw new ApiError("server_unreachable");
    }
    if (response.ok) {
      if (sent.file) return (await response.blob()) as T;
      return (response.status === 204 ? undefined : await response.json()) as T;
    }
    // A reply of a request made with an earlier token says nothing about the present one.
    if (response.status === 401 && token && session.token() === token) onSignedOut();
    if (response.status === 413) throw new ApiError("too_large");
    const error = await response.json().catch(() => null);
    throw new ApiError(typeof error?.code === "string" ? error.code : "internal");
  }

  const page = (cursor: string | null, more: Record<string, string> = {}) => {
    const query = new URLSearchParams(cursor ? { ...more, cursor } : more).toString();
    return query ? `?${query}` : "";
  };
  const one = (id: string) => encodeURIComponent(id);
  /** Only what was chosen. */
  const asked = (filter: AuditFilter) =>
    Object.fromEntries(Object.entries(filter).filter(([, value]) => value)) as Record<
      string,
      string
    >;
  const integrations = (owner: Owner) => (owner === "me" ? "/me/integrations" : "/integrations");

  /** A sign-in's first request, at the server of the address's company. */
  const begin = async <T>(path: string, email: string) =>
    call<T>("POST", path, { json: { email }, anonymous: true, at: await serverFor(email) });

  /** The stream socket gets the token: only this server's address is accepted. */
  const ownStream = <T extends { stream_url: string }>(created: T): T => {
    const server = new URL(options.base);
    const scheme = server.protocol === "http:" ? ["ws:", "wss:"] : ["wss:"];
    let stream: URL | null = null;
    try {
      stream = new URL(created.stream_url);
    } catch {}
    if (!stream || stream.host !== server.host || !scheme.includes(stream.protocol)) {
      throw new ApiError("internal");
    }
    return created;
  };

  return {
    requestLink: (email: string) => begin<unknown>("/auth/magic-link", email),
    exchange: (token: string) =>
      call<AuthToken>("POST", "/auth/magic-link/exchange", { json: { token }, anonymous: true }),
    demoSignIn: (email: string, password: string) =>
      call<AuthToken>("POST", "/auth/demo", { json: { email, password }, anonymous: true }),
    ssoStart: (email: string) => begin<SsoStarted>("/auth/sso/start", email),
    ssoExchange: (code: string, state: string, flow_secret: string) =>
      call<AuthToken>("POST", "/auth/sso/exchange", {
        json: { code, state, flow_secret },
        anonymous: true,
      }),
    signOut: () => call<void>("POST", "/auth/sign-out"),
    me: () => call<Me>("GET", "/me"),
    /** The person's own words, reports and digest (13.5). */
    words: (request: { state?: LearningState; cursor?: string } = {}) =>
      call<WordsPage>(
        "GET",
        `/me/words${page(request.cursor ?? null, request.state ? { state: request.state } : {})}`,
      ),
    reports: (request: { cursor?: string } = {}) =>
      call<ReportsPage>("GET", `/me/reports${page(request.cursor ?? null)}`),
    report: (request: { report_id: string }) =>
      call<Report>("GET", `/me/reports/${one(request.report_id)}`),
    digest: () => call<Digest>("GET", "/me/digest"),
    plan: () => call<PlanSummary>("GET", "/company/plan"),
    /** A guest's own kept sentences (D-091). */
    lines: (cursor: string | null) => call<LinesPage>("GET", `/me/lines${page(cursor)}`),
    updateMe: (change: MeUpdateRequest) => call<Me>("PATCH", "/me", { json: change }),
    members: (cursor: string | null) => call<MembersPage>("GET", `/company/members${page(cursor)}`),
    addMember: (member: MemberCreateRequest) =>
      call<Member>("POST", "/company/members", { json: member }),
    updateMember: (id: string, change: MemberUpdateRequest) =>
      call<Member>("PATCH", `/company/members/${one(id)}`, { json: change }),
    terms: (status: TermStatus | null, cursor: string | null) =>
      call<TermsPage>("GET", `/company/terms${page(cursor, status ? { status } : {})}`),
    addTerm: (term: TermCreateRequest) => call<Term>("POST", "/company/terms", { json: term }),
    decideTerm: (id: string, decision: "approve" | "reject") =>
      call<Term>("POST", `/company/terms/${one(id)}/${decision}`),
    importTerms: (csv: Blob) => call<TermsImportResult>("POST", "/company/terms/import", { csv }),
    integrations: (owner: Owner) => call<IntegrationsList>("GET", integrations(owner)),
    connect: (owner: Owner, provider: IntegrationProvider) =>
      call<IntegrationRedirect>("POST", `${integrations(owner)}/${provider}/connect`),
    disconnect: (owner: Owner, provider: IntegrationProvider) =>
      call<void>("DELETE", `${integrations(owner)}/${provider}`),
    /** Held until the room's button lets this phone in, or 30 s (D-067). */
    joinRoom: (code: string, signal: AbortSignal) =>
      call<MeetingSessionCreated>("POST", `/rooms/${one(code)}/join`, { json: {}, signal }).then(
        ownStream,
      ),
    rooms: () => call<RoomsList>("GET", "/rooms"),
    addRoom: (room: RoomCreateRequest) => call<Room>("POST", "/rooms", { json: room }),
    updateRoom: (id: string, change: RoomUpdateRequest) =>
      call<Room>("PATCH", `/rooms/${one(id)}`, { json: change }),
    pairRoom: (pair: DevicePairRequest) =>
      call<DevicePaired>("POST", "/devices/room/pair", { json: pair }),
    revokeDevice: (id: string) => call<void>("DELETE", `/devices/${one(id)}`),
    addGuest: (guest: GuestCreateRequest) =>
      call<GuestCreated>("POST", "/company/guests", { json: guest }),
    voiceprint: () => call<Voiceprint>("GET", "/me/voiceprint"),
    enrolVoice: (consent_text_version: string) =>
      call<SessionCreated>("POST", "/me/voiceprint", { json: { consent_text_version } }).then(
        ownStream,
      ),
    startPractice: () => call<SessionCreated>("POST", "/me/practice", { json: {} }).then(ownStream),
    deleteVoiceprint: () => call<void>("DELETE", "/me/voiceprint"),
    transcriptConsent: () => call<SharedTranscriptConsent>("GET", "/me/consents/shared_transcript"),
    /** `text_version`: the wording the person was shown (D-083). */
    shareTranscript: (granted: boolean, text_version: string) =>
      call<SharedTranscriptConsent>("PUT", "/me/consents/shared_transcript", {
        json: { granted, text_version },
      }),
    meetings: (cursor: string | null) => call<MeetingsPage>("GET", `/me/meetings${page(cursor)}`),
    transcript: (id: string, translate: Language | null) =>
      call<SharedTranscript>(
        "GET",
        `/meetings/${one(id)}/transcript${page(null, translate ? { translate } : {})}`,
      ),
    exportData: () => call<JobAccepted>("POST", "/me/export", { json: {} }),
    deleteData: () => call<JobAccepted>("DELETE", "/me/data", { json: { confirm: "delete" } }),
    deleteMemberData: (id: string) =>
      call<JobAccepted>("POST", `/company/members/${one(id)}/delete-data`, {
        json: { confirm: "delete" },
      }),
    job: (id: string) => call<Job>("GET", `/me/jobs/${one(id)}`),
    insights: (days: number) => call<CompanyInsights>("GET", `/company/insights?days=${days}`),
    audit: (filter: AuditFilter, cursor: string | null) =>
      call<AuditPage>("GET", `/company/audit${page(cursor, asked(filter))}`),
    /** The server's export takes the period only. */
    auditCsv: ({ action: _, ...period }: AuditFilter) =>
      call<Blob>("GET", `/company/audit/export${page(null, asked(period))}`, { file: true }),
    sso: () => call<CompanySso>("GET", "/company/sso"),
    saveSso: (required: boolean) => call<CompanySso>("PUT", "/company/sso", { json: { required } }),
    ssoPortalLink: () => call<SsoPortalLink>("POST", "/company/sso/portal-link", { json: {} }),
    settings: () => call<CompanySettings>("GET", "/company/settings"),
    saveSettings: (settings: CompanySettings) =>
      call<CompanySettings>("PUT", "/company/settings", { json: settings }),
  };
}

export type Api = ReturnType<typeof createApi>;

/** Only an https page (or one on this machine) is followed: never another scheme. */
export function safeRedirect(url: string): string | null {
  try {
    const parsed = new URL(url);
    const local = ["localhost", "127.0.0.1"].includes(parsed.hostname);
    if (parsed.protocol === "https:" || (parsed.protocol === "http:" && local)) return parsed.href;
  } catch {}
  return null;
}
