import type { Language, LearningState, ReportBody } from "@ignis/contracts";
import type { Intervention } from "../src/intelligence/types.ts";
import { applyLearning } from "../src/memory/index.ts";
import { withoutQuotes } from "../src/memory/quotes.ts";
import type { LearningProposal, WordCard } from "../src/memory/types.ts";
import { ScriptedModel } from "../src/models/scripted.ts";
import {
  newUuid,
  type ReportSummary,
  type Storage,
  type StoredReport,
  type StoredSentence,
} from "../src/storage/index.ts";
import type { OrphanedSession } from "../src/storage/recovery.ts";

export const ADIAR = "I need to adiar my meeting tomorrow.";
export const USED = "Then let us postpone it to Friday.";
export const UMBRELLA = "I brought my umbrella today.";
export const WRONG = "I finish the slides yesterday.";
export const COLLEAGUE = "Quokka zephyr secret.";

export const reportModel = () =>
  new ScriptedModel([
    {
      text: WRONG,
      report: {
        answer: {
          better: "I finished the slides yesterday.",
          mistakes: [{ kind: "grammar", topic: "verb_tense", why: "Passado: finished." }],
          went_well: ["Você explicou com clareza."],
          focus_next: "Passado dos verbos.",
        },
      },
    },
  ]);

export interface MemoryStoreState {
  retentionDays: number;
  reportsEnabled: boolean;
  reportRetentionMonths: number;
  accounts: Map<
    string,
    {
      user_id: string;
      company_id: string;
      native_language: Language;
      learning_language: Language;
      status: "active" | "deactivated";
    }
  >;
  sessions: Map<
    string,
    {
      company_id: string;
      user_id: string;
      session_id: string;
      meeting_id: string | null;
      mode: "meeting" | "practice";
      started_at: Date;
      ended_at: Date | null;
      stop_reason: string | null;
    }
  >;
  closedMeetings: string[];
  sentences: Map<string, StoredSentence[]>;
  interventions: Map<string, Intervention[]>;
  cards: Map<string, WordCard[]>;
  reports: Map<string, StoredReport[]>;
  forgotten: Set<string>;
  erased: Set<string>;
}

export function createMemoryStorage(init?: Partial<MemoryStoreState>): {
  storage: Storage;
  state: MemoryStoreState;
} {
  const state: MemoryStoreState = {
    retentionDays: init?.retentionDays ?? 30,
    reportsEnabled: init?.reportsEnabled ?? true,
    reportRetentionMonths: init?.reportRetentionMonths ?? 12,
    accounts: init?.accounts ?? new Map(),
    sessions: init?.sessions ?? new Map(),
    closedMeetings: init?.closedMeetings ?? [],
    sentences: init?.sentences ?? new Map(),
    interventions: init?.interventions ?? new Map(),
    cards: init?.cards ?? new Map(),
    reports: init?.reports ?? new Map(),
    forgotten: init?.forgotten ?? new Set(),
    erased: init?.erased ?? new Set(),
  };

  const userKey = (company_id: string, user_id: string) => `${company_id}:${user_id}`;

  const storage = {
    forCompany: ({ company_id, user_id }: { company_id: string; user_id: string }) => ({
      account: async () => state.accounts.get(userKey(company_id, user_id)) ?? null,
      settings: async () => ({
        reports_enabled: state.reportsEnabled,
        notice_required: false,
        retention_days: state.retentionDays,
        listener_help_enabled: false,
        listener_help_hours_cap: null,
        report_retention_months: state.reportRetentionMonths,
        audit_retention_months: 24,
      }),
      approvedTerms: async () => [],
      termUses: async () => new Map(),
      colleaguesByEmail: async () => [],
      meetingFor: async () => newUuid(),
      startSession: async (s: {
        session_id: string;
        meeting_id: string | null;
        mode: "meeting" | "practice";
      }) => {
        if (!state.sessions.has(s.session_id)) {
          state.sessions.set(s.session_id, {
            company_id,
            user_id,
            session_id: s.session_id,
            meeting_id: s.meeting_id,
            mode: s.mode,
            started_at: new Date(),
            ended_at: null,
            stop_reason: null,
          });
        }
      },
      endSession: async (session_id: string, stop_reason: string) => {
        const row = state.sessions.get(session_id);
        if (row && row.company_id === company_id && row.user_id === user_id && !row.ended_at) {
          row.ended_at = new Date();
          row.stop_reason = stop_reason;
        }
      },
      countTerms: async () => {},
      endMeeting: async (meeting_id: string) => {
        state.closedMeetings.push(meeting_id);
      },
      listenerSeconds: async () => 0,
      addListenerTime: async () => {},
      companyIntegrations: async () => [],
      myIntegrations: async () => [],
      teamCalendars: async () => [],
    }),
    forUser: ({ company_id, user_id }: { company_id: string; user_id: string }) => {
      const key = userKey(company_id, user_id);
      return {
        saveSentence: async (session_id: string, sentence: StoredSentence) => {
          if (state.retentionDays === 0) return "not_stored" as const;
          const list = state.sentences.get(session_id) ?? [];
          if (!list.some((s) => s.segment_id === sentence.segment_id)) list.push(sentence);
          state.sentences.set(session_id, list);
          return "stored" as const;
        },
        forgotten: async (segment_ids: readonly string[]) =>
          new Set(
            segment_ids.map((id) => id.toLowerCase()).filter((id) => state.forgotten.has(id)),
          ),
        sentences: async (session_id: string) =>
          (state.sentences.get(session_id) ?? []).filter((s) => s.user_id === user_id),
        saveIntervention: async (intervention: Intervention) => {
          if (state.retentionDays === 0 || intervention.target_user_id === null)
            return "not_stored" as const;
          const list = state.interventions.get(intervention.session_id) ?? [];
          if (!list.some((i) => i.intervention_id === intervention.intervention_id))
            list.push(intervention);
          state.interventions.set(intervention.session_id, list);
          return "stored" as const;
        },
        interventions: async (session_id: string) =>
          (state.interventions.get(session_id) ?? []).filter((i) => i.target_user_id === user_id),
        applyLearning: async (session_id: string, proposals: readonly LearningProposal[]) => {
          if (state.erased.has(session_id)) return [];
          const existing = state.cards.get(key) ?? [];
          const changed = applyLearning(proposals, { cards: existing, newId: () => newUuid() });
          if (changed.length > 0) {
            const byId = new Map(existing.map((c) => [c.learning_event_id, c]));
            for (const c of changed) byId.set(c.learning_event_id, c);
            state.cards.set(key, [...byId.values()]);
          }
          return changed;
        },
        cards: async (filter?: LearningState) => {
          const all = state.cards.get(key) ?? [];
          return filter ? all.filter((c) => c.learning_state === filter) : all;
        },
        saveReport: async (session_id: string, body: ReportBody) => {
          if (state.reportRetentionMonths === 0) return { report_id: null, created: false };
          const list = state.reports.get(key) ?? [];
          const existing = list.find((r) => r.session_id === session_id);
          if (existing) return { report_id: existing.report_id, created: false };
          const report_id = newUuid();
          const kept = state.retentionDays > 0 ? body : withoutQuotes(body);
          list.push({ report_id, session_id, created_at: new Date().toISOString(), body: kept });
          state.reports.set(key, list);
          return { report_id, created: true };
        },
        reports: async (): Promise<ReportSummary[]> =>
          (state.reports.get(key) ?? []).map(({ report_id, session_id, created_at }) => ({
            report_id,
            session_id,
            created_at,
          })),
      };
    },
    forDataJobs: () => ({
      erased: async (session_id: string) => state.erased.has(session_id),
    }),
    forPrivacy: () => ({
      shareLine: async () => "none" as const,
      shareMarker: async () => false,
    }),
    recovery: {
      orphanedSessions: async (staleBefore: Date): Promise<OrphanedSession[]> =>
        [...state.sessions.values()]
          .filter(
            (s) =>
              s.mode === "meeting" &&
              s.ended_at === null &&
              s.started_at.getTime() <= staleBefore.getTime(),
          )
          .map(({ company_id, user_id, session_id, meeting_id, started_at }) => ({
            company_id,
            user_id,
            session_id,
            meeting_id,
            started_at,
          })),
      closeOrphanedMeeting: async (
        scope: { company_id: string; user_id: string },
        meetingId: string,
      ) => {
        const hasOpen = [...state.sessions.values()].some(
          (s) =>
            s.company_id === scope.company_id && s.meeting_id === meetingId && s.ended_at === null,
        );
        if (!hasOpen) state.closedMeetings.push(meetingId);
      },
    },
  } as unknown as Storage;

  return { storage, state };
}
