// The routes of 13.5 that the web app calls. Nothing here logs an address, a token or a body.
import type {
  AuthToken,
  CompanySettings,
  DevicePaired,
  DevicePairRequest,
  GuestCreated,
  GuestCreateRequest,
  IntegrationProvider,
  IntegrationRedirect,
  IntegrationsList,
  Me,
  MeetingSessionCreated,
  Member,
  MemberCreateRequest,
  MembersPage,
  MemberUpdateRequest,
  MeUpdateRequest,
  Room,
  RoomCreateRequest,
  RoomsList,
  RoomUpdateRequest,
  SessionCreated,
  Term,
  TermCreateRequest,
  TermStatus,
  TermsImportResult,
  TermsPage,
  Voiceprint,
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

interface Sent {
  json?: unknown;
  csv?: Blob;
  /** A sign-in request: no token, and a 401 says nothing about the session. */
  anonymous?: boolean;
  /** Gives up on the request. */
  signal?: AbortSignal;
}

export interface ApiOptions {
  base: string;
  session: SessionStore;
  /** The session is no longer accepted. */
  onSignedOut: () => void;
  fetch?: typeof fetch;
}

export function createApi(options: ApiOptions) {
  const { session, onSignedOut } = options;
  const base = `${options.base.replace(/\/+$/, "")}/v1`;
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
      response = await send(`${base}${path}`, {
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
  const integrations = (owner: Owner) => (owner === "me" ? "/me/integrations" : "/integrations");

  return {
    requestLink: (email: string) =>
      call<unknown>("POST", "/auth/magic-link", { json: { email }, anonymous: true }),
    exchange: (token: string) =>
      call<AuthToken>("POST", "/auth/magic-link/exchange", { json: { token }, anonymous: true }),
    me: () => call<Me>("GET", "/me"),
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
      call<MeetingSessionCreated>("POST", `/rooms/${one(code)}/join`, { json: {}, signal }),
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
      call<SessionCreated>("POST", "/me/voiceprint", { json: { consent_text_version } }),
    deleteVoiceprint: () => call<void>("DELETE", "/me/voiceprint"),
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
