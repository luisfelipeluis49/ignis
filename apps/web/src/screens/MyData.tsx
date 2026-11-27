// Export and deletion of data (F16, D-073, D-080): one's own, and for admins the deletion of a
// member's, which shows the job's progress and nothing of the data. A download link is asked for
// at each click, followed at once and never shown or kept.
import type { Job, JobKind, Member } from "@ignis/contracts";
import { useCallback, useEffect, useState } from "react";
import { type Api, ApiError, safeRedirect } from "../api.ts";
import { useAction } from "../hooks.ts";
import { forgetJobId } from "../job.ts";
import { Failure } from "../parts.tsx";
import { fill, type Text } from "../text.ts";

export const JOB_POLL_MS = 3000;

// The ids of this person's own jobs, kept for this tab so that a reload finds them. The server has
// no list of one's jobs, so another tab cannot.
const key = (userId: string, kind: JobKind) => `ignis.job.${userId}.${kind}`;
const recall = (userId: string, kind: JobKind): string | null => {
  try {
    return sessionStorage.getItem(key(userId, kind));
  } catch {
    return null;
  }
};
const keep = (userId: string, kind: JobKind, id: string | null) => {
  try {
    if (id) sessionStorage.setItem(key(userId, kind), id);
    else sessionStorage.removeItem(key(userId, kind));
  } catch {}
};

/** One job's progress, read again while it runs. */
function JobStatus(props: {
  api: Api;
  t: Text;
  id: string;
  /** Only for one's own export. */
  navigate?: (url: string) => void;
  onFound?: () => void;
  onGone?: () => void;
}) {
  const { api, t, id, navigate, onFound, onGone } = props;
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const download = useAction();

  // biome-ignore lint/correctness/useExhaustiveDependencies: `round` asks to read again
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const next = await api.job(id);
        if (!live) return;
        setJob(next);
        setError(null);
        onFound?.();
        if (next.status === "queued" || next.status === "running") {
          timer = setTimeout(read, JOB_POLL_MS);
        }
      } catch (failure) {
        if (!live) return;
        const code = failure instanceof ApiError ? failure.code : "internal";
        // Kept seven days only.
        if (code === "job_not_found" && onGone) return onGone();
        setError(code);
      }
    };
    read();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [api, id, round]);

  const fetchFile = () =>
    download.run(async () => {
      const fresh = await api.job(id);
      setJob(fresh);
      if (!fresh.download_url) return;
      const url = safeRedirect(fresh.download_url);
      if (!url) throw new ApiError("bad_redirect");
      navigate?.(url);
    });

  const when = (at: string) => new Date(at).toLocaleString(t.dateLocale);

  return (
    <div data-testid="job">
      <Failure t={t} code={error} onRetry={() => setRound((n) => n + 1)} />
      <Failure t={t} code={download.error} />
      {job && (
        <output>
          {t[`job_${job.kind}`]}: {t[`jobStatus_${job.status}`]} ({when(job.created_at)})
        </output>
      )}
      {job?.download_url && job.download_expires_at && navigate && (
        <>
          <p className="hint">{fill(t.downloadUntil, "date", when(job.download_expires_at))}</p>
          <button type="button" data-action="download" disabled={download.busy} onClick={fetchFile}>
            {t.download}
          </button>
        </>
      )}
    </div>
  );
}

const DELETED = ["deleteRemoves", "deleteStops", "deleteKeeps", "deleteFinal"] as const;

export function MyData(props: {
  api: Api;
  t: Text;
  userId: string;
  navigate: (url: string) => void;
  /** The job of the emailed link: shown, and kept only once it proves to be this person's. */
  openJob?: string | null;
  onJobOpened?: () => void;
  /** A deactivated person's page: no export is offered or read (D-092). */
  deleteOnly?: boolean;
}) {
  const { api, t, userId, onJobOpened, deleteOnly } = props;
  const [linked] = useState(props.openJob ?? null);
  const [exported, setExported] = useState(() => linked ?? recall(userId, "export"));
  const [deleted, setDeleted] = useState(() => recall(userId, "delete"));
  const [asking, setAsking] = useState(false);
  const exporting = useAction();
  const deleting = useAction();

  const start = () =>
    exporting.run(async () => {
      const { job_id } = await api.exportData();
      keep(userId, "export", job_id);
      setExported(job_id);
    });

  const remove = () =>
    deleting.run(async () => {
      const { job_id } = await api.deleteData();
      keep(userId, "delete", job_id);
      setDeleted(job_id);
      setAsking(false);
    });

  const opened = () => {
    forgetJobId();
    onJobOpened?.();
  };
  const foundExport = () => {
    if (exported !== linked || !linked) return;
    keep(userId, "export", linked);
    opened();
  };
  const forgetExport = () => {
    const own = recall(userId, "export");
    if (linked && exported === linked) {
      opened();
      // Somebody else's, or no longer kept: nothing is said of it, and what this tab had stays.
      if (own !== linked) return setExported(own);
    }
    keep(userId, "export", null);
    setExported(null);
  };
  const forgetDeletion = useCallback(() => {
    keep(userId, "delete", null);
    setDeleted(null);
  }, [userId]);

  return (
    <>
      {!deleteOnly && (
        <section className="card">
          <h2>{t.exportTitle}</h2>
          <p>{t.exportAbout}</p>
          <button type="button" data-action="export" disabled={exporting.busy} onClick={start}>
            {t.exportStart}
          </button>
          <Failure t={t} code={exporting.error} />
          {exported && (
            <JobStatus
              key={exported}
              api={api}
              t={t}
              id={exported}
              navigate={props.navigate}
              onFound={foundExport}
              onGone={forgetExport}
            />
          )}
        </section>
      )}
      <section className="card">
        <h2>{t.deleteTitle}</h2>
        {DELETED.map((line) => (
          <p key={line}>{t[deleteOnly && line === "deleteFinal" ? "deleteFinalClosed" : line]}</p>
        ))}
        {asking ? (
          <div className="row">
            <strong>{t.deleteConfirm}</strong>
            <button
              type="button"
              className="primary"
              data-action="delete-data-yes"
              disabled={deleting.busy}
              onClick={remove}
            >
              {t.deleteYes}
            </button>
            <button type="button" data-action="delete-data-no" onClick={() => setAsking(false)}>
              {t.cancel}
            </button>
          </div>
        ) : (
          <button type="button" data-action="delete-data" onClick={() => setAsking(true)}>
            {t.deleteStart}
          </button>
        )}
        <Failure t={t} code={deleting.error} />
        {deleted && (
          <JobStatus key={deleted} api={api} t={t} id={deleted} onGone={forgetDeletion} />
        )}
      </section>
    </>
  );
}

/** For admins: asks twice. Nothing of the member's data comes back (D-073). */
export function DeleteMemberData(props: { api: Api; t: Text; member: Member }) {
  const { api, t, member } = props;
  const [asking, setAsking] = useState(false);
  const [job, setJob] = useState<string | null>(null);
  const { busy, error, run } = useAction();

  const remove = () =>
    run(async () => {
      setJob((await api.deleteMemberData(member.user_id)).job_id);
      setAsking(false);
    });

  return (
    <>
      {asking ? (
        <div className="row">
          <span>{fill(t.memberDeleteConfirm, "name", member.display_name)}</span>
          <button
            type="button"
            className="primary"
            data-action="member-delete-yes"
            disabled={busy}
            onClick={remove}
          >
            {t.deleteYes}
          </button>
          <button type="button" onClick={() => setAsking(false)}>
            {t.cancel}
          </button>
        </div>
      ) : (
        <button type="button" data-action="member-delete" onClick={() => setAsking(true)}>
          {t.memberDelete}
        </button>
      )}
      <Failure t={t} code={error} />
      {job && <JobStatus key={job} api={api} t={t} id={job} />}
    </>
  );
}
