// Export and deletion of a person's data (AGENTS.md F16, D-073, M8-formats). A person asks for
// their own; an admin may only ask for a member's data to be deleted, and sees neither the data
// nor an export. The work is the workers'. Nothing of it is logged.
import { type Job, validateDataDeleteRequest, validateDataExportRequest } from "@ignis/contracts";
import { isUuid } from "../ids.ts";
import { exportKey, type ObjectStore } from "../integrations/objects.ts";
import type { Log } from "../log.ts";
import type { Storage } from "../storage/index.ts";
import type { Caller } from "./auth.ts";
import { adminOnly, type Reply } from "./company.ts";
import type { integrationRoutes } from "./integrations.ts";

const CONFIRM_REQUIRED: Reply = {
  status: 422,
  code: "confirm_required",
  message: 'send {"confirm":"delete"} to delete',
};
const NO_JOB = { status: 404, code: "job_not_found", message: "no such job" } as const;

export interface DataRouteOptions {
  exports: ObjectStore | null;
  integrations: Pick<ReturnType<typeof integrationRoutes>, "forget">;
  /** Ends the person's live sessions. */
  ending(company_id: string, user_id: string): Promise<void>;
  log: Log;
}

export function dataRoutes(storage: Storage, options: DataRouteOptions) {
  const accepted = (job_id: string): Reply => ({ body: { job_id }, status: 202 });

  /** Before the job: what is live ends and personal connections are revoked. */
  async function stop(subject: Caller): Promise<void> {
    const { company_id, user_id } = subject.identity;
    await options.ending(company_id, user_id);
    await options.integrations.forget(subject);
  }

  return {
    async export(caller: Caller, body: unknown): Promise<Reply> {
      if (body !== undefined && !validateDataExportRequest(body)) return { status: 422 };
      if (!options.exports) return { status: 503 };
      return accepted(await storage.forDataJobs(caller.identity).request("export"));
    },

    async deleteMine(caller: Caller, body: unknown): Promise<Reply> {
      if (!validateDataDeleteRequest(body)) return CONFIRM_REQUIRED;
      await stop(caller);
      return accepted(await storage.forDataJobs(caller.identity).request("delete"));
    },

    deleteMember: (caller: Caller, id: string, body: unknown) =>
      adminOnly(caller, async () => {
        if (!validateDataDeleteRequest(body)) return CONFIRM_REQUIRED;
        if (!isUuid(id)) return { status: 404 };
        // Asked first: it refuses somebody of another company, whose sessions stay untouched.
        const job_id = await storage.forDataJobs(caller.identity).requestDeletionOf(id);
        if (!job_id) return { status: 404 };
        // The member's scope, to revoke their own connections: nothing of theirs is returned.
        await stop({ ...caller, identity: { ...caller.identity, user_id: id.toLowerCase() } });
        return accepted(job_id);
      }),

    async job(caller: Caller, id: string) {
      // Somebody else's job does not exist for this person.
      const found = isUuid(id) ? await storage.forDataJobs(caller.identity).job(id) : null;
      // D-092: a deactivated person reads their deletion, never an export or its link.
      if (!found || (caller.account.status !== "active" && found.kind !== "delete")) return NO_JOB;
      const { company_id } = caller.identity;
      const left = found.download_expires_at
        ? (Date.parse(found.download_expires_at) - Date.now()) / 1000
        : 0;
      const download_url =
        found.kind === "export" && found.status === "done" && left >= 1 && options.exports
          ? await options.exports.link(exportKey(company_id, found.job_id), left, "ignis-data.zip")
          : null;
      const body: Job = { ...found, download_url };
      return { body };
    },
  };
}
