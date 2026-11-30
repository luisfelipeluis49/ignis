import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { generate, outputFile } from "../scripts/generate.js";
import * as contracts from "../src/index.js";

// Copied by hand from AGENTS.md section 13. Deliberately not derived from the schemas or files.
const CLIENT_TYPES = [
  "session.start",
  "session.stop",
  "vad",
  "doa",
  "card.feedback",
  "interrupt",
  "seat.claim",
  "join.accept",
];
const EVENT_TYPES = [
  "session.state",
  "transcript.line",
  "card.shown",
  "card.cleared",
  "suggestion.shown",
  "translation",
  "ignis.speaking",
  "ignis.speaking.ended",
  "learning_event.updated",
  "report.ready",
  "error",
  "seat.state",
  "join.requested",
];

type Json = Record<string, unknown>;
type Path = (string | number)[];
type Case = [string, contracts.Validator<unknown>];

const example = (name: string): Json =>
  JSON.parse(readFileSync(new URL(`../examples/${name}.json`, import.meta.url), "utf8"));

const cases: Case[] = [
  ...CLIENT_TYPES.map((t): Case => [`client/${t}`, contracts.validateClientMessage]),
  ...EVENT_TYPES.map((t): Case => [`events/${t}`, contracts.validateServerEvent]),
  ["card", contracts.validateCard],
  ["learning-event", contracts.validateLearningEvent],
  ["report-body", contracts.validateReportBody],
  ["error-body", contracts.validateErrorBody],
  ["session-created", contracts.validateSessionCreated],
  ["practice-start-request", contracts.validatePracticeStartRequest],
  ["dev-say-request", contracts.validateDevSayRequest],
  ["frame-header", contracts.validateFrameHeader],
  ["words-page", contracts.validateWordsPage],
  ["reports-page", contracts.validateReportsPage],
  ["report", contracts.validateReport],
  ["digest", contracts.validateDigest],
  ["next-meeting", contracts.validateNextMeeting],
  ["plan-summary", contracts.validatePlanSummary],
  ["magic-link-request", contracts.validateMagicLinkRequest],
  ["magic-link-accepted", contracts.validateMagicLinkAccepted],
  ["magic-link-exchange-request", contracts.validateMagicLinkExchangeRequest],
  ["auth-token", contracts.validateAuthToken],
  ["me", contracts.validateMe],
  ["me-update-request", contracts.validateMeUpdateRequest],
  ["member", contracts.validateMember],
  ["members-page", contracts.validateMembersPage],
  ["member-create-request", contracts.validateMemberCreateRequest],
  ["member-update-request", contracts.validateMemberUpdateRequest],
  ["term", contracts.validateTerm],
  ["terms-page", contracts.validateTermsPage],
  ["term-create-request", contracts.validateTermCreateRequest],
  ["terms-import-result", contracts.validateTermsImportResult],
  ["integration-redirect", contracts.validateIntegrationRedirect],
  ["integrations-list", contracts.validateIntegrationsList],
  ["company-settings", contracts.validateCompanySettings],
  ["room-create-request", contracts.validateRoomCreateRequest],
  ["room", contracts.validateRoom],
  ["rooms-list", contracts.validateRoomsList],
  ["room-update-request", contracts.validateRoomUpdateRequest],
  ["device-pair-request", contracts.validateDevicePairRequest],
  ["device-paired", contracts.validateDevicePaired],
  ["device-token-request", contracts.validateDeviceTokenRequest],
  ["device-token", contracts.validateDeviceToken],
  ["device-session-request", contracts.validateDeviceSessionRequest],
  ["room-join-request", contracts.validateRoomJoinRequest],
  ["meeting-session-created", contracts.validateMeetingSessionCreated],
  ["guest-create-request", contracts.validateGuestCreateRequest],
  ["guest-created", contracts.validateGuestCreated],
  ["voiceprint", contracts.validateVoiceprint],
  ["voiceprint-enrol-request", contracts.validateVoiceprintEnrolRequest],
  ["consent-update-request", contracts.validateConsentUpdateRequest],
  ["shared-transcript-consent", contracts.validateSharedTranscriptConsent],
  ["meetings-page", contracts.validateMeetingsPage],
  ["shared-transcript", contracts.validateSharedTranscript],
  ["lines-page", contracts.validateLinesPage],
  ["data-export-request", contracts.validateDataExportRequest],
  ["data-delete-request", contracts.validateDataDeleteRequest],
  ["job-accepted", contracts.validateJobAccepted],
  ["job", contracts.validateJob],
  ["company-insights", contracts.validateCompanyInsights],
  ["audit-page", contracts.validateAuditPage],
  ["sso-start-request", contracts.validateSsoStartRequest],
  ["sso-started", contracts.validateSsoStarted],
  ["sso-exchange-request", contracts.validateSsoExchangeRequest],
  ["company-sso", contracts.validateCompanySso],
  ["company-sso-update-request", contracts.validateCompanySsoUpdateRequest],
  ["sso-portal-link-request", contracts.validateSsoPortalLinkRequest],
  ["sso-portal-link", contracts.validateSsoPortalLink],
  ["directory-entry", contracts.validateDirectoryEntry],
];

// Fields a request may leave out (docs/plans/M6-formats.md).
const OPTIONAL: Record<string, string[]> = {
  "me-update-request": ["display_name", "native_language", "learning_language"],
  "member-create-request": ["team"],
  "member-update-request": ["role", "status"],
  "term-create-request": ["plain"],
  "room-update-request": ["name", "profile", "interpreter_allowed", "greeting_on"],
};

function validatorFor(name: string): contracts.Validator<unknown> {
  const found = cases.find(([n]) => n === name);
  if (!found) throw new Error(`no case named ${name}`);
  return found[1];
}

/** Every path to a plain object inside a value, the value itself included. */
function objectPaths(value: unknown, path: Path = []): Path[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => objectPaths(v, [...path, i]));
  if (value === null || typeof value !== "object") return [];
  return [path, ...Object.entries(value).flatMap(([k, v]) => objectPaths(v, [...path, k]))];
}

function at(source: Json, path: Path): Json {
  let target = source;
  for (const key of path) target = target[key] as Json;
  return target;
}

function edit(source: Json, path: Path, change: (target: Json) => void): Json {
  const copy = structuredClone(source);
  change(at(copy, path));
  return copy;
}

describe("examples", () => {
  it("has one case per example file", () => {
    const dir = new URL("../examples/", import.meta.url);
    const files = readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.slice(0, -".json".length));
    expect(files.sort()).toEqual(cases.map(([name]) => name).sort());
  });

  it.each(cases)("%s validates", (name, validate) => {
    validate(example(name));
    expect(validate.errors).toBeNull();
  });

  it.each(cases)("%s rejects an unknown field in every object", (name, validate) => {
    const source = example(name);
    for (const path of objectPaths(source)) {
      const bad = edit(source, path, (o) => {
        o.not_in_the_contract = 1;
      });
      expect(validate(bad), `extra field at /${path.join("/")}`).toBe(false);
    }
  });

  it.each(cases)("%s rejects a missing field in every object", (name, validate) => {
    const source = example(name);
    for (const path of objectPaths(source)) {
      for (const field of Object.keys(at(source, path))) {
        const bad = edit(source, path, (o) => {
          delete o[field];
        });
        const optional = path.length === 0 && (OPTIONAL[name]?.includes(field) ?? false);
        expect(validate(bad), `without /${[...path, field].join("/")}`).toBe(optional);
      }
    }
  });

  it.each(EVENT_TYPES)("events/%s carries its own type", (type) => {
    expect(example(`events/${type}`).type).toBe(type);
  });

  it.each(CLIENT_TYPES)("client/%s carries its own type", (type) => {
    expect(example(`client/${type}`).type).toBe(type);
  });
});

describe("enums", () => {
  const enumCases: [string, Path][] = [
    ["client/session.start", ["mode"]],
    ["client/session.start", ["profile"]],
    ["client/session.start", ["sources", 0]],
    ["client/vad", ["source"]],
    ["client/card.feedback", ["verdict"]],
    ["client/interrupt", ["type"]],
    ["events/session.state", ["payload", "status"]],
    ["events/session.state", ["payload", "mode"]],
    ["events/session.state", ["payload", "profile"]],
    ["events/transcript.line", ["payload", "language"]],
    ["events/card.shown", ["payload", "kind"]],
    ["events/card.shown", ["payload", "signal"]],
    ["events/card.shown", ["payload", "language"]],
    ["events/card.shown", ["payload", "tier"]],
    ["events/card.shown", ["payload", "meaning_source"]],
    ["events/suggestion.shown", ["payload", "language"]],
    ["events/translation", ["payload", "language"]],
    ["events/ignis.speaking", ["payload", "reason"]],
    ["events/ignis.speaking.ended", ["payload", "reason"]],
    ["events/learning_event.updated", ["payload", "learning_state"]],
    ["events/learning_event.updated", ["payload", "first_signal"]],
    ["events/learning_event.updated", ["payload", "state_history", 0, "learning_state"]],
    ["events/error", ["type"]],
    ["events/error", ["v"]],
    ["report-body", ["my_sentences", 0, "topic"]],
    ["report-body", ["mistakes", 0, "kind"]],
    ["report-body", ["mistakes", 0, "topic"]],
    ["dev-say-request", ["source"]],
    ["frame-header", ["source"]],
    ["words-page", ["items", 0, "learning_state"]],
    ["report", ["body", "mistakes", 0, "kind"]],
    ["digest", ["moved", 0, "language"]],
    ["digest", ["moved", 0, "from"]],
    ["digest", ["moved", 0, "to"]],
    ["me", ["role"]],
    ["me", ["native_language"]],
    ["me-update-request", ["learning_language"]],
    ["member", ["status"]],
    ["member-create-request", ["role"]],
    ["member-update-request", ["status"]],
    ["term", ["kind"]],
    ["term", ["status"]],
    ["term-create-request", ["meaning_language"]],
    ["integrations-list", ["items", 0, "provider"]],
    ["integrations-list", ["items", 0, "status"]],
    ["client/seat.claim", ["type"]],
    ["client/join.accept", ["type"]],
    ["events/seat.state", ["type"]],
    ["events/join.requested", ["type"]],
    ["room", ["profile"]],
    ["rooms-list", ["items", 0, "profile"]],
    ["room-update-request", ["profile"]],
    ["device-session-request", ["mode"]],
    ["meeting-session-created", ["profile"]],
    ["guest-create-request", ["native_language"]],
    ["guest-create-request", ["learning_language"]],
    ["shared-transcript-consent", ["kind"]],
    ["shared-transcript", ["lines", 0, "language"]],
    ["shared-transcript", ["lines", 0, "spans", 0, "kind"]],
    ["shared-transcript", ["lines", 0, "spans", 0, "meaning_language"]],
    ["lines-page", ["items", 0, "language"]],
    ["data-delete-request", ["confirm"]],
    ["job", ["kind"]],
    ["job", ["status"]],
    ["company-insights", ["min_people"]],
    ["company-insights", ["needed_expressions", 0, "language"]],
    ["company-insights", ["mistakes", 0, "kind"]],
    ["company-insights", ["mistakes", 0, "topic"]],
    ["audit-page", ["items", 0, "actor", "kind"]],
    ["audit-page", ["items", 0, "action"]],
    ["company-sso", ["status"]],
  ];

  it.each(enumCases)("%s rejects an unknown value at %j", (name, path) => {
    const key = path.at(-1) as string;
    const bad = edit(example(name), path.slice(0, -1), (o) => {
      expect(o[key]).toBeDefined();
      o[key] = "not_a_value";
    });
    expect(validatorFor(name)(bad)).toBe(false);
  });

  it("rejects a payload that belongs to another event", () => {
    const bad = { ...example("events/card.cleared"), type: "card.shown" };
    expect(contracts.validateServerEvent(bad)).toBe(false);
  });

  it("takes a week such as 2026-W47 only", () => {
    for (const week of ["2026-47", "2026-W00", "2026-W54", "26-W47"]) {
      expect(contracts.validateDigest({ ...example("digest"), week }), week).toBe(false);
    }
  });

  it("allows null for from but not for to", () => {
    const nulled = (key: string) =>
      edit(example("digest"), ["moved", 0], (o) => {
        o[key] = null;
      });
    expect(contracts.validateDigest(nulled("from"))).toBe(true);
    expect(contracts.validateDigest(nulled("to"))).toBe(false);
  });

  it("bounds retention_days and the listener cap, which may be null", () => {
    const settings = (change: Json) =>
      contracts.validateCompanySettings({ ...example("company-settings"), ...change });
    expect(settings({ retention_days: 0, listener_help_hours_cap: null })).toBe(true);
    expect(settings({ retention_days: 91 })).toBe(false);
    expect(settings({ retention_days: -1 })).toBe(false);
    expect(settings({ retention_days: 1.5 })).toBe(false);
    expect(settings({ listener_help_hours_cap: -1 })).toBe(false);
  });

  it("bounds report and audit retention months", () => {
    const settings = (change: Json) =>
      contracts.validateCompanySettings({ ...example("company-settings"), ...change });
    expect(settings({ report_retention_months: 0, audit_retention_months: 12 })).toBe(true);
    expect(settings({ report_retention_months: 12, audit_retention_months: 84 })).toBe(true);
    for (const report_retention_months of [-1, 13, 1.5]) {
      expect(settings({ report_retention_months })).toBe(false);
    }
    for (const audit_retention_months of [11, 85, 24.5]) {
      expect(settings({ audit_retention_months })).toBe(false);
    }
  });

  it("takes a session.start with no sources, as a phone that only listens sends", () => {
    const start = { ...example("client/session.start"), sources: [] };
    expect(contracts.validateClientMessage(start)).toBe(true);
  });

  it("allows null where M7 does", () => {
    const voiceprint = { enrolled: false, consent_at: null, delete_after: null };
    expect(contracts.validateVoiceprint(voiceprint)).toBe(true);
    expect(contracts.validateRoom({ ...example("room"), device_id: null })).toBe(true);
    const unbound = { ...example("events/seat.state"), payload: { bound: false, angle_deg: null } };
    expect(contracts.validateServerEvent(unbound)).toBe(true);
    expect(contracts.validateRoomUpdateRequest({})).toBe(true);
  });

  it("allows null where M8 does, and only strings in audit details", () => {
    const nulls = { finished_at: null, download_url: null, download_expires_at: null };
    expect(contracts.validateJob({ ...example("job"), ...nulls })).toBe(true);
    const insights = { ...example("company-insights"), learning_states: null };
    expect(contracts.validateCompanyInsights(insights)).toBe(true);
    const details = (value: unknown) =>
      contracts.validateAuditPage(
        edit(example("audit-page"), ["items", 0], (o) => {
          o.details = { role: value };
        }),
      );
    expect(details("admin")).toBe(true);
    expect(details(1)).toBe(false);
    expect(contracts.validateCard({ ...example("card"), meaning_source: "catalogue" })).toBe(true);
  });

  it("reads a consent never given and needs the wording version to change it (D-083)", () => {
    const never = { granted: false, at: null, text_version: null };
    const reply = { ...example("shared-transcript-consent"), ...never };
    expect(contracts.validateSharedTranscriptConsent(reply)).toBe(true);
    expect(contracts.validateConsentUpdateRequest({ granted: true })).toBe(false);
  });

  it("rejects an id that is not a uuid", () => {
    expect(contracts.validateMe({ ...example("me"), user_id: "usr_ana" })).toBe(false);
  });

  it("rejects a timestamp that is not a date-time", () => {
    const bad = { ...example("events/card.cleared"), at: "yesterday" };
    expect(contracts.validateServerEvent(bad)).toBe(false);
  });
});

describe("canonical names and constants", () => {
  const words = (s: string) => s.split(" ");

  it("has exactly the seven client messages and twelve events", () => {
    expect([...contracts.CLIENT_MESSAGE_TYPES]).toEqual(CLIENT_TYPES);
    expect([...contracts.SERVER_EVENT_TYPES]).toEqual(EVENT_TYPES);
  });

  it("uses the names of 13.4", () => {
    expect(contracts.SIGNALS).toEqual(
      words(
        "code_switch says_unknown asks_partner asks_ignis trails_off talks_around restarts false_friend not_understood idiom term misread_risk",
      ),
    );
    expect(contracts.CARD_KINDS).toEqual(
      words("word_hint asked_answer listener_explain misread_alert"),
    );
    expect(contracts.LEARNING_STATES).toEqual(
      words("DISCOVERED ASSISTED REINFORCED USED_INDEPENDENTLY"),
    );
    expect(Object.values(contracts.LEARNING_STATE_LABELS)).toEqual([
      "Hint shown",
      "Used with help",
      "Recalled in practice",
      "Used on your own",
    ]);
    expect(contracts.SESSION_MODES).toEqual(words("meeting practice voice_enrol"));
    expect(contracts.PROFILES).toEqual(words("team boardroom"));
    expect(contracts.AUDIO_SOURCES).toEqual(words("mic system room"));
    expect(contracts.LANGUAGES).toEqual(words("en pt-BR es-419"));
    expect(contracts.ROLES).toEqual(words("admin member guest"));
    expect(contracts.MISTAKE_KINDS).toEqual(words("grammar word_choice false_friend"));
    expect(contracts.MISTAKE_TOPICS).toEqual(
      words(
        "verb_tense verb_form agreement articles prepositions pronouns plurals word_order word_choice false_friend other",
      ),
    );
    expect(contracts.MEANING_SOURCES).toEqual(words("glossary model catalogue"));
    expect(contracts.SPAN_KINDS).toEqual(words("term idiom switch culture"));
    expect(contracts.JOB_KINDS).toEqual(words("export delete"));
    expect(contracts.JOB_STATUSES).toEqual(words("queued running done failed"));
    expect(contracts.AUDIT_ACTOR_KINDS).toEqual(words("user operator scim system"));
    expect(contracts.AUDIT_ACTIONS).toEqual(
      words(
        "member.added member.updated member.deactivated member.data_deleted guest.added term.added term.approved term.rejected term.imported settings.updated integration.connected integration.disconnected room.created room.updated device.paired device.revoked sso.updated",
      ),
    );
    expect(contracts.SSO_STATUSES).toEqual(words("none pending active"));
  });

  it("exports the source bytes of 13.1", () => {
    expect(contracts.FRAME_SOURCE).toEqual({ mic: 0x01, system: 0x02, room: 0x03, down: 0x10 });
    for (const source of Object.values(contracts.FRAME_SOURCE)) {
      expect(contracts.validateFrameHeader({ source, sequence: 1 })).toBe(true);
    }
  });
});

describe("generated types and declarations", () => {
  it("types.ts is current", async () => {
    expect(readFileSync(outputFile, "utf8")).toBe(await generate());
  });

  it("index.d.ts declares exactly what index.js exports", () => {
    const declarations = readFileSync(new URL("../src/index.d.ts", import.meta.url), "utf8");
    const declared = [
      ...declarations.matchAll(/^export declare (?:const|class|function) (\w+)/gm),
    ].map((m) => m[1]);
    expect(declared.sort()).toEqual(Object.keys(contracts).sort());
  });
});
