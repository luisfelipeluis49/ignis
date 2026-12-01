// Postgres storage (AGENTS.md 8.4, 9.1, 11). The backend connects as a member of ignis_app; the
// migrations (migrate.ts) are run separately by the database's owner.
import { type AuditRepository, auditRepository } from "./audit.ts";
import { type SignInRepository, signInRepository } from "./auth.ts";
import { type CompanyRepository, companyRepository } from "./company.ts";
import {
  type DataJobQueue,
  type DataJobRepository,
  dataJobQueue,
  dataJobRepository,
} from "./datajobs.ts";
import { openDb, type Scope, StorageError } from "./db.ts";
import { type InsightsRepository, insightsRepository } from "./insights.ts";
import { type PrivacyRepository, privacyRepository } from "./privacy.ts";
import { type RecoveryRepository, recoveryRepository } from "./recovery.ts";
import { type Repository, repository } from "./repository.ts";
import {
  type DeviceRepository,
  deviceRepository,
  type RoomRepository,
  roomRepository,
} from "./rooms.ts";
import {
  type SsoRepository,
  type SsoSignInRepository,
  ssoRepository,
  ssoSignInRepository,
} from "./sso.ts";
import { type VoiceRepository, voiceRepository } from "./voice.ts";

export { TRANSCRIPT_CONSENT_VERSION } from "../consent-text.ts";
export type { AuditFilter, AuditRepository } from "./audit.ts";
export type { SignInLink, SignInRepository } from "./auth.ts";
export {
  type Account,
  type Colleague,
  type CompanyIntegration,
  type CompanyPlan,
  type CompanyRepository,
  type NewTerm,
  type PageRequest,
  settingsDefaults,
  type TermSource,
} from "./company.ts";
export type { DataJobQueue, DataJobRepository, StoredJob } from "./datajobs.ts";
export { isUuid, newUuid, type Scope, StorageError } from "./db.ts";
export { type InsightsRepository, MIN_PEOPLE } from "./insights.ts";
export {
  MAX_SHARED_DAYS,
  type PrivacyRepository,
  type ReadableMeeting,
  type Spoken,
  type StoredLine,
} from "./privacy.ts";
export type { OrphanedSession, RecoveryRepository } from "./recovery.ts";
export type {
  ReportSummary,
  Repository,
  SceneSummary,
  SentenceToStore,
  StoredReport,
  StoredSentence,
  WordMoment,
} from "./repository.ts";
export type { DeviceIdentity, DeviceRepository, RoomRepository } from "./rooms.ts";
export type { DirectoryOutcome, SsoRepository, SsoSignInRepository } from "./sso.ts";
export type { SealedCandidate, VoiceRepository } from "./voice.ts";

/** IGNIS_UTTERANCE_RETENTION_DAYS: 30 by default; a company may set 0 to 90 (8.4). */
export function loadRetentionDays(env: Record<string, string | undefined>): number {
  return retention(Number(env.IGNIS_UTTERANCE_RETENTION_DAYS || 30));
}

function retention(days: number): number {
  if (!Number.isInteger(days) || days < 0 || days > 90)
    throw new StorageError(
      "invalid_retention",
      "IGNIS_UTTERANCE_RETENTION_DAYS must be a whole number from 0 to 90",
    );
  return days;
}

export interface Storage {
  /** `scope` comes from the verified token. Throws when its ids are not UUIDs. */
  forUser(scope: Scope): Repository;
  /** The company as the scope's person may see and change it. Same rule for `scope`. */
  forCompany(scope: Scope): CompanyRepository;
  /** The person's consent to the shared transcript and what they share. */
  forPrivacy(scope: Scope): PrivacyRepository;
  /** Export and deletion jobs: asked for by the scope's person, done in the subject's scope. */
  forDataJobs(scope: Scope): DataJobRepository;
  /** The jobs waiting, of every company, for the workers. */
  dataJobs: DataJobQueue;
  /** The company's audit log, for its admins. */
  forAudit(scope: Scope): AuditRepository;
  /** The company's team view, for its admins. */
  forInsights(scope: Scope): InsightsRepository;
  /** The rooms and room devices as an admin of the company manages them. */
  forRooms(scope: Scope): RoomRepository;
  /** The person's own consent and voiceprint, and who may be recognised (D-055). */
  forVoice(scope: Scope): VoiceRepository;
  /** A device's own two calls: there is no person. */
  devices: DeviceRepository;
  /** Sign-in and webhooks: there is no person yet. */
  signIn: SignInRepository;
  /** The company's SSO settings, for its admins. */
  forSso(scope: Scope): SsoRepository;
  /** SSO sign-in and the identity service's webhook: there is no person yet. */
  sso: SsoSignInRepository;
  /** Orphaned meeting session discovery for worker recovery. */
  recovery: RecoveryRepository;
  /**
   * Deletes what has expired, of every company: sentences and interventions (the same
   * retention), reports and audit entries (each company's months, D-096), practice scenes (30
   * days) and sign-in links. Returns counts only, none of scenes. A worker calls it on a timer.
   */
  purgeExpired(): Promise<{ utterances: number; reports: number; interventions: number }>;
  close(): Promise<void>;
}

export function openStorage(options: {
  databaseUrl: string;
  /** Days a person's own sentences are kept; 0 stores none. */
  retentionDays: number;
  max?: number;
  /** An idle connection failed. The code only. */
  onError?: (code: string) => void;
}): Storage {
  const days = retention(options.retentionDays);
  const db = openDb(options);
  return {
    forUser: (scope) => repository(db, scope, days),
    forCompany: (scope) => companyRepository(db, scope, days),
    signIn: signInRepository(db),
    forSso: (scope) => ssoRepository(db, scope),
    sso: ssoSignInRepository(db),
    forPrivacy: (scope) => privacyRepository(db, scope, days),
    forDataJobs: (scope) => dataJobRepository(db, scope),
    dataJobs: dataJobQueue(db),
    forAudit: (scope) => auditRepository(db, scope),
    forInsights: (scope) => insightsRepository(db, scope),
    forRooms: (scope) => roomRepository(db, scope),
    forVoice: (scope) => voiceRepository(db, scope),
    devices: deviceRepository(db),
    recovery: recoveryRepository(db),
    async purgeExpired() {
      // The team view counts the week that ended before anything of it expires; a failure there
      // does not stop the purge.
      const frozen = db.unscoped((tx) => tx.query("SELECT ignis_freeze_insights(NULL)"));
      const failed = await frozen.then(
        () => null,
        (error: unknown) => ({ error }),
      );
      const found = await db.unscoped((tx) => tx.query("SELECT * FROM ignis_purge_expired()"));
      const row = found.rows[0];
      // Session, meeting, listener-help and unused device records go after 12 months (D-090).
      await db.unscoped((tx) => tx.query("SELECT ignis_purge_old_records()"));
      // Audit entries go after the company's months, 24 unless it set others (D-078, D-096).
      await db.unscoped((tx) => tx.query("SELECT ignis_purge_audit()"));
      if (failed) throw failed.error;
      return {
        utterances: Number(row.utterances),
        reports: Number(row.reports),
        interventions: Number(row.interventions),
      };
    },
    close: () => db.close(),
  };
}
