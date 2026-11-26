// Where export files go (D-078). In development a fake writes them to a local directory, which the
// gateway and the workers share; elsewhere Amazon S3 (s3.ts). An export is a person's data: never
// log its content or a link to it.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { S3Objects } from "./s3.ts";

export interface ObjectStore {
  put(key: string, body: Uint8Array): Promise<void>;
  /** Nothing to delete is no error. */
  delete(key: string): Promise<void>;
  /** A link that fetches the object as `filename`, for at most `seconds`. */
  link(key: string, seconds: number, filename: string): Promise<string>;
}

export const exportKey = (company_id: string, job_id: string): string =>
  `exports/${company_id}/${job_id}.zip`;

/** The fake: files readable by their owner, and `file:` links that do not expire. */
export class FileObjects implements ObjectStore {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  private path(key: string): string {
    return join(this.root, key);
  }

  async put(key: string, body: Uint8Array): Promise<void> {
    await mkdir(dirname(this.path(key)), { recursive: true, mode: 0o700 });
    await writeFile(this.path(key), body, { mode: 0o600 });
  }

  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }

  async link(key: string): Promise<string> {
    return pathToFileURL(this.path(key)).href;
  }
}

/**
 * Null when there is no store, and export then answers 503: in dev without IGNIS_DEV_EXPORT_DIR,
 * elsewhere without IGNIS_EXPORTS_BUCKET and AWS_REGION.
 */
export function createObjects(env: Record<string, string | undefined>): ObjectStore | null {
  if (env.IGNIS_ENV === "dev")
    return env.IGNIS_DEV_EXPORT_DIR ? new FileObjects(env.IGNIS_DEV_EXPORT_DIR) : null;
  const { IGNIS_ENV, IGNIS_EXPORTS_BUCKET: bucket, AWS_REGION: region } = env;
  if ((IGNIS_ENV !== "staging" && IGNIS_ENV !== "prod") || !bucket || !region) return null;
  return new S3Objects(bucket, region);
}
