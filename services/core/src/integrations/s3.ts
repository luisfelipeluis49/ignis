// Export files in Amazon S3 (D-078). Checked on 2026-11-26 against
//   https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html
//   and the README of @aws-sdk/s3-request-presigner (getSignedUrl, expiresIn in seconds).
// A presigned URL dies with the credentials that signed it, whatever it says: a task role's rotate
// every few hours. So a link is made when it is asked for, never stored and never mailed.
// Encryption at rest and expiry are the bucket's (infra/terraform/data.tf). Never called live.
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { ObjectStore } from "./objects.ts";

const TIMEOUT_MS = 30_000;

export class S3Objects implements ObjectStore {
  private readonly client: S3Client;
  private readonly bucket: string;

  /** `client` is for tests, which point it at a local imitation. */
  constructor(bucket: string, region: string, client: S3ClientConfig = {}) {
    this.bucket = bucket;
    this.client = new S3Client({ region, ...client });
  }

  async put(key: string, body: Uint8Array): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: "application/zip",
        CacheControl: "no-store",
      }),
      { abortSignal: AbortSignal.timeout(TIMEOUT_MS) },
    );
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }), {
      abortSignal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  link(key: string, seconds: number, filename: string): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ResponseContentDisposition: `attachment; filename="${filename}"`,
    });
    return getSignedUrl(this.client, command, {
      expiresIn: Math.max(1, Math.min(Math.floor(seconds), 86_400)),
    });
  }
}
