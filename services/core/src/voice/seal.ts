// A voiceprint at rest (AGENTS.md 8.4): AES-256-GCM under a key of its own, bound to the company
// and the person, so that a row copied to somebody else does not open.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const IV = 12;
const TAG = 16;

const owner = (company_id: string, user_id: string) => Buffer.from(`${company_id}:${user_id}`);

export function seal(vector: Float32Array, key: Buffer, company_id: string, user_id: string) {
  const plain = Buffer.alloc(vector.length * 4);
  vector.forEach((value, i) => {
    plain.writeFloatLE(value, i * 4);
  });
  const iv = randomBytes(IV);
  const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(owner(company_id, user_id));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  plain.fill(0);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

/** Throws when the key or the owner is not the one it was sealed with. */
export function unseal(sealed: Buffer, key: Buffer, company_id: string, user_id: string) {
  const decipher = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, IV))
    .setAAD(owner(company_id, user_id))
    .setAuthTag(sealed.subarray(IV, IV + TAG));
  const plain = Buffer.concat([decipher.update(sealed.subarray(IV + TAG)), decipher.final()]);
  const vector = Float32Array.from({ length: plain.length / 4 }, (_, i) =>
    plain.readFloatLE(i * 4),
  );
  plain.fill(0);
  return vector;
}

export function cosine(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return 0;
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as number;
    const y = b[i] as number;
    dot += x * y;
    aa += x * x;
    bb += y * y;
  }
  return aa && bb ? dot / Math.sqrt(aa * bb) : 0;
}
